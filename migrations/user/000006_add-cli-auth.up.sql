CREATE TABLE "user".cli_device_authorization (
    id UUID PRIMARY KEY,
    device_code_hash VARCHAR(64) NOT NULL UNIQUE,
    user_code_hash VARCHAR(64) NOT NULL UNIQUE,
    client_id VARCHAR(64) NOT NULL,
    device_name VARCHAR(128) NOT NULL,
    status VARCHAR(32) NOT NULL,
    hub_user_id UUID,
    poll_interval_seconds INTEGER NOT NULL,
    last_polled_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    approved_at TIMESTAMPTZ,
    denied_at TIMESTAMPTZ,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT cli_device_authorization_status_check
        CHECK (status IN ('pending', 'approved', 'denied', 'consumed', 'expired')),
    CONSTRAINT cli_device_authorization_poll_interval_check CHECK (poll_interval_seconds > 0),
    CONSTRAINT cli_device_authorization_user_fk
        FOREIGN KEY (hub_user_id) REFERENCES "user".hub_user (id) ON DELETE RESTRICT
);

CREATE INDEX cli_device_authorization_expiry_idx
    ON "user".cli_device_authorization (expires_at);

CREATE TABLE "user".cli_session (
    id UUID PRIMARY KEY,
    hub_user_id UUID NOT NULL,
    client_id VARCHAR(64) NOT NULL,
    display_name VARCHAR(128) NOT NULL,
    refresh_token_hash VARCHAR(64) NOT NULL,
    refresh_generation INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(32) NOT NULL,
    absolute_expires_at TIMESTAMPTZ NOT NULL,
    idle_expires_at TIMESTAMPTZ NOT NULL,
    last_used_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    revoke_reason VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT cli_session_user_fk
        FOREIGN KEY (hub_user_id) REFERENCES "user".hub_user (id) ON DELETE RESTRICT,
    CONSTRAINT cli_session_status_check CHECK (status IN ('active', 'revoked', 'expired')),
    CONSTRAINT cli_session_refresh_generation_check CHECK (refresh_generation >= 0),
    CONSTRAINT cli_session_expiry_order_check CHECK (idle_expires_at <= absolute_expires_at)
);

CREATE INDEX cli_session_user_status_idx
    ON "user".cli_session (hub_user_id, status);
CREATE INDEX cli_session_expiry_idx
    ON "user".cli_session (absolute_expires_at, idle_expires_at);
