CREATE SCHEMA IF NOT EXISTS "user";

CREATE TABLE "user".hub_user (
    id UUID PRIMARY KEY,
    username VARCHAR(64) NOT NULL,
    email VARCHAR(320) NOT NULL,
    password_hash TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'active',
    last_login_at TIMESTAMPTZ,
    last_login_ip INET,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT hub_user_username_not_blank CHECK (BTRIM(username) <> ''),
    CONSTRAINT hub_user_status_check CHECK (status IN ('active', 'disabled'))
);

CREATE UNIQUE INDEX hub_user_email_lower_unique ON "user".hub_user (LOWER(email));

CREATE TABLE "user".hub_user_identity (
    id UUID PRIMARY KEY,
    hub_user_id UUID NOT NULL,
    provider VARCHAR(64) NOT NULL,
    provider_subject VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT hub_user_identity_user_fk
        FOREIGN KEY (hub_user_id) REFERENCES "user".hub_user (id) ON DELETE CASCADE,
    CONSTRAINT hub_user_identity_provider_subject_unique
        UNIQUE (provider, provider_subject),
    CONSTRAINT hub_user_identity_user_provider_unique
        UNIQUE (hub_user_id, provider)
);

CREATE TABLE "user".admin_user (
    id UUID PRIMARY KEY,
    username VARCHAR(64) NOT NULL,
    email VARCHAR(320) NOT NULL,
    password_hash TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'active',
    last_login_at TIMESTAMPTZ,
    last_login_ip INET,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT admin_user_username_not_blank CHECK (BTRIM(username) <> ''),
    CONSTRAINT admin_user_status_check CHECK (status IN ('active', 'disabled'))
);

CREATE UNIQUE INDEX admin_user_email_lower_unique ON "user".admin_user (LOWER(email));
