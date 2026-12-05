import test from "node:test";
import assert from "node:assert/strict";
import { getExperimentById, gradeExperimentTasks } from "./experimentCatalog.ts";
import {
  cloneCachedTasksForSet,
  computePromptSignature,
  getAssessmentCacheTtlMs,
  normalizeGeneratedTasks,
  selectUnseenCachedVariant,
  type CachedAssessmentCandidate,
} from "./assessmentQuestionService.ts";
import type { RawGeneratedAssessmentTask } from "./geminiClient.ts";

function buildValidRawTasks(): RawGeneratedAssessmentTask[] {
  return [
    {
      stage: "pre_lab",
      type: "parameter_select",
      title: "Voltmeter Lead Polarity & Range Selection",
      competencyDimension: "setup_adherence",
      prompt:
        "Before energizing a 12 V DC circuit with a 150 Ohm load resistor, which voltmeter configuration prevents off-scale deflection?",
      options: [
        { id: "opt-a", text: "Connect voltmeter in parallel across the load on the 0–15 V range." },
        { id: "opt-b", text: "Connect voltmeter in series with the battery on the 0–2 V range." },
        { id: "opt-c", text: "Connect voltmeter across the open switch on the 0–1 V range." },
        { id: "opt-d", text: "Short-circuit the voltmeter leads to zero the rheostat." },
      ],
      correctOptionId: "opt-a",
      correctNumericAnswer: 0,
      numericTolerance: 0,
      rubric: "",
      hint: "Consider how voltmeters sample potential difference without carrying main loop current.",
      explanation:
        "A high-impedance voltmeter is connected in parallel across the resistor with a range exceeding 12 V.",
    },
    {
      stage: "during_lab",
      type: "mcq",
      title: "Diagnosing Rheostat Wiper Oxidation",
      competencyDimension: "troubleshooting_safety",
      prompt:
        "While sliding the rheostat contact smoothly, the ammeter intermittently drops to 0.00 A while the supply voltmeter remains steady. What is the most likely cause?",
      options: [
        { id: "opt-a", text: "Intermittent open-circuit contact at the oxidized rheostat wiper." },
        { id: "opt-b", text: "The wire resistor spontaneously became a superconductor." },
        { id: "opt-c", text: "The DC power supply polarity inverted automatically." },
        { id: "opt-d", text: "Room temperature dropped below absolute zero." },
      ],
      correctOptionId: "opt-a",
      correctNumericAnswer: 0,
      numericTolerance: 0,
      rubric: "",
      hint: "Think about what causes total current to vanish while source voltage stays present.",
      explanation:
        "An oxidized or loose rheostat wiper breaks loop continuity, dropping current to zero while voltage stays up.",
    },
    {
      stage: "during_lab",
      type: "numeric",
      title: "Wire Resistance from Fresh V–I Trial",
      competencyDimension: "data_interpretation",
      prompt:
        "A student records V = 7.2 V across an unknown wire while the milliammeter reads I = 180 mA. Calculate the resistance R in Ohms.",
      options: [],
      correctOptionId: "",
      correctNumericAnswer: 40,
      numericTolerance: 0.8,
      rubric: "",
      hint: "Convert current from milliamperes to amperes before applying Ohm's Law.",
      explanation: "Using R = V / I = 7.2 V / 0.18 A = 40 Ohms.",
    },
    {
      stage: "viva",
      type: "viva_text",
      title: "Thermal Drift & Non-Ohmic Departure",
      competencyDimension: "experimental_design",
      prompt:
        "Explain why keeping current flowing continuously at high voltage causes the V–I curve of a metallic wire to bend away from a straight line, and how you would modify your procedure to minimize this error.",
      options: [],
      correctOptionId: "",
      correctNumericAnswer: 0,
      numericTolerance: 0,
      rubric:
        "Student must explain Joule heating (P = I^2 R) raising wire temperature, increasing lattice vibrations and metallic resistivity (positive temperature coefficient), causing R = V/I to rise, and propose opening the key between readings or using lower currents.",
      hint: "Think about electrical power dissipation and how metal resistivity depends on temperature.",
      explanation:
        "Joule heating raises wire temperature and resistance; tapping the key briefly between readings preserves isothermal conditions.",
    },
  ];
}

