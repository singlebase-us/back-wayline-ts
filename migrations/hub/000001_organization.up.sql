BEGIN;

CREATE SCHEMA IF NOT EXISTS hub;

CREATE TABLE hub.organizations (
    id UUID PRIMARY KEY,
    owner_hub_user_id UUID NOT NULL,
    name VARCHAR(255) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'active',
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT organizations_name_not_blank CHECK (BTRIM(name) <> ''),
    CONSTRAINT organizations_status_check
        CHECK (status IN ('active', 'suspended', 'archived'))
);

CREATE INDEX organizations_owner_idx
    ON hub.organizations (owner_hub_user_id)
    WHERE is_deleted = FALSE;

CREATE INDEX organizations_owner_status_idx
    ON hub.organizations (owner_hub_user_id, status)
    WHERE is_deleted = FALSE;

CREATE TABLE hub.organization_memberships (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    hub_user_id UUID NOT NULL,
    role VARCHAR(32) NOT NULL,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT organization_memberships_organization_fk
        FOREIGN KEY (organization_id)
        REFERENCES hub.organizations (id)
        ON DELETE RESTRICT,
    CONSTRAINT organization_memberships_role_check
        CHECK (role IN ('owner', 'collaborator'))
);

CREATE UNIQUE INDEX organization_memberships_active_user_unique
    ON hub.organization_memberships (organization_id, hub_user_id)
    WHERE is_deleted = FALSE;

CREATE UNIQUE INDEX organization_memberships_active_owner_unique
    ON hub.organization_memberships (organization_id)
    WHERE role = 'owner' AND is_deleted = FALSE;

CREATE INDEX organization_memberships_user_page_idx
    ON hub.organization_memberships (hub_user_id, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

COMMIT;
