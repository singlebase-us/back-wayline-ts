BEGIN;

CREATE TABLE hub.organization_invitations (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'collaborator',
    email VARCHAR(320),
    token_hash CHAR(64) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending',
    invited_by UUID NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    delivery_status VARCHAR(32) NOT NULL DEFAULT 'queued',
    delivery_attempts INT NOT NULL DEFAULT 0,
    sent_at TIMESTAMPTZ,
    first_opened_at TIMESTAMPTZ,
    accepted_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT organization_invitations_organization_fk
        FOREIGN KEY (organization_id)
        REFERENCES hub.organizations (id)
        ON DELETE RESTRICT,
    CONSTRAINT organization_invitations_role_check
        CHECK (role IN ('collaborator')),
    CONSTRAINT organization_invitations_status_check
        CHECK (status IN ('pending', 'accepted', 'expired', 'revoked')),
    CONSTRAINT organization_invitations_delivery_status_check
        CHECK (delivery_status IN ('queued', 'sent', 'failed')),
    CONSTRAINT organization_invitations_token_hash_hex CHECK (
        token_hash ~ '^[0-9a-f]{64}$'
    ),
    CONSTRAINT organization_invitations_email_not_blank CHECK (
        email IS NULL OR BTRIM(email) <> ''
    ),
    CONSTRAINT organization_invitations_pending_requires_email CHECK (
        status <> 'pending' OR BTRIM(COALESCE(email, '')) <> ''
    ),
    CONSTRAINT organization_invitations_accepted_requires_actor CHECK (
        status <> 'accepted' OR accepted_by IS NOT NULL
    )
);

ALTER TABLE hub.audit_events
    DROP CONSTRAINT audit_events_resource_type_check;

ALTER TABLE hub.audit_events
    ADD CONSTRAINT audit_events_resource_type_check CHECK (
        resource_type IN (
            'organization',
            'organization_invitation',
            'developer_profile',
            'task_group',
            'delivery_request',
            'task_node',
            'task_node_comment',
            'dependency_edge',
            'delivery_request_version',
            'delivery_request_change'
        )
    );

CREATE UNIQUE INDEX organization_invitations_token_hash_unique
    ON hub.organization_invitations (token_hash);

CREATE UNIQUE INDEX organization_invitations_pending_email_unique
    ON hub.organization_invitations (organization_id, LOWER(email))
    WHERE status = 'pending';

CREATE INDEX organization_invitations_organization_page_idx
    ON hub.organization_invitations (organization_id, created_at DESC, id DESC);

CREATE INDEX organization_invitations_inviter_quota_idx
    ON hub.organization_invitations (organization_id, invited_by, created_at DESC);

COMMENT ON COLUMN hub.organization_invitations.email IS
    '投递地址，不用于授权；接受后置空以停止保留用户上下文之外的邮箱副本。';

COMMENT ON COLUMN hub.organization_invitations.token_hash IS
    '邀请 token 的 SHA-256 十六进制摘要；明文只存在于邮件与受邀者浏览器中。';

COMMIT;
