-- Migration 008: Temporary Database Cache for Gemini-Generated Lab Assessment Questions
-- Reduces redundant Gemini API calls across students while preserving per-student
-- non-repeating question variety and automatic TTL expiration.

CREATE TABLE IF NOT EXISTS generated_assessment_cache (
  id VARCHAR(64) PRIMARY KEY,
  experiment_id VARCHAR(128) NOT NULL,
  prompt_signature VARCHAR(64) NOT NULL,
  ai_model VARCHAR(64),
  tasks JSONB NOT NULL,
  usage_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gen_assessment_cache_exp_sig
  ON generated_assessment_cache(experiment_id, prompt_signature);

CREATE INDEX IF NOT EXISTS idx_gen_assessment_cache_exp_expires
  ON generated_assessment_cache(experiment_id, expires_at);

CREATE INDEX IF NOT EXISTS idx_gen_assessment_cache_expires
  ON generated_assessment_cache(expires_at);
