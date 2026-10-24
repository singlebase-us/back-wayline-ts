BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM hub.audit_events WHERE resource_type = 'organization_invitation'
    ) THEN
        RAISE EXCEPTION
            'audit_events contains organization_invitation entries; remove them before rolling back migration 000009';
    END IF;
END
$$;

ALTER TABLE hub.audit_events
    DROP CONSTRAINT audit_events_resource_type_check;

ALTER TABLE hub.audit_events
    ADD CONSTRAINT audit_events_resource_type_check CHECK (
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
    );

DROP INDEX IF EXISTS hub.organization_invitations_inviter_quota_idx;

DROP INDEX IF EXISTS hub.organization_invitations_pending_email_unique;

DROP INDEX IF EXISTS hub.organization_invitations_token_hash_unique;

DROP TABLE IF EXISTS hub.organization_invitations;

COMMIT;