test("normalizeGeneratedTasks maps valid Gemini tasks to experiment blueprint with unique IDs and exact point total", () => {
  const exp = getExperimentById("exp-ohms-law");
  assert.ok(exp, "exp-ohms-law must exist");

  const tasks = normalizeGeneratedTasks({
    rawTasks: buildValidRawTasks(),
    experiment: exp,
    setId: "aset-12345678-abcd",
    previousPrompts: exp.tasks.map((t) => t.prompt),
  });

  assert.equal(tasks.length, exp.tasks.length);
  assert.equal(
    tasks.reduce((sum, t) => sum + t.points, 0),
    exp.tasks.reduce((sum, t) => sum + t.points, 0)
  );
  assert.ok(tasks.every((t) => t.id.startsWith("gen-12345678-")));
  assert.equal(tasks[1].type, "mcq");
  assert.equal(tasks[2].type, "numeric");
  assert.equal(tasks[2].correctAnswer, 40);
  assert.equal(tasks[2].numericTolerance, 0.8);
  assert.equal(tasks[3].type, "viva_text");
  assert.ok((tasks[3].rubric || "").length >= 20);
});

test("normalizeGeneratedTasks rejects repeated prompts from prior submissions", () => {
  const exp = getExperimentById("exp-ohms-law");
  assert.ok(exp);

  const raw = buildValidRawTasks();
  raw[0].prompt = exp.tasks[0].prompt; // Repeat baseline prompt

  assert.throws(
    () =>
      normalizeGeneratedTasks({
        rawTasks: raw,
        experiment: exp,
        setId: "aset-dup00001",
        previousPrompts: exp.tasks.map((t) => t.prompt),
      }),
    /repeated a previously asked question/i
  );
});

test("normalizeGeneratedTasks rejects invalid correctOptionId or missing viva rubric", () => {
  const exp = getExperimentById("exp-ohms-law");
  assert.ok(exp);

  const badOptionRaw = buildValidRawTasks();
  badOptionRaw[0].correctOptionId = "opt-z";
  assert.throws(
    () =>
      normalizeGeneratedTasks({
        rawTasks: badOptionRaw,
        experiment: exp,
        setId: "aset-badopt01",
        previousPrompts: [],
      }),
    /valid correct option/i
  );

  const badRubricRaw = buildValidRawTasks();
  badRubricRaw[3].rubric = "too short";
  assert.throws(
    () =>
      normalizeGeneratedTasks({
        rawTasks: badRubricRaw,
        experiment: exp,
        setId: "aset-badrub01",
        previousPrompts: [],
      }),
    /missing a grading rubric/i
  );
});

test("gradeExperimentTasks grades authoritatively against dynamic Gemini-generated tasks", () => {
  const exp = getExperimentById("exp-ohms-law");
  assert.ok(exp);

  const dynamicTasks = normalizeGeneratedTasks({
    rawTasks: buildValidRawTasks(),
    experiment: exp,
    setId: "aset-grade001",
    previousPrompts: exp.tasks.map((t) => t.prompt),
  });

  const answers: Record<string, unknown> = {
    [dynamicTasks[0].id]: { studentAnswer: "opt-a", score: 999 },
    [dynamicTasks[1].id]: { studentAnswer: "opt-b", score: 999 }, // wrong answer (spoofed score ignored)
    [dynamicTasks[2].id]: { studentAnswer: 40.4, score: 999 }, // within ±0.8 tolerance
    [dynamicTasks[3].id]: { studentAnswer: "fake", score: 999 },
  };

  const persistedViva = [
    {
      taskId: dynamicTasks[3].id,
      questionText: dynamicTasks[3].prompt,
      competencyDimension: dynamicTasks[3].competencyDimension,
      studentAnswer:
        "Joule heating raises wire temperature and lattice collisions, increasing resistance; open the key between readings.",
      score: 90,
      maxPoints: dynamicTasks[3].points,
      passed: true,
      aiFeedback: "Strong physical mechanism explanation.",
      rubricCriteriaMet: ["Joule heating", "Positive temperature coefficient"],
      missingConcepts: [],
    },
  ];

  const summary = gradeExperimentTasks("exp-ohms-law", answers, persistedViva, dynamicTasks);
  assert.equal(summary.maxScore, 100);
  assert.equal(summary.gradedTasks[dynamicTasks[0].id].passed, true);
  assert.equal(summary.gradedTasks[dynamicTasks[1].id].passed, false);
  assert.equal(summary.gradedTasks[dynamicTasks[1].id].score, 0);
  assert.equal(summary.gradedTasks[dynamicTasks[2].id].passed, true);
  // Expected: task0 + task2 + 90% of task3
  const expectedTotal =
    dynamicTasks[0].points +
    dynamicTasks[2].points +
    Math.round(0.9 * dynamicTasks[3].points * 100) / 100;
  assert.equal(summary.totalScore, expectedTotal);
});

