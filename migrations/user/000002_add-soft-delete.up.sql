BEGIN;

ALTER TABLE "user".hub_user
    ADD COLUMN is_deleted BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE "user".admin_user
    ADD COLUMN is_deleted BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE "user".hub_user_identity
    ADD COLUMN is_deleted BOOLEAN NOT NULL DEFAULT FALSE;

DROP INDEX "user".hub_user_email_lower_unique;
CREATE UNIQUE INDEX hub_user_email_lower_unique
    ON "user".hub_user (LOWER(email))
    WHERE is_deleted = FALSE;

DROP INDEX "user".admin_user_email_lower_unique;
CREATE UNIQUE INDEX admin_user_email_lower_unique
    ON "user".admin_user (LOWER(email))
    WHERE is_deleted = FALSE;

ALTER TABLE "user".hub_user_identity
    DROP CONSTRAINT hub_user_identity_provider_subject_unique,
    DROP CONSTRAINT hub_user_identity_user_provider_unique,
    DROP CONSTRAINT hub_user_identity_user_fk;

CREATE UNIQUE INDEX hub_user_identity_provider_subject_unique
    ON "user".hub_user_identity (provider, provider_subject)
    WHERE is_deleted = FALSE;

CREATE UNIQUE INDEX hub_user_identity_user_provider_unique
    ON "user".hub_user_identity (hub_user_id, provider)
    WHERE is_deleted = FALSE;

ALTER TABLE "user".hub_user_identity
    ADD CONSTRAINT hub_user_identity_user_fk
        FOREIGN KEY (hub_user_id) REFERENCES "user".hub_user (id) ON DELETE RESTRICT;

COMMIT;
