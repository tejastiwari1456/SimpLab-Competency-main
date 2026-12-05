import crypto from "crypto";
import { and, asc, desc, eq, gt, lte, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  assignments,
  classEnrollments,
  generatedAssessmentCache,
  generatedAssessmentSets,
  submissions,
} from "../db/schema.ts";
import type { AutoGradedTask, CompetencyKey, Experiment } from "../types.ts";
import { ALL_COMPETENCY_KEYS, getExperimentById } from "./experimentCatalog.ts";
import {
  AssessmentBlueprintSlot,
  GeminiServiceError,
  generateLabAssessmentQuestionsWithGemini,
  RawGeneratedAssessmentTask,
} from "./geminiClient.ts";

let ensuredTableOnce = false;

async function ensureGeneratedAssessmentTableExists(): Promise<void> {
  if (ensuredTableOnce) return;
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS generated_assessment_sets (
        id VARCHAR(64) PRIMARY KEY,
        student_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        assignment_id VARCHAR(64) NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        experiment_id VARCHAR(128) NOT NULL,
        attempt_number INTEGER NOT NULL,
        prior_submission_count INTEGER NOT NULL DEFAULT 0,
        source VARCHAR(32) NOT NULL DEFAULT 'gemini',
        ai_model VARCHAR(64),
        tasks JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await db.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_gen_assessment_student_asg_attempt
        ON generated_assessment_sets(student_id, assignment_id, attempt_number)
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS idx_gen_assessment_student_exp_created
        ON generated_assessment_sets(student_id, experiment_id, created_at)
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS generated_assessment_cache (
        id VARCHAR(64) PRIMARY KEY,
        experiment_id VARCHAR(128) NOT NULL,
        prompt_signature VARCHAR(64) NOT NULL,
        ai_model VARCHAR(64),
        tasks JSONB NOT NULL,
        usage_count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL
      )
    `);
    await db.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_gen_assessment_cache_exp_sig
        ON generated_assessment_cache(experiment_id, prompt_signature)
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS idx_gen_assessment_cache_exp_expires
        ON generated_assessment_cache(experiment_id, expires_at)
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS idx_gen_assessment_cache_expires
        ON generated_assessment_cache(expires_at)
    `);
    ensuredTableOnce = true;
  } catch (err: any) {
    // If table already exists or user lacks DDL privileges, proceed to normal query
    console.warn("[AssessmentQuestionService] DDL pre-check skipped:", err?.message || err);
    ensuredTableOnce = true;
  }
}

const DEFAULT_CACHE_TTL_HOURS = 24;
const MIN_CACHE_TTL_HOURS = 1;
const MAX_CACHE_TTL_HOURS = 168; // 7 days

export function getAssessmentCacheTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.ASSESSMENT_CACHE_TTL_HOURS);
  const hours = Number.isFinite(parsed)
    ? Math.max(MIN_CACHE_TTL_HOURS, Math.min(MAX_CACHE_TTL_HOURS, parsed))
    : DEFAULT_CACHE_TTL_HOURS;
  return hours * 60 * 60 * 1000;
}

export function normalizePromptKey(prompt: string): string {
  return prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function computePromptSignature(tasks: AutoGradedTask[]): string {
  const normalized = tasks
    .map((t) => normalizePromptKey(t.prompt || ""))
    .filter(Boolean)
    .sort()
    .join("||");
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

export interface CachedAssessmentCandidate {
  id: string;
  experimentId: string;
  aiModel: string | null;
  tasks: AutoGradedTask[];
  usageCount: number;
  createdAt: Date;
  expiresAt: Date;
}

/**
 * Selects the best unexpired cached question set that contains ZERO prompts
 * previously seen by this student (maintaining strict per-student variety).
 * Prefers the least-used variant first, breaking ties by most recently generated.
 */
export function selectUnseenCachedVariant(
  candidates: CachedAssessmentCandidate[],
  previousPrompts: string[],
  now: Date = new Date()
): CachedAssessmentCandidate | null {
  const seenPrompts = new Set<string>(
    previousPrompts.map(normalizePromptKey).filter((p) => p.length > 0)
  );
  const nowMs = now.getTime();

  const eligible = candidates.filter((entry) => {
    if (!entry || !Array.isArray(entry.tasks) || entry.tasks.length === 0) return false;
    if (entry.expiresAt.getTime() <= nowMs) return false;
    return entry.tasks.every((task) => {
      const key = normalizePromptKey(task?.prompt || "");
      return key.length > 0 && !seenPrompts.has(key);
    });
  });

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    if (a.usageCount !== b.usageCount) return a.usageCount - b.usageCount;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });

  return eligible[0];
}