test("selectUnseenCachedVariant skips expired entries and already-seen prompts while preferring least-used variants", () => {
  const exp = getExperimentById("exp-ohms-law");
  assert.ok(exp);

  const variantA = normalizeGeneratedTasks({
    rawTasks: buildValidRawTasks(),
    experiment: exp,
    setId: "aset-varA0001",
    previousPrompts: [],
  });

  const variantBRaw = buildValidRawTasks().map((t, idx) => ({
    ...t,
    prompt: `${t.prompt} (Variant B trial #${idx + 2})`,
  }));
  const variantB = normalizeGeneratedTasks({
    rawTasks: variantBRaw,
    experiment: exp,
    setId: "aset-varB0002",
    previousPrompts: [],
  });

  const now = new Date("2026-12-05T12:00:00Z");
  const candidates: CachedAssessmentCandidate[] = [
    {
      id: "acache-expired",
      experimentId: "exp-ohms-law",
      aiModel: "gemini-4-hydrogen",
      tasks: variantB,
      usageCount: 0,
      createdAt: new Date("2026-12-04T00:00:00Z"),
      expiresAt: new Date("2026-12-05T11:59:59Z"), // Expired 1s ago
    },
    {
      id: "acache-high-use",
      experimentId: "exp-ohms-law",
      aiModel: "gemini-4-hydrogen",
      tasks: variantA,
      usageCount: 5,
      createdAt: new Date("2026-12-05T10:00:00Z"),
      expiresAt: new Date("2026-12-06T10:00:00Z"),
    },
    {
      id: "acache-low-use",
      experimentId: "exp-ohms-law",
      aiModel: "gemini-4-hydrogen",
      tasks: variantB,
      usageCount: 1,
      createdAt: new Date("2026-12-05T09:00:00Z"),
      expiresAt: new Date("2026-12-06T09:00:00Z"),
    },
  ];

  // Student who only saw baseline gets least-used unexpired variant (acache-low-use)
  const firstPick = selectUnseenCachedVariant(
    candidates,
    exp.tasks.map((t) => t.prompt),
    now
  );
  assert.equal(firstPick?.id, "acache-low-use");

  // Student who already saw variantB gets variantA instead (maintaining variety!)
  const secondPick = selectUnseenCachedVariant(
    candidates,
    [...exp.tasks.map((t) => t.prompt), ...variantB.map((t) => t.prompt)],
    now
  );
  assert.equal(secondPick?.id, "acache-high-use");

  // Student who saw both variantA and variantB gets null -> forces a fresh Gemini API call
  const exhaustedPick = selectUnseenCachedVariant(
    candidates,
    [...variantA.map((t) => t.prompt), ...variantB.map((t) => t.prompt)],
    now
  );
  assert.equal(exhaustedPick, null);
});

test("cloneCachedTasksForSet assigns isolated per-set IDs and computePromptSignature is order-independent", () => {
  const exp = getExperimentById("exp-ohms-law");
  assert.ok(exp);

  const original = normalizeGeneratedTasks({
    rawTasks: buildValidRawTasks(),
    experiment: exp,
    setId: "aset-orig0001",
    previousPrompts: [],
  });

  const cloned = cloneCachedTasksForSet(original, "aset-next9999-xyz", "exp-ohms-law");
  assert.equal(cloned.length, original.length);
  assert.ok(cloned.every((t) => t.id.startsWith("gen-next9999-")));
  assert.notEqual(cloned[0].id, original[0].id);
  assert.equal(
    computePromptSignature(original),
    computePromptSignature([...cloned].reverse())
  );

  // Verify TTL clamping bounds
  assert.equal(getAssessmentCacheTtlMs({} as NodeJS.ProcessEnv), 24 * 3600 * 1000);
  assert.equal(
    getAssessmentCacheTtlMs({ ASSESSMENT_CACHE_TTL_HOURS: "6" } as NodeJS.ProcessEnv),
    6 * 3600 * 1000
  );
  assert.equal(
    getAssessmentCacheTtlMs({ ASSESSMENT_CACHE_TTL_HOURS: "9999" } as NodeJS.ProcessEnv),
    168 * 3600 * 1000
  );
});
