BEGIN;

CREATE TABLE hub.task_graph_drafts (
    delivery_request_id UUID PRIMARY KEY,
    base_graph_revision INTEGER NOT NULL DEFAULT 0,
    mutation_payload JSONB NOT NULL,
    created_by_admin_id UUID NOT NULL,
    updated_by_admin_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_graph_drafts_request_fk
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT
);

COMMENT ON TABLE hub.task_graph_drafts IS
    'The single Admin-only draft mutation for a Task Graph.';

COMMENT ON COLUMN hub.task_graph_drafts.base_graph_revision IS
    'Formal Task Graph revision against which mutation_payload is previewed and eventually applied.';

COMMENT ON COLUMN hub.task_graph_drafts.mutation_payload IS
    'The current net Graph Mutation. Its JSON structure and business rules are validated by the application.';

COMMIT;
