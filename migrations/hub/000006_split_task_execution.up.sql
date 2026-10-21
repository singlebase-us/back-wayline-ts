BEGIN;

CREATE TABLE hub.task_node_identities (
    id UUID PRIMARY KEY,
    delivery_request_id UUID NOT NULL,
    node_ref VARCHAR(64) NOT NULL,
    node_type VARCHAR(32) NOT NULL,
    comment_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_node_identities_delivery_request_fk
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT,
    CONSTRAINT task_node_identities_ref_check CHECK (node_ref ~ '^n_[A-Z0-9]{6,61}$'),
    CONSTRAINT task_node_identities_type_check CHECK (node_type IN ('task', 'summary')),
    CONSTRAINT task_node_identities_comment_count_check CHECK (comment_count >= 0),
    CONSTRAINT task_node_identities_request_id_id_unique
        UNIQUE (delivery_request_id, id),
    CONSTRAINT task_node_identities_request_ref_unique
        UNIQUE (delivery_request_id, node_ref)
);

CREATE INDEX task_node_identities_request_idx
    ON hub.task_node_identities (delivery_request_id, node_ref);

CREATE TABLE hub.task_node_execution_states (
    task_node_id UUID PRIMARY KEY,
    status VARCHAR(32) NOT NULL DEFAULT 'not_started',
    priority VARCHAR(32) NOT NULL DEFAULT 'medium',
    planned_start_at TIMESTAMPTZ,
    assignee_developer_profile_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    lock_version INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_node_execution_states_node_fk
        FOREIGN KEY (task_node_id)
        REFERENCES hub.task_node_identities (id)
        ON DELETE RESTRICT,
    CONSTRAINT task_node_execution_states_status_check
        CHECK (status IN ('not_started', 'designing', 'implementing', 'completed')),
    CONSTRAINT task_node_execution_states_priority_check
        CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    CONSTRAINT task_node_execution_states_assignee_limit
        CHECK (CARDINALITY(assignee_developer_profile_ids) <= 20),
    CONSTRAINT task_node_execution_states_lock_version_check
        CHECK (lock_version >= 0)
);

INSERT INTO hub.task_node_identities (
    id,
    delivery_request_id,
    node_ref,
    node_type,
    comment_count,
    created_at,
    updated_at
)
SELECT
    id,
    delivery_request_id,
    node_ref,
    node_type,
    comment_count,
    created_at,
    updated_at
FROM hub.task_nodes;

INSERT INTO hub.task_node_execution_states (
    task_node_id,
    status,
    priority,
    planned_start_at,
    assignee_developer_profile_ids,
    created_at,
    updated_at
)
SELECT
    node.id,
    COALESCE(node.status, 'not_started'),
    COALESCE(node.priority, 'medium'),
    node.planned_start_at,
    COALESCE(
        ARRAY_AGG(assignment.developer_profile_id ORDER BY assignment.developer_profile_id)
            FILTER (WHERE assignment.developer_profile_id IS NOT NULL),
        ARRAY[]::UUID[]
    ),
    node.created_at,
    node.updated_at
FROM hub.task_nodes AS node
LEFT JOIN hub.task_node_developer_assignments AS assignment
    ON assignment.task_node_id = node.id
WHERE node.node_type = 'task'
GROUP BY node.id;

ALTER TABLE hub.task_node_comments
    DROP CONSTRAINT task_node_comments_task_node_fk;

ALTER TABLE hub.task_node_comments
    ADD CONSTRAINT task_node_comments_task_node_fk
        FOREIGN KEY (task_node_id)
        REFERENCES hub.task_node_identities (id)
        ON DELETE RESTRICT;

DROP TABLE hub.dependency_edges;
DROP TABLE hub.task_node_developer_assignments;
DROP TABLE hub.task_nodes;

COMMENT ON TABLE hub.task_node_identities IS
    'Stable node identities shared by every task graph structure version.';

COMMENT ON TABLE hub.task_node_execution_states IS
    'Mutable task execution state shared by every structure version containing the node identity.';

COMMENT ON COLUMN hub.task_node_execution_states.assignee_developer_profile_ids IS
    'Display-only assignee IDs stored as a small replace-all UUID set.';

COMMIT;
