BEGIN;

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

INSERT INTO hub.organization_memberships (
    id,
    organization_id,
    hub_user_id,
    role,
    is_deleted,
    created_at,
    updated_at
)
SELECT
    id,
    id,
    owner_hub_user_id,
    'owner',
    is_deleted,
    created_at,
    updated_at
FROM hub.organizations;

COMMIT;
