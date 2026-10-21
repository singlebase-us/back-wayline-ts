BEGIN;

CREATE TABLE ai.conversation_sessions (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    delivery_request_id UUID NOT NULL UNIQUE,
    next_message_number INTEGER NOT NULL DEFAULT 1,
    active_analysis_id UUID,
    last_message_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX conversation_sessions_organization_page_idx
    ON ai.conversation_sessions (organization_id, updated_at DESC, id DESC);

COMMENT ON TABLE ai.conversation_sessions IS
    'The single AI-owned conversation session bound to a Hub Delivery Request.';

COMMENT ON COLUMN ai.conversation_sessions.delivery_request_id IS
    'Logical reference to a Hub Delivery Request; unique because one request has one conversation.';

COMMENT ON COLUMN ai.conversation_sessions.next_message_number IS
    'Atomic per-session sequence cursor allocated in the same transaction as message insertion.';

CREATE TABLE ai.conversation_messages (
    id UUID PRIMARY KEY,
    conversation_id UUID NOT NULL,
    message_number INTEGER NOT NULL,
    idempotency_key UUID NOT NULL,
    sender_type VARCHAR(16) NOT NULL,
    sender_user_id UUID,
    agent_analysis_id UUID,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT conversation_messages_session_fk
        FOREIGN KEY (conversation_id)
        REFERENCES ai.conversation_sessions (id)
        ON DELETE RESTRICT,
    CONSTRAINT conversation_messages_number_unique
        UNIQUE (conversation_id, message_number),
    CONSTRAINT conversation_messages_idempotency_unique
        UNIQUE (conversation_id, idempotency_key),
    CONSTRAINT conversation_messages_sender_type_check
        CHECK (sender_type IN ('user', 'agent'))
);

CREATE INDEX conversation_messages_history_idx
    ON ai.conversation_messages (conversation_id, message_number ASC, id ASC);

COMMENT ON TABLE ai.conversation_messages IS
    'Append-only user-visible conversation history. Model-only system and tool messages are not stored here.';

COMMENT ON COLUMN ai.conversation_messages.sender_user_id IS
    'Logical reference to the Hub User that authored a user message.';

CREATE TABLE ai.agent_analyses (
    id UUID PRIMARY KEY,
    conversation_id UUID NOT NULL,
    trigger_message_id UUID NOT NULL,
    trigger_message_number INTEGER NOT NULL,
    attempt_number INTEGER NOT NULL,
    retry_of_analysis_id UUID,
    agent_key VARCHAR(128) NOT NULL,
    agent_version VARCHAR(64) NOT NULL,
    runner_version VARCHAR(64) NOT NULL,
    request_payload JSONB NOT NULL DEFAULT '{}'::JSONB,
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    result_type VARCHAR(32),
    output_text TEXT,
    delivery_request_version_payload JSONB,
    error_code VARCHAR(128),
    error_message TEXT,
    is_retryable BOOLEAN,
    cancel_reason VARCHAR(64),
    trace_id VARCHAR(255),
    queued_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    lease_owner VARCHAR(255),
    lease_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT agent_analyses_conversation_fk
        FOREIGN KEY (conversation_id)
        REFERENCES ai.conversation_sessions (id)
        ON DELETE RESTRICT,
    CONSTRAINT agent_analyses_trigger_message_fk
        FOREIGN KEY (trigger_message_id)
        REFERENCES ai.conversation_messages (id)
        ON DELETE RESTRICT,
    CONSTRAINT agent_analyses_retry_fk
        FOREIGN KEY (retry_of_analysis_id)
        REFERENCES ai.agent_analyses (id)
        ON DELETE RESTRICT,
    CONSTRAINT agent_analyses_trigger_attempt_unique
        UNIQUE (trigger_message_id, attempt_number),
    CONSTRAINT agent_analyses_status_check
        CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'cancelled')),
    CONSTRAINT agent_analyses_result_type_check
        CHECK (result_type IS NULL OR result_type IN ('message', 'delivery_request_version'))
);

CREATE UNIQUE INDEX agent_analyses_active_conversation_unique
    ON ai.agent_analyses (conversation_id)
    WHERE status IN ('pending', 'running');

CREATE INDEX agent_analyses_conversation_history_idx
    ON ai.agent_analyses (conversation_id, created_at DESC, id DESC);

CREATE INDEX agent_analyses_pending_claim_idx
    ON ai.agent_analyses (queued_at ASC, id ASC)
    WHERE status = 'pending';

CREATE INDEX agent_analyses_expired_lease_idx
    ON ai.agent_analyses (lease_expires_at ASC, id ASC)
    WHERE status = 'running';

COMMENT ON TABLE ai.agent_analyses IS
    'One orchestration attempt triggered by an AI-owned conversation message. One analysis may execute multiple model runs.';

COMMENT ON COLUMN ai.agent_analyses.conversation_id IS
    'The AI-owned conversation in which this analysis was triggered.';

