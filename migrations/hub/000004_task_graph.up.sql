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
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT,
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
    CONSTRAINT task_nodes_description_length
        CHECK (CHAR_LENGTH(description) <= 20000),
    CONSTRAINT task_nodes_description_by_type
        CHECK (
            (node_type = 'task' AND BTRIM(description) <> '')
            OR (node_type = 'summary' AND description = '')
        ),
    CONSTRAINT task_nodes_delivery_request_id_id_unique
        UNIQUE (delivery_request_id, id)
);

CREATE UNIQUE INDEX task_nodes_ref_unique
    ON hub.task_nodes (delivery_request_id, node_ref);

CREATE UNIQUE INDEX task_nodes_active_summary_unique
    ON hub.task_nodes (delivery_request_id)
    WHERE node_type = 'summary' AND is_deleted = FALSE;

CREATE INDEX task_nodes_delivery_request_page_idx
    ON hub.task_nodes (delivery_request_id, created_at ASC, id ASC)
    WHERE is_deleted = FALSE;

CREATE TABLE hub.task_node_developer_assignments (
    task_node_id UUID NOT NULL,
    developer_profile_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_node_developer_assignments_pk
        PRIMARY KEY (task_node_id, developer_profile_id),
    CONSTRAINT task_node_developer_assignments_task_node_fk
        FOREIGN KEY (task_node_id)
        REFERENCES hub.task_nodes (id)
        ON DELETE CASCADE,
    CONSTRAINT task_node_developer_assignments_developer_profile_fk
        FOREIGN KEY (developer_profile_id)
        REFERENCES hub.developer_profiles (id)
        ON DELETE RESTRICT
);

CREATE INDEX task_node_developer_assignments_developer_idx
    ON hub.task_node_developer_assignments (developer_profile_id, task_node_id);

CREATE TABLE hub.dependency_edges (
    id UUID PRIMARY KEY,
    delivery_request_id UUID NOT NULL,
    edge_ref VARCHAR(64) NOT NULL,
    predecessor_task_node_id UUID NOT NULL,
    successor_task_node_id UUID NOT NULL,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT dependency_edges_delivery_request_fk
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT,
    CONSTRAINT dependency_edges_predecessor_fk
        FOREIGN KEY (delivery_request_id, predecessor_task_node_id)
        REFERENCES hub.task_nodes (delivery_request_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT dependency_edges_successor_fk
        FOREIGN KEY (delivery_request_id, successor_task_node_id)
        REFERENCES hub.task_nodes (delivery_request_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT dependency_edges_distinct_nodes_check
        CHECK (predecessor_task_node_id <> successor_task_node_id),
    CONSTRAINT dependency_edges_ref_check CHECK (edge_ref ~ '^e_[A-Z0-9]{6,61}$')
);

CREATE UNIQUE INDEX dependency_edges_ref_unique
    ON hub.dependency_edges (delivery_request_id, edge_ref);

CREATE UNIQUE INDEX dependency_edges_active_nodes_unique
    ON hub.dependency_edges (
        delivery_request_id,
        predecessor_task_node_id,
        successor_task_node_id
    )
    WHERE is_deleted = FALSE;

CREATE INDEX dependency_edges_active_predecessor_idx
    ON hub.dependency_edges (delivery_request_id, predecessor_task_node_id)
    WHERE is_deleted = FALSE;

CREATE INDEX dependency_edges_active_successor_idx
    ON hub.dependency_edges (delivery_request_id, successor_task_node_id)
    WHERE is_deleted = FALSE;

CREATE TABLE hub.task_node_comments (
    id UUID PRIMARY KEY,
    task_node_id UUID NOT NULL,
    user_id UUID NOT NULL,
    content TEXT NOT NULL,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_node_comments_task_node_fk
        FOREIGN KEY (task_node_id)
        REFERENCES hub.task_nodes (id)
        ON DELETE RESTRICT,
    CONSTRAINT task_node_comments_content_not_blank CHECK (BTRIM(content) <> '')
);

CREATE INDEX task_node_comments_task_node_page_idx
    ON hub.task_node_comments (task_node_id, created_at ASC, id ASC)
    WHERE is_deleted = FALSE;

COMMENT ON COLUMN hub.task_nodes.comment_count IS
    'Number of non-deleted comments for the Task Node.';

COMMENT ON COLUMN hub.dependency_edges.predecessor_task_node_id IS
    'The prerequisite node. Active edges point from predecessor to successor.';

COMMENT ON COLUMN hub.dependency_edges.successor_task_node_id IS
    'The dependent node. The unique summary node is the terminal sink.';

COMMIT;
