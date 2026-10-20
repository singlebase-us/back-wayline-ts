BEGIN;

DROP INDEX IF EXISTS ai.agent_analysis_results_active_request_history_idx;
DROP INDEX IF EXISTS ai.agent_prompts_active_key_idx;

ALTER TABLE ai.agent_analysis_results
    DROP COLUMN IF EXISTS deleted_at,
    DROP COLUMN IF EXISTS updated_at;

ALTER TABLE ai.agent_prompts
    DROP COLUMN IF EXISTS deleted_at;

COMMIT;
