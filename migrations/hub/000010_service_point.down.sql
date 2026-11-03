BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM hub.audit_events WHERE resource_type = 'service_point_ledger_entry'
    ) THEN
        RAISE EXCEPTION
            'audit_events contains service_point_ledger_entry entries; remove them before rolling back migration 000010';
    END IF;
END
$$;

ALTER TABLE hub.audit_events
    DROP CONSTRAINT audit_events_resource_type_check;

ALTER TABLE hub.audit_events
    ADD CONSTRAINT audit_events_resource_type_check CHECK (
        resource_type IN (
            'organization',
            'organization_invitation',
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

DROP TABLE IF EXISTS hub.service_point_ledger_entries;

DROP TABLE IF EXISTS hub.service_point_accounts;

COMMIT;