/**
 * Clones a cached task set with fresh unique task IDs scoped to the target
 * student assessment set so Viva lookups and server-side grading stay isolated.
 */
export function cloneCachedTasksForSet(
  cachedTasks: AutoGradedTask[],
  setId: string,
  experimentId: string
): AutoGradedTask[] {
  const shortId = setId.replace(/^aset-/, "").slice(0, 8) || "dyn";
  return cachedTasks.map((task, idx) => ({
    ...task,
    id: `gen-${shortId}-t${idx + 1}`,
    experimentId,
    options: Array.isArray(task.options)
      ? task.options.map((opt) => ({ ...opt }))
      : undefined,
  }));
}

export function buildBlueprintFromExperiment(experiment: Experiment): AssessmentBlueprintSlot[] {
  return experiment.tasks.map((task, idx) => ({
    slotIndex: idx,
    stage: task.stage,
    type:
      task.type === "parameter_select" ||
      task.type === "mcq" ||
      task.type === "numeric" ||
      task.type === "viva_text"
        ? task.type
        : "mcq",
    competencyDimension: task.competencyDimension,
    points: task.points,
    baselineTitle: task.title,
  }));
}

/**
 * Pure validator & normalizer for Gemini-generated lab assessment tasks.
 * Guarantees schema safety, exact point weights matching the baseline experiment,
 * non-empty valid choices/numeric targets/rubrics, and non-repeating prompts.
 */
