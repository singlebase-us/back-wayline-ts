BEGIN;

CREATE TABLE hub.task_nodes (
    id UUID PRIMARY KEY,
    delivery_request_id UUID NOT NULL,
    node_ref VARCHAR(64) NOT NULL,
    node_type VARCHAR(32) NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status VARCHAR(32),
    priority VARCHAR(32),
    planned_start_at TIMESTAMPTZ,
    estimated_minutes INTEGER,
    estimate_source VARCHAR(32),
    comment_count INTEGER NOT NULL DEFAULT 0,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_nodes_delivery_request_fk
        FOREIGN KEY (delivery_request_id) REFERENCES hub.delivery_requests (id) ON DELETE RESTRICT,
    CONSTRAINT task_nodes_title_not_blank CHECK (BTRIM(title) <> ''),
    CONSTRAINT task_nodes_ref_check CHECK (node_ref ~ '^n_[A-Z0-9]{6,61}$'),
    CONSTRAINT task_nodes_type_check CHECK (node_type IN ('task', 'summary')),
    CONSTRAINT task_nodes_status_check
        CHECK (status IS NULL OR status IN ('not_started', 'designing', 'implementing', 'completed')),
    CONSTRAINT task_nodes_priority_check
        CHECK (priority IS NULL OR priority IN ('low', 'medium', 'high', 'urgent')),
    CONSTRAINT task_nodes_estimated_minutes_check
        CHECK (estimated_minutes IS NULL OR estimated_minutes >= 0),
    CONSTRAINT task_nodes_estimate_source_check
        CHECK (estimate_source IS NULL OR estimate_source IN ('manual', 'ai')),
    CONSTRAINT task_nodes_estimate_source_pair_check
        CHECK ((estimated_minutes IS NULL) = (estimate_source IS NULL)),
    CONSTRAINT task_nodes_description_length CHECK (CHAR_LENGTH(description) <= 20000),
    CONSTRAINT task_nodes_delivery_request_id_id_unique UNIQUE (delivery_request_id, id)
);

CREATE UNIQUE INDEX task_nodes_ref_unique
    ON hub.task_nodes (delivery_request_id, node_ref);

WITH structure AS (
    SELECT
        identity.id,
        identity.delivery_request_id,
        identity.node_ref,
        identity.node_type,
        identity.comment_count,
        identity.created_at,
        identity.updated_at,
        node.value AS node,
        EXISTS (
            SELECT 1
            FROM jsonb_array_elements(published.version_payload -> 'graph' -> 'nodes') AS active(value)
            WHERE active.value ->> 'ref' = identity.node_ref
        ) AS is_published
    FROM hub.task_node_identities AS identity
    JOIN hub.delivery_requests AS request ON request.id = identity.delivery_request_id
    JOIN hub.delivery_request_versions AS published ON published.id = request.published_version_id
    LEFT JOIN LATERAL (
        SELECT candidate.value
        FROM hub.delivery_request_versions AS version
        CROSS JOIN LATERAL jsonb_array_elements(version.version_payload -> 'graph' -> 'nodes') AS candidate(value)
        WHERE version.delivery_request_id = identity.delivery_request_id
          AND candidate.value ->> 'ref' = identity.node_ref
        ORDER BY (version.id = request.published_version_id) DESC, version.created_at DESC, version.id DESC
        LIMIT 1
    ) AS node ON TRUE
)
INSERT INTO hub.task_nodes (
    id, delivery_request_id, node_ref, node_type, title, description,
    status, priority, planned_start_at, estimated_minutes, estimate_source,
    comment_count, is_deleted, created_at, updated_at
)
SELECT
    structure.id,
    structure.delivery_request_id,
    structure.node_ref,
    structure.node_type,
    COALESCE(structure.node -> 'attributes' ->> 'title', structure.node_ref),
    CASE WHEN structure.node_type = 'task'
        THEN COALESCE(structure.node -> 'attributes' ->> 'description', 'Unavailable')
        ELSE ''
    END,
    CASE WHEN structure.node_type = 'task' THEN execution.status END,
    CASE WHEN structure.node_type = 'task' THEN execution.priority END,
    execution.planned_start_at,
    CASE WHEN structure.node_type = 'task'
        THEN (structure.node -> 'attributes' ->> 'estimated_minutes')::INTEGER
    END,
    CASE WHEN structure.node_type = 'task'
        THEN structure.node -> 'attributes' ->> 'estimate_source'
    END,
    structure.comment_count,
    NOT structure.is_published,
    structure.created_at,
    structure.updated_at
