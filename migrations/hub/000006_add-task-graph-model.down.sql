BEGIN;

DELETE FROM hub.audit_events
WHERE resource_type IN (
    'task_group',
    'delivery_request',
    'delivery_request_revision',
    'task_node',
    'task_node_comment',
    'dependency_edge',
    'graph_mutation'
);

ALTER TABLE hub.audit_events
    DROP CONSTRAINT audit_events_resource_type_check,
    ADD CONSTRAINT audit_events_resource_type_check
        CHECK (resource_type IN ('organization', 'developer_profile'));

DROP TRIGGER IF EXISTS organizations_validate_default_task_group ON hub.organizations;
DROP FUNCTION IF EXISTS hub.validate_organization_default_task_group_from_organization();

DROP TRIGGER IF EXISTS task_groups_validate_default ON hub.task_groups;
DROP FUNCTION IF EXISTS hub.validate_organization_default_task_group();
DROP FUNCTION IF EXISTS hub.assert_organization_default_task_group(UUID);

DROP TRIGGER IF EXISTS organizations_create_default_task_group ON hub.organizations;
DROP FUNCTION IF EXISTS hub.create_default_task_group();

DROP TABLE IF EXISTS hub.graph_mutations;
DROP TABLE IF EXISTS hub.task_node_comments;
DROP TABLE IF EXISTS hub.dependency_edges;
DROP TABLE IF EXISTS hub.task_nodes;
DROP TABLE IF EXISTS hub.delivery_request_revisions;
DROP TABLE IF EXISTS hub.delivery_requests;
DROP TABLE IF EXISTS hub.task_groups;

COMMIT;