export function normalizeGeneratedTasks(params: {
  rawTasks: RawGeneratedAssessmentTask[];
  experiment: Experiment;
  setId: string;
  previousPrompts: string[];
}): AutoGradedTask[] {
  const { rawTasks, experiment, setId, previousPrompts } = params;
  const blueprint = buildBlueprintFromExperiment(experiment);

  if (!Array.isArray(rawTasks) || rawTasks.length < blueprint.length) {
    throw new GeminiServiceError(
      `Gemini generated ${Array.isArray(rawTasks) ? rawTasks.length : 0} task(s), expected ${blueprint.length}. Please retry.`,
      502,
      "GEMINI_INVALID_QUESTIONS"
    );
  }

  const seenPrompts = new Set<string>(
    previousPrompts.map(normalizePromptKey).filter((p) => p.length > 0)
  );
  const shortId = setId.replace(/^aset-/, "").slice(0, 8) || "dyn";
  const normalized: AutoGradedTask[] = [];

  for (let i = 0; i < blueprint.length; i++) {
    const slot = blueprint[i];
    const raw = rawTasks[i];
    if (!raw || typeof raw !== "object") {
      throw new GeminiServiceError(
        `Generated task slot ${i + 1} was missing. Please retry.`,
        502,
        "GEMINI_INVALID_QUESTIONS"
      );
    }

    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
    const explanation = typeof raw.explanation === "string" ? raw.explanation.trim() : "";
    const hint = typeof raw.hint === "string" && raw.hint.trim() ? raw.hint.trim() : undefined;

    if (title.length < 3 || prompt.length < 15 || explanation.length < 10) {
      throw new GeminiServiceError(
        `Generated question ${i + 1} was incomplete. Please retry generating questions.`,
        502,
        "GEMINI_INVALID_QUESTIONS"
      );
    }

    const promptKey = normalizePromptKey(prompt);
    if (seenPrompts.has(promptKey)) {
      throw new GeminiServiceError(
        "Gemini repeated a previously asked question. Please retry to generate a fresh set.",
        502,
        "GEMINI_DUPLICATE_QUESTION"
      );
    }
    seenPrompts.add(promptKey);

    const competencyDimension: CompetencyKey = ALL_COMPETENCY_KEYS.includes(
      slot.competencyDimension as CompetencyKey
    )
      ? (slot.competencyDimension as CompetencyKey)
      : "data_interpretation";

    const taskId = `gen-${shortId}-t${i + 1}`;

    if (slot.type === "parameter_select" || slot.type === "mcq") {
      const rawOptions = Array.isArray(raw.options) ? raw.options : [];
      const cleanedOptions = rawOptions
        .map((opt, optIdx) => ({
          id:
            typeof opt?.id === "string" && opt.id.trim()
              ? opt.id.trim()
              : `opt-${String.fromCharCode(97 + optIdx)}`,
          text: typeof opt?.text === "string" ? opt.text.trim() : "",
        }))
        .filter((opt) => opt.text.length > 0);

      // Deduplicate option IDs
      const uniqueOptions: Array<{ id: string; text: string }> = [];
      const seenOptionIds = new Set<string>();
      for (const opt of cleanedOptions) {
        if (!seenOptionIds.has(opt.id)) {
          seenOptionIds.add(opt.id);
          uniqueOptions.push(opt);
        }
      }

      if (uniqueOptions.length < 3) {
        throw new GeminiServiceError(
          `Generated multiple-choice question ${i + 1} did not include enough valid options.`,
          502,
          "GEMINI_INVALID_QUESTIONS"
        );
      }

      const rawCorrectId =
        typeof raw.correctOptionId === "string" ? raw.correctOptionId.trim() : "";
      const matchedOpt = uniqueOptions.find(
        (o) => o.id.toLowerCase() === rawCorrectId.toLowerCase()
      );
      if (!matchedOpt) {
        throw new GeminiServiceError(
          `Generated question ${i + 1} did not specify a valid correct option.`,
          502,
          "GEMINI_INVALID_QUESTIONS"
        );
      }

      normalized.push({
        id: taskId,
        experimentId: experiment.id,
        stage: slot.stage,
        title,
        type: slot.type,
        competencyDimension,
        points: slot.points,
        prompt,
        options: uniqueOptions.slice(0, 4),
        correctAnswer: matchedOpt.id,
        hint,
        explanation,
      });
      continue;
    }

    if (slot.type === "numeric") {
      const target = Number(raw.correctNumericAnswer);
      if (!Number.isFinite(target)) {
        throw new GeminiServiceError(
          `Generated numeric question ${i + 1} had an invalid numerical answer.`,
          502,
          "GEMINI_INVALID_QUESTIONS"
        );
      }
      const rawTol = Number(raw.numericTolerance);
      const fallbackTol = Math.max(0.05, Math.round(Math.abs(target) * 0.03 * 100) / 100);
      const numericTolerance =
        Number.isFinite(rawTol) && rawTol > 0
          ? Math.round(Math.max(0.01, rawTol) * 1000) / 1000
          : fallbackTol;

      normalized.push({
        id: taskId,
        experimentId: experiment.id,
        stage: slot.stage,
        title,
        type: "numeric",
        competencyDimension,
        points: slot.points,
        prompt,
        correctAnswer: Math.round(target * 10000) / 10000,
        numericTolerance,
        hint,
        explanation,
      });
      continue;
    }

    // viva_text
    const rubric = typeof raw.rubric === "string" ? raw.rubric.trim() : "";
    if (rubric.length < 20) {
      throw new GeminiServiceError(
        `Generated AI Viva question ${i + 1} was missing a grading rubric.`,
        502,
        "GEMINI_INVALID_QUESTIONS"
      );
    }

    normalized.push({
      id: taskId,
      experimentId: experiment.id,
      stage: slot.stage,
      title,
      type: "viva_text",
      competencyDimension,
      points: slot.points,
      prompt,
      rubric,
      hint,
      explanation,
    });
  }

  return normalized;
}

export interface AssessmentTaskSetDTO {
  assessmentSetId: string | null;
  assignmentId: string;
  experimentId: string;
  source: "baseline" | "gemini";
  aiModel: string | null;
  cacheHit?: boolean;
  attemptNumber: number;
  attemptsUsed: number;
  attemptsAllowed: number;
  attemptsExhausted: boolean;
  priorLabSubmissionsCount: number;
  tasks: AutoGradedTask[];
  createdAt: string | null;
}

/**
 * Returns the authoritative assessment task set for a student's active assignment attempt:
 * - First submission ever for this lab (`priorLabSubmissionsCount === 0`): curated baseline tasks.
 * - Any subsequent attempt or subsequent assignment of the SAME lab (`priorLabSubmissionsCount >= 1`):
 *   fetches existing persisted Gemini set for `(studentId, assignmentId, nextAttemptNumber)` or
 *   generates & persists a brand-new non-repeating Gemini question set.
 */
