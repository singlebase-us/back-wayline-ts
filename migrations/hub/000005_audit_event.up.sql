BEGIN;

CREATE TABLE hub.audit_events (
    id UUID PRIMARY KEY,
    actor_type VARCHAR(32) NOT NULL,
    actor_id UUID NOT NULL,
    action VARCHAR(128) NOT NULL,
    resource_type VARCHAR(64) NOT NULL,
    resource_id UUID NOT NULL,
    organization_id UUID,
    request_id VARCHAR(128) NOT NULL,
    changes JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT audit_events_actor_type_check
        CHECK (actor_type IN ('user', 'admin', 'agent', 'system')),
    CONSTRAINT audit_events_resource_type_check CHECK (
        resource_type IN (
            'organization',
            'developer_profile',
            'task_group',
            'delivery_request',
            'task_node',
            'task_node_comment',
            'dependency_edge',
            'delivery_request_version',
            'delivery_request_change'
        )
    )
);

CREATE INDEX audit_events_resource_idx
    ON hub.audit_events (resource_type, resource_id, created_at DESC);

CREATE INDEX audit_events_organization_idx
    ON hub.audit_events (organization_id, created_at DESC)
    WHERE organization_id IS NOT NULL;

CREATE INDEX audit_events_actor_idx
    ON hub.audit_events (actor_type, actor_id, created_at DESC);

COMMIT;
