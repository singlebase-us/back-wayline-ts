CREATE SCHEMA IF NOT EXISTS hub;

CREATE TABLE hub.organizations (
    id UUID PRIMARY KEY,
    owner_hub_user_id UUID NOT NULL,
    name VARCHAR(255) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'active',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT organizations_name_not_blank CHECK (BTRIM(name) <> ''),
    CONSTRAINT organizations_status_check CHECK (status IN ('active', 'suspended', 'archived'))
);

CREATE INDEX organizations_owner_idx ON hub.organizations (owner_hub_user_id);
CREATE INDEX organizations_owner_status_idx
    ON hub.organizations (owner_hub_user_id, status);