export async function getOrCreateAssessmentTasksForAttempt(params: {
  studentId: string;
  assignmentId: string;
}): Promise<AssessmentTaskSetDTO> {
  await ensureGeneratedAssessmentTableExists();

  const assignmentRows = await db
    .select({
      id: assignments.id,
      experimentId: assignments.experimentId,
      attemptsAllowed: assignments.attemptsAllowed,
      status: assignments.status,
    })
    .from(assignments)
    .innerJoin(classEnrollments, eq(classEnrollments.classId, assignments.classId))
    .where(
      and(
        eq(assignments.id, params.assignmentId),
        eq(classEnrollments.studentId, params.studentId),
        eq(classEnrollments.enrollmentStatus, "active")
      )
    )
    .limit(1);

  if (assignmentRows.length === 0) {
    throw new Error(
      "FORBIDDEN: Assignment not found or not assigned to your enrolled classes."
    );
  }

  const assignment = assignmentRows[0];
  const experiment = getExperimentById(assignment.experimentId);
  if (!experiment) {
    throw new Error("NOT_FOUND: Experiment catalog entry not found for this assignment.");
  }

  // Count attempts on THIS assignment and total prior submissions across ALL assignments of THIS lab
  const [assignmentAttemptsRows, priorLabSubmissionsRows] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(submissions)
      .where(
        and(
          eq(submissions.assignmentId, assignment.id),
          eq(submissions.studentId, params.studentId)
        )
      ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(submissions)
      .where(
        and(
          eq(submissions.studentId, params.studentId),
          eq(submissions.experimentId, experiment.id)
        )
      ),
  ]);

  const attemptsUsed = assignmentAttemptsRows[0]?.count ?? 0;
  const priorLabSubmissionsCount = priorLabSubmissionsRows[0]?.count ?? 0;
  const attemptsExhausted = attemptsUsed >= assignment.attemptsAllowed;

  // First time ever doing this experiment -> baseline syllabus question set
  if (priorLabSubmissionsCount === 0) {
    return {
      assessmentSetId: null,
      assignmentId: assignment.id,
      experimentId: experiment.id,
      source: "baseline",
      aiModel: null,
      attemptNumber: 1,
      attemptsUsed,
      attemptsAllowed: assignment.attemptsAllowed,
      attemptsExhausted,
      priorLabSubmissionsCount: 0,
      tasks: experiment.tasks,
      createdAt: null,
    };
  }

  // If attempts on this assignment are already exhausted, return the latest persisted set (no new Gemini call)
  const targetAttemptNumber = attemptsExhausted ? attemptsUsed : attemptsUsed + 1;

  const existingSetRows = await db
    .select()
    .from(generatedAssessmentSets)
    .where(
      and(
        eq(generatedAssessmentSets.studentId, params.studentId),
        eq(generatedAssessmentSets.assignmentId, assignment.id),
        eq(generatedAssessmentSets.attemptNumber, targetAttemptNumber)
      )
    )
    .limit(1);

  if (existingSetRows.length > 0) {
    const existing = existingSetRows[0];
    return {
      assessmentSetId: existing.id,
      assignmentId: assignment.id,
      experimentId: experiment.id,
      source: existing.source === "baseline" ? "baseline" : "gemini",
      aiModel: existing.aiModel,
      attemptNumber: existing.attemptNumber,
      attemptsUsed,
      attemptsAllowed: assignment.attemptsAllowed,
      attemptsExhausted,
      priorLabSubmissionsCount,
      tasks: existing.tasks as unknown as AutoGradedTask[],
      createdAt: existing.createdAt.toISOString(),
    };
  }

  if (attemptsExhausted) {
    return {
      assessmentSetId: null,
      assignmentId: assignment.id,
      experimentId: experiment.id,
      source: "baseline",
      aiModel: null,
      attemptNumber: targetAttemptNumber,
      attemptsUsed,
      attemptsAllowed: assignment.attemptsAllowed,
      attemptsExhausted: true,
      priorLabSubmissionsCount,
      tasks: experiment.tasks,
      createdAt: null,
    };
  }

  // Collect all previously seen prompts for this student & experiment (baseline + all prior generated sets)
  const priorSets = await db
    .select({ tasks: generatedAssessmentSets.tasks })
    .from(generatedAssessmentSets)
    .where(
      and(
        eq(generatedAssessmentSets.studentId, params.studentId),
        eq(generatedAssessmentSets.experimentId, experiment.id)
      )
    )
    .orderBy(desc(generatedAssessmentSets.createdAt))
    .limit(8);

  const previousPrompts: string[] = [
    ...experiment.tasks.map((t) => t.prompt),
    ...priorSets.flatMap((row) =>
      Array.isArray(row.tasks)
        ? row.tasks
            .map((t: any) => (typeof t?.prompt === "string" ? t.prompt : ""))
            .filter(Boolean)
        : []
    ),
  ];

  const now = new Date();

  // Opportunistically purge expired temporary cache entries so the pool stays fresh
  try {
    await db
      .delete(generatedAssessmentCache)
      .where(lte(generatedAssessmentCache.expiresAt, now));
  } catch (cleanupErr: any) {
    console.warn(
      "[AssessmentQuestionService] Expired cache cleanup skipped:",
      cleanupErr?.message || cleanupErr
    );
  }

  // Check temporary database cache for an unexpired, unseen Gemini variant for this experiment
  const activeCacheRows = await db
    .select()
    .from(generatedAssessmentCache)
    .where(
      and(
        eq(generatedAssessmentCache.experimentId, experiment.id),
        gt(generatedAssessmentCache.expiresAt, now)
      )
    )
    .orderBy(asc(generatedAssessmentCache.usageCount), desc(generatedAssessmentCache.createdAt))
    .limit(20);

  const cacheCandidates: CachedAssessmentCandidate[] = activeCacheRows.map((row) => ({
    id: row.id,
    experimentId: row.experimentId,
    aiModel: row.aiModel,
    tasks: (row.tasks as unknown as AutoGradedTask[]) || [],
    usageCount: row.usageCount,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  }));

  const cachedVariant = selectUnseenCachedVariant(cacheCandidates, previousPrompts, now);
  const setId = `aset-${crypto.randomUUID()}`;
  let finalTasks: AutoGradedTask[];
  let resolvedAiModel: string | null;
  let cacheHit = false;
  let matchedCacheId: string | null = null;

  if (cachedVariant) {
    // Cache hit: reuse unseen cached Gemini variant with fresh per-attempt task IDs
    finalTasks = cloneCachedTasksForSet(cachedVariant.tasks, setId, experiment.id);
    resolvedAiModel = cachedVariant.aiModel;
    cacheHit = true;
    matchedCacheId = cachedVariant.id;
  } else {
    // Cache miss: generate a fresh non-repeating variant via Google Gemini and store it in the temporary cache
    const cachedPromptsForVariety = activeCacheRows
      .slice(0, 2)
      .flatMap((row) =>
        Array.isArray(row.tasks)
          ? row.tasks
              .map((t: any) => (typeof t?.prompt === "string" ? t.prompt : ""))
              .filter(Boolean)
          : []
      );
    const promptsToAvoid = Array.from(
      new Set([...previousPrompts, ...cachedPromptsForVariety])
    );

    const blueprint = buildBlueprintFromExperiment(experiment);
    const generated = await generateLabAssessmentQuestionsWithGemini({
      experimentTitle: experiment.title,
      experimentCode: experiment.code,
      subject: experiment.subject,
      syllabusTag: experiment.syllabusTag,
      description: experiment.description,
      objectives: experiment.objectives,
      apparatusList: experiment.apparatusList,
      keyFormulas: experiment.keyFormulas,
      procedureSteps: experiment.procedureSteps || [],
      attemptNumber: targetAttemptNumber,
      priorSubmissionCount: priorLabSubmissionsCount,
      blueprint,
      previousPrompts: promptsToAvoid,
    });

    finalTasks = normalizeGeneratedTasks({
      rawTasks: generated.tasks,
      experiment,
      setId,
      previousPrompts,
    });
    resolvedAiModel = generated.model;

    // Store newly generated variant in the temporary database cache with TTL
    const promptSignature = computePromptSignature(finalTasks);
    const expiresAt = new Date(Date.now() + getAssessmentCacheTtlMs());
    try {
      await db
        .insert(generatedAssessmentCache)
        .values({
          id: `acache-${crypto.randomUUID()}`,
          experimentId: experiment.id,
          promptSignature,
          aiModel: generated.model,
          tasks: finalTasks as unknown as Record<string, unknown>[],
          usageCount: 1,
          expiresAt,
        })
        .onConflictDoNothing({
          target: [
            generatedAssessmentCache.experimentId,
            generatedAssessmentCache.promptSignature,
          ],
        });
    } catch (cacheWriteErr: any) {
      // Non-fatal: still persist and serve the freshly generated question set
      console.warn(
        "[AssessmentQuestionService] Failed writing temporary cache entry:",
        cacheWriteErr?.message || cacheWriteErr
      );
    }
  }

  // Persist idempotently (handles concurrent requests for the same attempt cleanly)
  try {
    const [inserted] = await db
      .insert(generatedAssessmentSets)
      .values({
        id: setId,
        studentId: params.studentId,
        assignmentId: assignment.id,
        experimentId: experiment.id,
        attemptNumber: targetAttemptNumber,
        priorSubmissionCount: priorLabSubmissionsCount,
        source: "gemini",
        aiModel: resolvedAiModel,
        tasks: finalTasks as unknown as Record<string, unknown>[],
      })
      .onConflictDoNothing({
        target: [
          generatedAssessmentSets.studentId,
          generatedAssessmentSets.assignmentId,
          generatedAssessmentSets.attemptNumber,
        ],
      })
      .returning();

    if (inserted) {
      if (matchedCacheId) {
        try {
          await db
            .update(generatedAssessmentCache)
            .set({
              usageCount: sql`${generatedAssessmentCache.usageCount} + 1`,
            })
            .where(eq(generatedAssessmentCache.id, matchedCacheId));
        } catch (usageErr: any) {
          console.warn(
            "[AssessmentQuestionService] Failed incrementing cache usage count:",
            usageErr?.message || usageErr
          );
        }
      }

      return {
        assessmentSetId: inserted.id,
        assignmentId: assignment.id,
        experimentId: experiment.id,
        source: "gemini",
        aiModel: inserted.aiModel,
        cacheHit,
        attemptNumber: inserted.attemptNumber,
        attemptsUsed,
        attemptsAllowed: assignment.attemptsAllowed,
        attemptsExhausted: false,
        priorLabSubmissionsCount,
        tasks: inserted.tasks as unknown as AutoGradedTask[],
        createdAt: inserted.createdAt.toISOString(),
      };
    }

    // Concurrent request won the race — load the persisted row
    const raceRow = await db
      .select()
      .from(generatedAssessmentSets)
      .where(
        and(
          eq(generatedAssessmentSets.studentId, params.studentId),
          eq(generatedAssessmentSets.assignmentId, assignment.id),
          eq(generatedAssessmentSets.attemptNumber, targetAttemptNumber)
        )
      )
      .limit(1);

    if (raceRow.length > 0) {
      return {
        assessmentSetId: raceRow[0].id,
        assignmentId: assignment.id,
        experimentId: experiment.id,
        source: "gemini",
        aiModel: raceRow[0].aiModel,
        cacheHit: true,
        attemptNumber: raceRow[0].attemptNumber,
        attemptsUsed,
        attemptsAllowed: assignment.attemptsAllowed,
        attemptsExhausted: false,
        priorLabSubmissionsCount,
        tasks: raceRow[0].tasks as unknown as AutoGradedTask[],
        createdAt: raceRow[0].createdAt.toISOString(),
      };
    }
  } catch (err) {
    console.error("[AssessmentQuestionService] Failed persisting generated question set:", err);
    throw new Error("Failed to save generated lab assessment questions.", { cause: err });
  }

  throw new Error("Failed to persist generated lab assessment questions.");
}

