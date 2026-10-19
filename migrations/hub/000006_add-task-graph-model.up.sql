BEGIN;

CREATE TABLE hub.task_groups (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    name VARCHAR(128),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_groups_organization_fk
        FOREIGN KEY (organization_id)
        REFERENCES hub.organizations (id)
        ON DELETE RESTRICT,
    CONSTRAINT task_groups_name_not_blank
        CHECK (name IS NULL OR BTRIM(name) <> ''),
    CONSTRAINT task_groups_organization_id_id_unique UNIQUE (organization_id, id)
);

CREATE UNIQUE INDEX task_groups_active_name_unique
    ON hub.task_groups (organization_id, LOWER(name))
    WHERE is_deleted = FALSE;

CREATE UNIQUE INDEX task_groups_active_default_unique
    ON hub.task_groups (organization_id)
    WHERE is_default = TRUE AND is_deleted = FALSE;

CREATE INDEX task_groups_organization_page_idx
    ON hub.task_groups (organization_id, created_at ASC, id ASC)
    WHERE is_deleted = FALSE;

CREATE TABLE hub.delivery_requests (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    task_group_id UUID NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status VARCHAR(32) NOT NULL DEFAULT 'pending_analysis',
    current_revision_number INTEGER NOT NULL DEFAULT 1,
    graph_revision INTEGER NOT NULL DEFAULT 0,
    user_id UUID NOT NULL,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT delivery_requests_organization_fk
        FOREIGN KEY (organization_id)
        REFERENCES hub.organizations (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_requests_task_group_fk
        FOREIGN KEY (organization_id, task_group_id)
        REFERENCES hub.task_groups (organization_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_requests_title_not_blank CHECK (BTRIM(title) <> ''),
    CONSTRAINT delivery_requests_description_length
        CHECK (CHAR_LENGTH(description) <= 20000),
    CONSTRAINT delivery_requests_current_revision_number_check
        CHECK (current_revision_number > 0),
    CONSTRAINT delivery_requests_graph_revision_check
        CHECK (graph_revision >= 0),
    CONSTRAINT delivery_requests_status_check CHECK (
        status IN (
            'pending_analysis',
            'agent_analyzing',
            'analysis_failed',
            'needs_revision',
            'confirming',
            'developing',
            'completed'
        )
    )
);

CREATE INDEX delivery_requests_organization_page_idx
    ON hub.delivery_requests (organization_id, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE INDEX delivery_requests_group_page_idx
    ON hub.delivery_requests (task_group_id, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE INDEX delivery_requests_organization_status_page_idx
    ON hub.delivery_requests (organization_id, status, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE TABLE hub.delivery_request_revisions (
    id UUID PRIMARY KEY,
    delivery_request_id UUID NOT NULL,
    revision_number INTEGER NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    change_summary VARCHAR(1000),
    user_id UUID NOT NULL,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT delivery_request_revisions_request_fk
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_request_revisions_number_check
        CHECK (revision_number > 0),
    CONSTRAINT delivery_request_revisions_title_not_blank
        CHECK (BTRIM(title) <> ''),
    CONSTRAINT delivery_request_revisions_description_length
        CHECK (CHAR_LENGTH(description) <= 20000),
    CONSTRAINT delivery_request_revisions_change_summary_not_blank
        CHECK (change_summary IS NULL OR BTRIM(change_summary) <> '')
);

CREATE UNIQUE INDEX delivery_request_revisions_number_unique
    ON hub.delivery_request_revisions (delivery_request_id, revision_number);

CREATE INDEX delivery_request_revisions_history_idx
    ON hub.delivery_request_revisions (
        delivery_request_id,
        revision_number DESC,
        id DESC
    )
    WHERE is_deleted = FALSE;

CREATE TABLE hub.task_nodes (
    id UUID PRIMARY KEY,
    delivery_request_id UUID NOT NULL,
    node_ref VARCHAR(64) NOT NULL,
    node_type VARCHAR(32) NOT NULL,
    title VARCHAR(255) NOT NULL,
    status VARCHAR(32),
    priority VARCHAR(32),
    assignee_developer_profile_id UUID,
    planned_start_at TIMESTAMPTZ,
    estimated_minutes INTEGER,
    estimate_source VARCHAR(32),
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_nodes_delivery_request_fk
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT,
    CONSTRAINT task_nodes_assignee_fk
        FOREIGN KEY (assignee_developer_profile_id)
        REFERENCES hub.developer_profiles (id)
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

CREATE INDEX task_nodes_assignee_status_idx
    ON hub.task_nodes (assignee_developer_profile_id, status, created_at DESC, id DESC)
    WHERE node_type = 'task'
        AND assignee_developer_profile_id IS NOT NULL
        AND is_deleted = FALSE;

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

COMMENT ON COLUMN hub.dependency_edges.predecessor_task_node_id IS
    'The prerequisite node. Active edges point from predecessor to successor.';

COMMENT ON COLUMN hub.dependency_edges.successor_task_node_id IS
    'The dependent node. The unique summary node is the terminal sink.';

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
    CONSTRAINT task_node_comments_content_not_blank
        CHECK (BTRIM(content) <> '')
);

CREATE INDEX task_node_comments_task_node_page_idx
    ON hub.task_node_comments (task_node_id, created_at ASC, id ASC)
    WHERE is_deleted = FALSE;

CREATE TABLE hub.graph_mutations (
    id UUID PRIMARY KEY,
    delivery_request_id UUID NOT NULL,
    base_revision INTEGER NOT NULL,
    resulting_revision INTEGER NOT NULL,
    summary VARCHAR(1000) NOT NULL,
    request_payload JSONB NOT NULL,
    result_payload JSONB NOT NULL,
    actor_type VARCHAR(32) NOT NULL,
    actor_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT graph_mutations_delivery_request_fk
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT,
    CONSTRAINT graph_mutations_revision_check
        CHECK (base_revision >= 0 AND resulting_revision = base_revision + 1),
    CONSTRAINT graph_mutations_summary_not_blank CHECK (BTRIM(summary) <> ''),
    CONSTRAINT graph_mutations_actor_type_check CHECK (actor_type = 'admin')
);

CREATE INDEX graph_mutations_request_revision_idx
    ON hub.graph_mutations (delivery_request_id, resulting_revision DESC, id DESC);

INSERT INTO hub.task_groups (
    id,
    organization_id,
    name,
    is_default,
    is_deleted,
    created_at,
    updated_at
)
SELECT
    gen_random_uuid(),
    id,
    NULL,
    TRUE,
    FALSE,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM hub.organizations
WHERE is_deleted = FALSE;

CREATE FUNCTION hub.create_default_task_group()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.is_deleted = FALSE THEN
        INSERT INTO hub.task_groups (
            id,
            organization_id,
            name,
            is_default,
            is_deleted,
            created_at,
            updated_at
        )
        VALUES (
            gen_random_uuid(),
            NEW.id,
            NULL,
            TRUE,
            FALSE,
            NEW.created_at,
            NEW.created_at
        );
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER organizations_create_default_task_group
AFTER INSERT ON hub.organizations
FOR EACH ROW
EXECUTE FUNCTION hub.create_default_task_group();

CREATE FUNCTION hub.assert_organization_default_task_group(target_organization_id UUID)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    default_group_count INTEGER;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM hub.organizations
        WHERE id = target_organization_id
            AND is_deleted = FALSE
    ) THEN
        RETURN;
    END IF;

    SELECT COUNT(*)
    INTO default_group_count
    FROM hub.task_groups
    WHERE organization_id = target_organization_id
        AND is_default = TRUE
        AND is_deleted = FALSE;

    IF default_group_count <> 1 THEN
        RAISE EXCEPTION
            'active organization % must have exactly one active default task group',
            target_organization_id
            USING ERRCODE = '23514';
    END IF;
END;
$$;

CREATE FUNCTION hub.validate_organization_default_task_group()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM hub.assert_organization_default_task_group(OLD.organization_id);
    END IF;

    IF TG_OP <> 'DELETE' THEN
        PERFORM hub.assert_organization_default_task_group(NEW.organization_id);
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER task_groups_validate_default
AFTER INSERT OR UPDATE OR DELETE ON hub.task_groups
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION hub.validate_organization_default_task_group();

CREATE FUNCTION hub.validate_organization_default_task_group_from_organization()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM hub.assert_organization_default_task_group(OLD.id);
    END IF;

    IF TG_OP <> 'DELETE' THEN
        PERFORM hub.assert_organization_default_task_group(NEW.id);
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER organizations_validate_default_task_group
AFTER INSERT OR UPDATE OR DELETE ON hub.organizations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION hub.validate_organization_default_task_group_from_organization();

ALTER TABLE hub.audit_events
    DROP CONSTRAINT audit_events_resource_type_check,
    ADD CONSTRAINT audit_events_resource_type_check CHECK (
        resource_type IN (
            'organization',
            'developer_profile',
            'task_group',
            'delivery_request',
            'delivery_request_revision',
            'task_node',
            'task_node_comment',
            'dependency_edge',
            'graph_mutation'
        )
    );

COMMIT;
