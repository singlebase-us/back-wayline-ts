BEGIN;

ALTER TABLE "user".hub_user
    ADD COLUMN contact_info JSONB NOT NULL DEFAULT '{}'::JSONB,
    ADD CONSTRAINT hub_user_contact_info_object
        CHECK (JSONB_TYPEOF(contact_info) = 'object');

ALTER TABLE "user".admin_user
    ADD COLUMN contact_info JSONB NOT NULL DEFAULT '{}'::JSONB,
    ADD CONSTRAINT admin_user_contact_info_object
        CHECK (JSONB_TYPEOF(contact_info) = 'object');

COMMIT;
