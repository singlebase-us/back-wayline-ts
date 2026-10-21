BEGIN;

DROP TRIGGER IF EXISTS organizations_create_default_task_group ON hub.organizations;
DROP FUNCTION IF EXISTS hub.create_default_task_group();

DROP TRIGGER IF EXISTS organizations_validate_default_task_group ON hub.organizations;
DROP FUNCTION IF EXISTS hub.validate_organization_default_task_group_from_organization();

DROP TRIGGER IF EXISTS task_groups_validate_default ON hub.task_groups;
DROP FUNCTION IF EXISTS hub.validate_organization_default_task_group();
DROP FUNCTION IF EXISTS hub.assert_organization_default_task_group(UUID);

DROP TABLE IF EXISTS hub.delivery_request_edit_leases;
DROP TABLE IF EXISTS hub.delivery_request_changes;

ALTER TABLE hub.delivery_requests
    DROP CONSTRAINT IF EXISTS delivery_requests_current_version_fk,
    DROP CONSTRAINT IF EXISTS delivery_requests_published_version_fk;

DROP TABLE IF EXISTS hub.delivery_request_versions;
DROP TABLE IF EXISTS hub.delivery_requests;
DROP TABLE IF EXISTS hub.task_groups;

COMMIT;
