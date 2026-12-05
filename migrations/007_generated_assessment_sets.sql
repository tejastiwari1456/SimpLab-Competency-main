-- Migration 007: Gemini-Generated Dynamic Lab Assessment Question Sets
-- Persists per-student, per-assignment, per-attempt generated assessment tasks so
-- subsequent lab submissions receive fresh non-repeating questions and server-side
-- authoritative grading evaluates against the persisted question set.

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
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gen_assessment_student_asg_attempt
  ON generated_assessment_sets(student_id, assignment_id, attempt_number);

CREATE INDEX IF NOT EXISTS idx_gen_assessment_student_exp_created
  ON generated_assessment_sets(student_id, experiment_id, created_at);

CREATE INDEX IF NOT EXISTS idx_gen_assessment_assignment
  ON generated_assessment_sets(assignment_id);
