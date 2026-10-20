CREATE TABLE "user".refresh_token_revocation (
    token_id VARCHAR(255) PRIMARY KEY,
    actor_type VARCHAR(32) NOT NULL,
    actor_id UUID NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT refresh_token_revocation_actor_type_check CHECK (actor_type IN ('user', 'admin'))
);

CREATE INDEX refresh_token_revocation_expiry_idx
    ON "user".refresh_token_revocation (expires_at);
