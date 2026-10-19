BEGIN;

DROP INDEX hub.organizations_owner_idx;
CREATE INDEX organizations_owner_idx ON hub.organizations (owner_hub_user_id);

DROP INDEX hub.organizations_owner_status_idx;
CREATE INDEX organizations_owner_status_idx
    ON hub.organizations (owner_hub_user_id, status);

ALTER TABLE hub.organizations
    DROP COLUMN is_deleted;

COMMIT;
