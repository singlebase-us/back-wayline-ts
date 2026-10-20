BEGIN;

CREATE SCHEMA IF NOT EXISTS ai;

CREATE TABLE ai.agent_prompts (
    id UUID PRIMARY KEY,
    prompt_key VARCHAR(128) NOT NULL,
    prompt_content TEXT NOT NULL,
    version INTEGER NOT NULL,
    created_by_admin_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT agent_prompts_key_not_blank
        CHECK (BTRIM(prompt_key) <> ''),
    CONSTRAINT agent_prompts_key_format
        CHECK (prompt_key ~ '^[a-z][a-z0-9._-]{0,127}$'),
    CONSTRAINT agent_prompts_content_not_blank
        CHECK (BTRIM(prompt_content) <> ''),
    CONSTRAINT agent_prompts_version_positive
        CHECK (version > 0),
    CONSTRAINT agent_prompts_key_version_unique
        UNIQUE (prompt_key, version)
);

CREATE INDEX agent_prompts_latest_idx
    ON ai.agent_prompts (prompt_key, version DESC);

COMMENT ON TABLE ai.agent_prompts IS
    'Append-only Agent prompt versions. The highest version for a key is current.';

COMMENT ON COLUMN ai.agent_prompts.created_by_admin_id IS
    'Logical reference to the Admin User that created this version.';

CREATE TABLE ai.agent_analysis_results (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    delivery_request_id UUID NOT NULL,
    delivery_request_revision_number INTEGER NOT NULL,
    base_graph_revision INTEGER NOT NULL,
    prompt_id UUID NOT NULL,
    result_type VARCHAR(32) NOT NULL,
    input_text TEXT NOT NULL,
    graph_document_payload JSONB,
    graph_mutation_payload JSONB,
    output_text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT agent_analysis_results_prompt_fk
        FOREIGN KEY (prompt_id)
        REFERENCES ai.agent_prompts (id)
        ON DELETE RESTRICT,
    CONSTRAINT agent_analysis_results_request_revision_positive
        CHECK (delivery_request_revision_number > 0),
    CONSTRAINT agent_analysis_results_graph_revision_nonnegative
        CHECK (base_graph_revision >= 0),
    CONSTRAINT agent_analysis_results_type_check
        CHECK (result_type IN ('graph_document', 'graph_mutation')),
    CONSTRAINT agent_analysis_results_input_not_blank
        CHECK (BTRIM(input_text) <> ''),
    CONSTRAINT agent_analysis_results_payload_by_type
        CHECK (
            (
                result_type = 'graph_document'
                AND graph_document_payload IS NOT NULL
                AND graph_mutation_payload IS NULL
            )
            OR (
                result_type = 'graph_mutation'
                AND graph_document_payload IS NULL
                AND graph_mutation_payload IS NOT NULL
            )
        ),
    CONSTRAINT agent_analysis_results_output_not_blank
        CHECK (BTRIM(output_text) <> '')
);

CREATE INDEX agent_analysis_results_request_history_idx
    ON ai.agent_analysis_results (
        delivery_request_id,
        delivery_request_revision_number DESC,
        created_at DESC,
        id DESC
    );

CREATE INDEX agent_analysis_results_organization_page_idx
    ON ai.agent_analysis_results (organization_id, created_at DESC, id DESC);

CREATE INDEX agent_analysis_results_prompt_history_idx
    ON ai.agent_analysis_results (prompt_id, created_at DESC, id DESC);

COMMENT ON COLUMN ai.agent_analysis_results.organization_id IS
    'Logical reference to the Hub Organization; intentionally has no cross-schema foreign key.';

COMMENT ON COLUMN ai.agent_analysis_results.delivery_request_id IS
    'Logical reference to the Hub Delivery Request; intentionally has no cross-schema foreign key.';

COMMENT ON COLUMN ai.agent_analysis_results.graph_document_payload IS
    'Candidate graph-document/v1 payload. Exactly one graph result payload must be present.';

COMMENT ON COLUMN ai.agent_analysis_results.graph_mutation_payload IS
    'Candidate graph-mutation/v1 payload. Exactly one graph result payload must be present.';

COMMENT ON COLUMN ai.agent_analysis_results.output_text IS
    'Agent-authored message presented to the Hub User alongside the graph result.';

COMMIT;
