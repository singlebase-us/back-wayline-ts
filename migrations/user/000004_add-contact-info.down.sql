BEGIN;

ALTER TABLE "user".admin_user
    DROP CONSTRAINT admin_user_contact_info_object,
    DROP COLUMN contact_info;

ALTER TABLE "user".hub_user
    DROP CONSTRAINT hub_user_contact_info_object,
    DROP COLUMN contact_info;

COMMIT;
