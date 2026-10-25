CREATE TABLE "user".password_reset_tokens (
    id UUID PRIMARY KEY,
    hub_user_id UUID NOT NULL,
    token_hash CHAR(64) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending',
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    delivery_status VARCHAR(32) NOT NULL DEFAULT 'queued',
    delivery_attempts INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT password_reset_tokens_user_fk
        FOREIGN KEY (hub_user_id) REFERENCES "user".hub_user (id) ON DELETE RESTRICT,
    CONSTRAINT password_reset_tokens_status_check
        CHECK (status IN ('pending', 'consumed', 'expired', 'revoked')),
    CONSTRAINT password_reset_tokens_delivery_status_check
        CHECK (delivery_status IN ('queued', 'sent', 'failed')),
    CONSTRAINT password_reset_tokens_token_hash_hex CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT password_reset_tokens_consumed_requires_at
        CHECK (status <> 'consumed' OR consumed_at IS NOT NULL)
);

CREATE UNIQUE INDEX password_reset_tokens_token_hash_unique
    ON "user".password_reset_tokens (token_hash);
CREATE INDEX password_reset_tokens_user_request_idx
    ON "user".password_reset_tokens (hub_user_id, created_at DESC);
CREATE INDEX password_reset_tokens_expiry_idx
    ON "user".password_reset_tokens (expires_at);

COMMENT ON COLUMN "user".password_reset_tokens.token_hash IS
    '重置 token 的 SHA-256 十六进制摘要；明文只存在于邮件与用户浏览器中。';
COMMENT ON COLUMN "user".password_reset_tokens.hub_user_id IS
    '限流窗口按用户 id 计数，不保留邮箱副本；OAuth-only 账号不产生行。';

CREATE INDEX refresh_token_revocation_actor_idx
    ON "user".refresh_token_revocation (actor_type, actor_id);
