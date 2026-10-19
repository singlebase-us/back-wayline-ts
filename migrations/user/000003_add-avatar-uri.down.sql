BEGIN;

ALTER TABLE "user".hub_user
    DROP COLUMN avatar_uri;

ALTER TABLE "user".admin_user
    DROP COLUMN avatar_uri;

COMMIT;