/**
 * Resolves the authoritative persisted assessment set for server-side grading
 * inside a submission transaction (or standalone query).
 */
export async function resolvePersistedAssessmentSetForAttempt(params: {
  tx?: any;
  studentId: string;
  assignmentId: string;
  experimentId: string;
  attemptNumber: number;
  assessmentSetId?: string | null;
}): Promise<{
  id: string;
  source: string;
  aiModel: string | null;
  tasks: AutoGradedTask[];
} | null> {
  await ensureGeneratedAssessmentTableExists();
  const runner = params.tx || db;

  if (params.assessmentSetId) {
    const rows = await runner
      .select()
      .from(generatedAssessmentSets)
      .where(eq(generatedAssessmentSets.id, params.assessmentSetId))
      .limit(1);

    if (rows.length === 0) {
      throw new Error("BAD_REQUEST: Specified assessmentSetId does not exist.");
    }
    const row = rows[0];
    if (row.studentId !== params.studentId) {
      throw new Error("FORBIDDEN: Cannot submit against another student's assessment set.");
    }
    if (row.assignmentId !== params.assignmentId || row.experimentId !== params.experimentId) {
      throw new Error("BAD_REQUEST: Assessment set does not match this assignment or experiment.");
    }
    return {
      id: row.id,
      source: row.source,
      aiModel: row.aiModel,
      tasks: row.tasks as unknown as AutoGradedTask[],
    };
  }

  // Auto-resolve if a generated set exists for (studentId, assignmentId, attemptNumber)
  const rows = await runner
    .select()
    .from(generatedAssessmentSets)
    .where(
      and(
        eq(generatedAssessmentSets.studentId, params.studentId),
        eq(generatedAssessmentSets.assignmentId, params.assignmentId),
        eq(generatedAssessmentSets.attemptNumber, params.attemptNumber)
      )
    )
    .limit(1);

  if (rows.length === 0) return null;
  return {
    id: rows[0].id,
    source: rows[0].source,
    aiModel: rows[0].aiModel,
    tasks: rows[0].tasks as unknown as AutoGradedTask[],
  };
}

