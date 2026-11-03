BEGIN;

CREATE TABLE hub.service_point_accounts (
    organization_id UUID PRIMARY KEY,
    balance_points INTEGER NOT NULL DEFAULT 0,
    lock_version INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE hub.service_point_ledger_entries (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    kind VARCHAR(32) NOT NULL,
    points INTEGER NOT NULL,
    delivery_request_id UUID,
    task_node_id UUID,
    work_minutes INTEGER,
    rate_type VARCHAR(32),
    multiplier_bp INTEGER,
    note TEXT NOT NULL DEFAULT '',
    actor_admin_user_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX service_point_ledger_entries_organization_page_idx
    ON hub.service_point_ledger_entries (organization_id, created_at DESC, id DESC);

CREATE INDEX service_point_ledger_entries_request_page_idx
    ON hub.service_point_ledger_entries (delivery_request_id, created_at DESC, id DESC)
    WHERE delivery_request_id IS NOT NULL;

CREATE INDEX service_point_ledger_entries_task_node_page_idx
    ON hub.service_point_ledger_entries (task_node_id, created_at DESC, id DESC)
    INCLUDE (work_minutes)
    WHERE task_node_id IS NOT NULL;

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
            'delivery_request_change',
            'service_point_ledger_entry'
        )
    );

COMMENT ON TABLE hub.service_point_accounts IS
    '组织服务点数账户，1 点 = 1 分钟；balance_points 是流水之和的缓存，写入时按组织行锁串行化。';

COMMENT ON TABLE hub.service_point_ledger_entries IS
    '只追加的服务点数流水：grant / adjustment / task_deduction。取值与正负号由业务层校验。';

COMMENT ON COLUMN hub.service_point_ledger_entries.multiplier_bp IS
    '扣除时的倍率快照，10000 = ×1.0；倍率常量由服务端维护，Admin 只提交 rate_type。';

COMMIT;