FROM structure
LEFT JOIN hub.task_node_execution_states AS execution ON execution.task_node_id = structure.id;

CREATE TABLE hub.task_node_developer_assignments (
    task_node_id UUID NOT NULL REFERENCES hub.task_nodes (id) ON DELETE CASCADE,
    developer_profile_id UUID NOT NULL REFERENCES hub.developer_profiles (id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_node_developer_assignments_pk PRIMARY KEY (task_node_id, developer_profile_id)
);

INSERT INTO hub.task_node_developer_assignments (task_node_id, developer_profile_id)
SELECT execution.task_node_id, assignee.id
FROM hub.task_node_execution_states AS execution
CROSS JOIN LATERAL UNNEST(execution.assignee_developer_profile_ids) AS assignee(id)
JOIN hub.developer_profiles AS profile ON profile.id = assignee.id;

CREATE INDEX task_node_developer_assignments_developer_idx
    ON hub.task_node_developer_assignments (developer_profile_id, task_node_id);

CREATE TABLE hub.dependency_edges (
    id UUID PRIMARY KEY,
    delivery_request_id UUID NOT NULL REFERENCES hub.delivery_requests (id) ON DELETE RESTRICT,
    edge_ref VARCHAR(64) NOT NULL,
    predecessor_task_node_id UUID NOT NULL,
    successor_task_node_id UUID NOT NULL,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT dependency_edges_predecessor_fk
        FOREIGN KEY (delivery_request_id, predecessor_task_node_id)
        REFERENCES hub.task_nodes (delivery_request_id, id) ON DELETE RESTRICT,
    CONSTRAINT dependency_edges_successor_fk
        FOREIGN KEY (delivery_request_id, successor_task_node_id)
        REFERENCES hub.task_nodes (delivery_request_id, id) ON DELETE RESTRICT,
    CONSTRAINT dependency_edges_distinct_nodes_check
        CHECK (predecessor_task_node_id <> successor_task_node_id),
    CONSTRAINT dependency_edges_ref_check CHECK (edge_ref ~ '^e_[A-Z0-9]{6,61}$')
);

INSERT INTO hub.dependency_edges (
    id, delivery_request_id, edge_ref, predecessor_task_node_id, successor_task_node_id
)
SELECT
    gen_random_uuid(),
    request.id,
    edge.value ->> 'ref',
    source.id,
    target.id
FROM hub.delivery_requests AS request
JOIN hub.delivery_request_versions AS version ON version.id = request.published_version_id
CROSS JOIN LATERAL jsonb_array_elements(version.version_payload -> 'graph' -> 'edges') AS edge(value)
JOIN hub.task_nodes AS source
    ON source.delivery_request_id = request.id AND source.node_ref = edge.value ->> 'source'
JOIN hub.task_nodes AS target
    ON target.delivery_request_id = request.id AND target.node_ref = edge.value ->> 'target';

CREATE UNIQUE INDEX dependency_edges_ref_unique
    ON hub.dependency_edges (delivery_request_id, edge_ref);
CREATE UNIQUE INDEX dependency_edges_active_nodes_unique
    ON hub.dependency_edges (delivery_request_id, predecessor_task_node_id, successor_task_node_id)
    WHERE is_deleted = FALSE;

ALTER TABLE hub.task_node_comments
    DROP CONSTRAINT task_node_comments_task_node_fk;
ALTER TABLE hub.task_node_comments
    ADD CONSTRAINT task_node_comments_task_node_fk
        FOREIGN KEY (task_node_id) REFERENCES hub.task_nodes (id) ON DELETE RESTRICT;

DROP TABLE hub.task_node_execution_states;
DROP TABLE hub.task_node_identities;

COMMIT;
