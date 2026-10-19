BEGIN;

ALTER TABLE "user".hub_user_identity
    DROP CONSTRAINT hub_user_identity_user_fk;

DROP INDEX "user".hub_user_identity_provider_subject_unique;
DROP INDEX "user".hub_user_identity_user_provider_unique;

ALTER TABLE "user".hub_user_identity
    ADD CONSTRAINT hub_user_identity_provider_subject_unique
        UNIQUE (provider, provider_subject),
    ADD CONSTRAINT hub_user_identity_user_provider_unique
        UNIQUE (hub_user_id, provider),
    ADD CONSTRAINT hub_user_identity_user_fk
        FOREIGN KEY (hub_user_id) REFERENCES "user".hub_user (id) ON DELETE CASCADE;

DROP INDEX "user".hub_user_email_lower_unique;
CREATE UNIQUE INDEX hub_user_email_lower_unique ON "user".hub_user (LOWER(email));

DROP INDEX "user".admin_user_email_lower_unique;
CREATE UNIQUE INDEX admin_user_email_lower_unique ON "user".admin_user (LOWER(email));

ALTER TABLE "user".hub_user_identity
    DROP COLUMN is_deleted;

ALTER TABLE "user".admin_user
    DROP COLUMN is_deleted;

ALTER TABLE "user".hub_user
    DROP COLUMN is_deleted;

COMMIT;