/**
 * Resolves dynamic `viva_text` tasks for a student's active AI Viva session
 * from persisted `generated_assessment_sets` when present.
 */
export async function resolveGeneratedVivaTasks(params: {
  studentId: string;
  experimentId: string;
  assignmentId?: string | null;
  assessmentSetId?: string | null;
  taskId?: string | null;
}): Promise<AutoGradedTask[] | null> {
  await ensureGeneratedAssessmentTableExists();

  // 1. Explicit assessmentSetId (strictly verified for student + experiment)
  if (params.assessmentSetId) {
    const rows = await db
      .select()
      .from(generatedAssessmentSets)
      .where(
        and(
          eq(generatedAssessmentSets.id, params.assessmentSetId),
          eq(generatedAssessmentSets.studentId, params.studentId),
          eq(generatedAssessmentSets.experimentId, params.experimentId)
        )
      )
      .limit(1);
    if (rows.length > 0) {
      const vivaTasks = (rows[0].tasks as unknown as AutoGradedTask[]).filter(
        (t) => t.type === "viva_text"
      );
      if (vivaTasks.length > 0) return vivaTasks;
    }
  }

  // 2. Match by generated taskId across this student's recent sets for this experiment
  if (params.taskId && params.taskId.startsWith("gen-")) {
    const recentSets = await db
      .select()
      .from(generatedAssessmentSets)
      .where(
        and(
          eq(generatedAssessmentSets.studentId, params.studentId),
          eq(generatedAssessmentSets.experimentId, params.experimentId)
        )
      )
      .orderBy(desc(generatedAssessmentSets.createdAt))
      .limit(10);

    for (const row of recentSets) {
      const tasks = (row.tasks as unknown as AutoGradedTask[]) || [];
      if (tasks.some((t) => t.id === params.taskId && t.type === "viva_text")) {
        return tasks.filter((t) => t.type === "viva_text");
      }
    }
  }

  // 3. Fallback: latest generated set for this student + assignment's open attempt
  if (params.assignmentId) {
    const attemptsRows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(submissions)
      .where(
        and(
          eq(submissions.studentId, params.studentId),
          eq(submissions.assignmentId, params.assignmentId)
        )
      );
    const openAttempt = (attemptsRows[0]?.count ?? 0) + 1;
    const rows = await db
      .select()
      .from(generatedAssessmentSets)
      .where(
        and(
          eq(generatedAssessmentSets.studentId, params.studentId),
          eq(generatedAssessmentSets.assignmentId, params.assignmentId),
          eq(generatedAssessmentSets.attemptNumber, openAttempt)
        )
      )
      .limit(1);

    if (rows.length > 0) {
      const vivaTasks = (rows[0].tasks as unknown as AutoGradedTask[]).filter(
        (t) => t.type === "viva_text"
      );
      if (vivaTasks.length > 0) return vivaTasks;
    }
  }

  return null;
}
