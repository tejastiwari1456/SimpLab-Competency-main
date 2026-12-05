import React, { useState } from 'react';
import {
  TrendingUp,
  Eye,
  ShieldCheck,
  MessageSquare,
} from 'lucide-react';
import {
  CompetencyKey,
  COMPETENCY_DIMENSIONS,
  StudentSubmission,
  CurrentUser,
  StudentCompetencyReport,
  VivaSessionRecord,
} from '../../types';
import { EXPERIMENTS } from '../../data/mockData';
import { SubmissionDetailModal, VivaReportModal } from './AssessmentDetailModals';

interface StudentProgressViewProps {
  token?: string | null;
  competencyScores: Record<CompetencyKey, number>;
  competencyReport?: StudentCompetencyReport | null;
  submissions: StudentSubmission[];
  vivaSessions?: VivaSessionRecord[];
  currentUser: CurrentUser;
  onPractice?: (experimentId: string) => void;
}

export const StudentProgressView: React.FC<StudentProgressViewProps> = ({
  token = null,
  competencyScores,
  competencyReport = null,
  submissions,
  vivaSessions = [],
  currentUser,
}) => {
  const [selectedSubmission, setSelectedSubmission] = useState<StudentSubmission | null>(null);
  const [selectedVivaSession, setSelectedVivaSession] = useState<VivaSessionRecord | null>(null);

  const overallMastery =
    competencyReport?.overallScore ??
    Math.round(
      (Object.keys(COMPETENCY_DIMENSIONS) as CompetencyKey[]).reduce(
        (sum, key) => sum + (competencyScores[key] ?? 0) * COMPETENCY_DIMENSIONS[key].weight,
        0
      )
    );

  const enrollmentCode = currentUser.enrollmentCode || currentUser.id.slice(0, 12);

  return (
    <div id="student-progress-view" className="space-y-6">
      {/* 1. Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-6 shadow-xs transition-colors">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/70 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Verified Assessment Record
            </span>
            <span className="text-xs text-stone-500 dark:text-stone-400">
              {currentUser.name} • ID: {enrollmentCode}
            </span>
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-100">
            Academic Progress & Assessment Log
          </h1>
          <p className="mt-1 text-xs text-stone-600 dark:text-stone-300 max-w-2xl leading-relaxed">
            Review your server-verified practical competency scores, evaluated laboratory submissions, instructor feedback, and AI Viva transcripts.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-850 px-4 py-3 text-center min-w-[115px]">
            <span className="block text-[10px] uppercase font-bold text-stone-500 dark:text-stone-400">
              Overall Mastery
            </span>
            <span className="mt-0.5 block text-2xl font-black font-mono text-stone-900 dark:text-stone-100">
              {overallMastery}%
            </span>
          </div>

          <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/30 px-4 py-3 text-center min-w-[115px]">
            <span className="block text-[10px] uppercase font-bold text-amber-800 dark:text-amber-300">
              Submissions
            </span>
            <span className="mt-0.5 block text-2xl font-black font-mono text-amber-700 dark:text-amber-400">
              {submissions.length}
            </span>
          </div>
        </div>
      </div>

      {/* 2. Competency Dimension Progress */}
      <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-stone-100 dark:border-stone-800 pb-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-amber-500" />
            <div>
              <h2 className="text-sm font-bold text-stone-900 dark:text-stone-100">
                Syllabus Practical Competency Standing
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-stone-400">
                Current proficiency across the five assessed laboratory competency dimensions.
              </p>
            </div>
          </div>
          <span className="text-xs font-mono text-stone-500 dark:text-stone-400">
            {competencyReport?.experimentsEvaluatedCount ?? submissions.length} labs evaluated
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {(Object.keys(COMPETENCY_DIMENSIONS) as CompetencyKey[]).map((key) => {
            const dim = COMPETENCY_DIMENSIONS[key];
            const score = competencyScores[key] ?? 0;
            const detail = competencyReport?.dimensions?.find((d) => d.key === key);

            let barColor = 'bg-amber-500';
            if (score >= 85) barColor = 'bg-emerald-500';
            else if (score < 70) barColor = 'bg-rose-500';

            return (
              <div
                key={key}
                className="rounded-xl border border-stone-100 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-850/40 p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-stone-900 dark:text-stone-100">{dim.label}</span>
                  <span className="font-mono font-bold text-stone-900 dark:text-stone-100">
                    {score}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-stone-200 dark:bg-stone-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${barColor} transition-all duration-500`}
                    style={{ width: `${score}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-stone-400">
                  <span className="truncate">{dim.description}</span>
                  {detail && (
                    <span className="font-mono text-[10px] shrink-0">
                      Lab {detail.experimentContribution}% • Viva {detail.vivaContribution}%
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Verified Practical Assessment Log */}
      <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3 border-b border-stone-100 dark:border-stone-800 pb-2.5">
          <div>
            <h2 className="text-sm font-bold text-stone-900 dark:text-stone-100">
              Verified Practical Assessment Log
            </h2>
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              Click any submission row to inspect apparatus observations, task grades, and instructor feedback.
            </p>
          </div>
          <span className="rounded-full bg-stone-100 dark:bg-stone-800 px-2.5 py-0.5 text-xs font-mono font-bold text-stone-700 dark:text-stone-300 shrink-0">
            {submissions.length} submissions • {vivaSessions.length} viva sessions
          </span>
        </div>

        {submissions.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-stone-100 dark:border-stone-800 text-stone-500 dark:text-stone-400 font-medium">
                <tr>
                  <th className="pb-2">Experiment</th>
                  <th className="pb-2">Attempt</th>
                  <th className="pb-2">Official Score</th>
                  <th className="pb-2">Evaluation Status</th>
                  <th className="pb-2">Submitted</th>
                  <th className="pb-2">Feedback</th>
                  <th className="pb-2 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {submissions.map((sub) => {
                  const exp = EXPERIMENTS.find((e) => e.id === sub.experimentId);
                  const effectiveScore = sub.facultyScore ?? sub.totalScore;
                  const pct = Math.round(
                    (Number(effectiveScore) / Number(sub.maxScore || 100)) * 100
                  );
                  return (
                    <tr
                      key={sub.id}
                      onClick={() => setSelectedSubmission(sub)}
                      className="text-stone-800 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-850/70 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 font-semibold">{exp?.title || sub.experimentId}</td>
                      <td className="py-2.5 font-mono text-[11px]">#{sub.attemptNumber}</td>
                      <td className="py-2.5">
                        <span className="rounded bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 font-bold text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                          {pct}%
                        </span>
                      </td>
                      <td className="py-2.5 capitalize text-[11px]">
                        {(sub.evaluationStatus || 'auto_graded').replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 text-stone-500">
                        {new Date(sub.submittedAt).toLocaleDateString()}
                      </td>
                      <td className="py-2.5 text-[11px] text-stone-600 dark:text-stone-400 max-w-[200px] truncate">
                        {sub.instructorFeedback || 'Auto-graded / pending comment'}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedSubmission(sub);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-200 dark:border-stone-700 px-2 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                        >
                          <Eye className="h-3 w-3" />
                          <span>Inspect</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-stone-500 dark:text-stone-400">
            No lab submission records available yet.
          </p>
        )}
      </div>

      {/* 4. AI Viva History */}
      {vivaSessions.length > 0 && (
        <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-stone-100 dark:border-stone-800 pb-2.5">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-bold text-stone-900 dark:text-stone-100">
                Recorded AI Viva Sessions
              </h2>
            </div>
            <span className="text-xs font-mono text-stone-500 dark:text-stone-400">
              {vivaSessions.length} session{vivaSessions.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {vivaSessions.map((session) => {
              const exp = EXPERIMENTS.find((e) => e.id === session.experimentId);
              return (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => setSelectedVivaSession(session)}
                  className="text-left rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-850/60 p-3.5 text-xs space-y-1.5 hover:border-amber-400 dark:hover:border-amber-600 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-stone-900 dark:text-stone-100">
                      {exp?.title || session.experimentId}
                    </span>
                    <span className="rounded-full bg-amber-100 dark:bg-amber-950/70 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-900 dark:text-amber-300">
                      {Math.round(Number(session.overallScore))}%
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    Attempt #{session.attemptNumber} • {session.answeredCount}/{session.questionsCount} answered
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Submission Detail Modal */}
      {selectedSubmission && (
        <SubmissionDetailModal
          submission={selectedSubmission}
          token={token}
          onClose={() => setSelectedSubmission(null)}
        />
      )}

      {/* AI Viva Detail Modal */}
      {selectedVivaSession && (
        <VivaReportModal
          session={selectedVivaSession}
          token={token}
          onClose={() => setSelectedVivaSession(null)}
        />
      )}
    </div>
  );
};