COMMENT ON COLUMN ai.agent_analyses.trigger_message_id IS
    'Reference to the AI conversation message that triggered this analysis.';

COMMENT ON COLUMN ai.agent_analyses.delivery_request_version_payload IS
    'Candidate delivery-request-version/v1 payload proposed to the Hub workspace.';

ALTER TABLE ai.conversation_sessions
    ADD CONSTRAINT conversation_sessions_active_analysis_fk
        FOREIGN KEY (active_analysis_id)
        REFERENCES ai.agent_analyses (id)
        ON DELETE RESTRICT;

ALTER TABLE ai.conversation_messages
    ADD CONSTRAINT conversation_messages_analysis_fk
        FOREIGN KEY (agent_analysis_id)
        REFERENCES ai.agent_analyses (id)
        ON DELETE RESTRICT;

CREATE TABLE ai.model_runs (
    id UUID PRIMARY KEY,
    analysis_id UUID NOT NULL,
    run_number INTEGER NOT NULL,
    purpose VARCHAR(128) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    model_provider VARCHAR(64) NOT NULL,
    model_name VARCHAR(128) NOT NULL,
    model_config JSONB NOT NULL DEFAULT '{}'::JSONB,
    provider_request_id VARCHAR(255),
    response_payload JSONB,
    output_text TEXT,
    input_tokens INTEGER,
    cached_input_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    usage_payload JSONB,
    cost_microusd BIGINT,
    latency_ms INTEGER,
    time_to_first_token_ms INTEGER,
    error_code VARCHAR(128),
    error_message TEXT,
    is_retryable BOOLEAN,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT model_runs_analysis_fk
        FOREIGN KEY (analysis_id)
        REFERENCES ai.agent_analyses (id)
        ON DELETE RESTRICT,
    CONSTRAINT model_runs_analysis_number_unique
        UNIQUE (analysis_id, run_number),
    CONSTRAINT model_runs_status_check
        CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'cancelled'))
);

CREATE INDEX model_runs_provider_request_idx
    ON ai.model_runs (model_provider, provider_request_id)
    WHERE provider_request_id IS NOT NULL;

COMMENT ON TABLE ai.model_runs IS
    'One actual outbound model call. Retries and multi-step agent calls are separate rows.';

CREATE TABLE ai.context_builds (
    id UUID PRIMARY KEY,
    model_run_id UUID NOT NULL UNIQUE,
    strategy_key VARCHAR(128) NOT NULL,
    strategy_version VARCHAR(64) NOT NULL,
    through_message_number INTEGER NOT NULL,
    max_input_tokens INTEGER NOT NULL,
    reserved_output_tokens INTEGER NOT NULL DEFAULT 0,
    final_input_tokens INTEGER NOT NULL,
    was_truncated BOOLEAN NOT NULL DEFAULT FALSE,
    rendered_input_hash BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT context_builds_model_run_fk
        FOREIGN KEY (model_run_id)
        REFERENCES ai.model_runs (id)
        ON DELETE RESTRICT
);

COMMENT ON TABLE ai.context_builds IS
    'Metadata for the exact context assembled for a model run. Full rendered input is intentionally not duplicated.';

COMMENT ON COLUMN ai.context_builds.through_message_number IS
    'Highest AI conversation message number eligible for this context build.';

COMMENT ON COLUMN ai.context_builds.rendered_input_hash IS
    'SHA-256 of the canonical final model input after rendering and truncation.';

CREATE TABLE ai.context_build_items (
    context_build_id UUID NOT NULL,
    ordinal INTEGER NOT NULL,
    source_type VARCHAR(32) NOT NULL,
    source_id UUID,
    source_sequence INTEGER,
    source_version VARCHAR(64),
    model_role VARCHAR(16) NOT NULL,
    content_transform VARCHAR(16) NOT NULL DEFAULT 'verbatim',
    token_count INTEGER NOT NULL,
    content_hash BYTEA NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    PRIMARY KEY (context_build_id, ordinal),
    CONSTRAINT context_build_items_build_fk
        FOREIGN KEY (context_build_id)
        REFERENCES ai.context_builds (id)
        ON DELETE RESTRICT,
    CONSTRAINT context_build_items_source_type_check CHECK (
        source_type IN (
            'prompt',
            'conversation_message',
            'delivery_request',
            'delivery_request_version',
            'delivery_request_change',
            'tool_result'
        )
    )
);

CREATE INDEX context_build_items_source_idx
    ON ai.context_build_items (source_type, source_id)
    WHERE source_id IS NOT NULL;

COMMENT ON TABLE ai.context_build_items IS
    'Ordered provenance of context segments. Hub-owned content is referenced, not copied.';

COMMENT ON COLUMN ai.context_build_items.source_id IS
    'Logical source reference. Cross-schema Hub references intentionally have no foreign key.';

COMMENT ON COLUMN ai.context_build_items.content_hash IS
    'SHA-256 of the rendered segment actually sent to the model.';

COMMIT;
