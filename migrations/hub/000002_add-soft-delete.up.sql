BEGIN;

ALTER TABLE hub.organizations
    ADD COLUMN is_deleted BOOLEAN NOT NULL DEFAULT FALSE;

DROP INDEX hub.organizations_owner_idx;
CREATE INDEX organizations_owner_idx
    ON hub.organizations (owner_hub_user_id)
    WHERE is_deleted = FALSE;

DROP INDEX hub.organizations_owner_status_idx;
CREATE INDEX organizations_owner_status_idx
    ON hub.organizations (owner_hub_user_id, status)
    WHERE is_deleted = FALSE;

COMMIT;
