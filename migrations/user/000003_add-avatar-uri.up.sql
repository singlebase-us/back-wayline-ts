BEGIN;

ALTER TABLE "user".hub_user
    ADD COLUMN avatar_uri VARCHAR(1024);

ALTER TABLE "user".admin_user
    ADD COLUMN avatar_uri VARCHAR(1024);

COMMIT;
