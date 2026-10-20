BEGIN;

ALTER TABLE ai.agent_prompts
    ADD COLUMN deleted_at TIMESTAMPTZ;

ALTER TABLE ai.agent_analysis_results
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN deleted_at TIMESTAMPTZ;

CREATE INDEX agent_prompts_active_key_idx
    ON ai.agent_prompts (prompt_key, version DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX agent_analysis_results_active_request_history_idx
    ON ai.agent_analysis_results (
        delivery_request_id,
        delivery_request_revision_number DESC,
        created_at DESC,
        id DESC
    )
    WHERE deleted_at IS NULL;

COMMIT;
