BEGIN;

CREATE TABLE hub.task_groups (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    name VARCHAR(128),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_groups_organization_fk
        FOREIGN KEY (organization_id)
        REFERENCES hub.organizations (id)
        ON DELETE RESTRICT,
    CONSTRAINT task_groups_name_not_blank
        CHECK (name IS NULL OR BTRIM(name) <> ''),
    CONSTRAINT task_groups_organization_id_id_unique UNIQUE (organization_id, id)
);

CREATE UNIQUE INDEX task_groups_active_name_unique
    ON hub.task_groups (organization_id, LOWER(name))
    WHERE is_deleted = FALSE;

CREATE UNIQUE INDEX task_groups_active_default_unique
    ON hub.task_groups (organization_id)
    WHERE is_default = TRUE AND is_deleted = FALSE;

CREATE INDEX task_groups_organization_page_idx
    ON hub.task_groups (organization_id, created_at ASC, id ASC)
    WHERE is_deleted = FALSE;

CREATE TABLE hub.delivery_requests (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    task_group_id UUID NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status VARCHAR(32) NOT NULL DEFAULT 'planning',
    user_id UUID NOT NULL,
    current_version_id UUID NOT NULL,
    published_version_id UUID NOT NULL,
    lock_version INTEGER NOT NULL DEFAULT 0,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT delivery_requests_organization_fk
        FOREIGN KEY (organization_id)
        REFERENCES hub.organizations (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_requests_task_group_fk
        FOREIGN KEY (organization_id, task_group_id)
        REFERENCES hub.task_groups (organization_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_requests_title_not_blank CHECK (BTRIM(title) <> ''),
    CONSTRAINT delivery_requests_description_length
        CHECK (CHAR_LENGTH(description) <= 20000),
    CONSTRAINT delivery_requests_status_check
        CHECK (status IN ('planning', 'developing', 'completed'))
);

CREATE INDEX delivery_requests_global_page_idx
    ON hub.delivery_requests (created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE INDEX delivery_requests_user_page_idx
    ON hub.delivery_requests (user_id, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE INDEX delivery_requests_status_page_idx
    ON hub.delivery_requests (status, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE INDEX delivery_requests_organization_page_idx
    ON hub.delivery_requests (organization_id, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE INDEX delivery_requests_group_page_idx
    ON hub.delivery_requests (task_group_id, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE INDEX delivery_requests_organization_status_page_idx
    ON hub.delivery_requests (organization_id, status, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE TABLE hub.delivery_request_versions (
    id UUID PRIMARY KEY,
    delivery_request_id UUID NOT NULL,
    version_payload JSONB NOT NULL,
    content_hash BYTEA NOT NULL,
    name VARCHAR(255),
    description TEXT,
    is_autosaved BOOLEAN NOT NULL DEFAULT FALSE,
    source_agent_analysis_id UUID,
    created_by_type VARCHAR(16) NOT NULL,
    created_by_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT delivery_request_versions_request_fk
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_request_versions_actor_type_check
        CHECK (created_by_type IN ('user', 'admin', 'agent', 'system'))
);

CREATE INDEX delivery_request_versions_request_history_idx
    ON hub.delivery_request_versions (delivery_request_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX delivery_request_versions_analysis_unique
    ON hub.delivery_request_versions (source_agent_analysis_id)
    WHERE source_agent_analysis_id IS NOT NULL;

ALTER TABLE hub.delivery_requests
    ADD CONSTRAINT delivery_requests_current_version_fk
        FOREIGN KEY (current_version_id)
        REFERENCES hub.delivery_request_versions (id)
        ON DELETE RESTRICT
        DEFERRABLE INITIALLY DEFERRED,
    ADD CONSTRAINT delivery_requests_published_version_fk
        FOREIGN KEY (published_version_id)
        REFERENCES hub.delivery_request_versions (id)
        ON DELETE RESTRICT
        DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE hub.delivery_request_edit_leases (
    delivery_request_id UUID PRIMARY KEY,
    editor_type VARCHAR(16) NOT NULL,
    editor_id UUID NOT NULL,
    lease_token UUID NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    acquired_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT delivery_request_edit_leases_request_fk
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_request_edit_leases_editor_type_check
        CHECK (editor_type IN ('user', 'admin', 'agent'))
);

CREATE INDEX delivery_request_edit_leases_expiry_idx
    ON hub.delivery_request_edit_leases (expires_at ASC);

CREATE TABLE hub.delivery_request_changes (
    id UUID PRIMARY KEY,
    delivery_request_id UUID NOT NULL,
    baseline_version_id UUID NOT NULL,
    candidate_version_id UUID NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'waiting_review',
    user_confirmed_version_id UUID,
    user_confirmed_at TIMESTAMPTZ,
    admin_confirmed_version_id UUID,
    admin_confirmed_by UUID,
    admin_confirmed_at TIMESTAMPTZ,
    feedback TEXT,
    lock_version INTEGER NOT NULL DEFAULT 0,
    created_by_type VARCHAR(16) NOT NULL,
    created_by_id UUID NOT NULL,
    updated_by_type VARCHAR(16) NOT NULL,
    updated_by_id UUID NOT NULL,
    applied_at TIMESTAMPTZ,
    withdrawn_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT delivery_request_changes_request_fk
        FOREIGN KEY (delivery_request_id)
        REFERENCES hub.delivery_requests (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_request_changes_baseline_version_fk
        FOREIGN KEY (baseline_version_id)
        REFERENCES hub.delivery_request_versions (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_request_changes_candidate_version_fk
        FOREIGN KEY (candidate_version_id)
        REFERENCES hub.delivery_request_versions (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_request_changes_user_confirmation_fk
        FOREIGN KEY (user_confirmed_version_id)
        REFERENCES hub.delivery_request_versions (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_request_changes_admin_confirmation_fk
        FOREIGN KEY (admin_confirmed_version_id)
        REFERENCES hub.delivery_request_versions (id)
        ON DELETE RESTRICT,
    CONSTRAINT delivery_request_changes_status_check
        CHECK (status IN ('waiting_review', 'changes_requested', 'applied', 'withdrawn')),
    CONSTRAINT delivery_request_changes_actor_type_check
        CHECK (
            created_by_type IN ('user', 'admin', 'agent')
            AND updated_by_type IN ('user', 'admin', 'agent')
        )
);

CREATE UNIQUE INDEX delivery_request_changes_open_unique
    ON hub.delivery_request_changes (delivery_request_id)
    WHERE status IN ('waiting_review', 'changes_requested');

CREATE INDEX delivery_request_changes_request_history_idx
    ON hub.delivery_request_changes (delivery_request_id, created_at DESC, id DESC);

CREATE INDEX delivery_request_changes_review_queue_idx
    ON hub.delivery_request_changes (status, updated_at ASC, id ASC)
    WHERE status IN ('waiting_review', 'changes_requested');

CREATE FUNCTION hub.create_default_task_group()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.is_deleted = FALSE THEN
        INSERT INTO hub.task_groups (
            id,
            organization_id,
            name,
            is_default,
            is_deleted,
            created_at,
            updated_at
        )
        VALUES (
            gen_random_uuid(),
            NEW.id,
            NULL,
            TRUE,
            FALSE,
            NEW.created_at,
            NEW.created_at
        );
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER organizations_create_default_task_group
AFTER INSERT ON hub.organizations
FOR EACH ROW
EXECUTE FUNCTION hub.create_default_task_group();

CREATE FUNCTION hub.assert_organization_default_task_group(target_organization_id UUID)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    default_group_count INTEGER;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM hub.organizations
        WHERE id = target_organization_id
            AND is_deleted = FALSE
    ) THEN
        RETURN;
    END IF;

    SELECT COUNT(*)
    INTO default_group_count
    FROM hub.task_groups
    WHERE organization_id = target_organization_id
        AND is_default = TRUE
        AND is_deleted = FALSE;

    IF default_group_count <> 1 THEN
        RAISE EXCEPTION
            'active organization % must have exactly one active default task group',
            target_organization_id
            USING ERRCODE = '23514';
    END IF;
END;
$$;

CREATE FUNCTION hub.validate_organization_default_task_group()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM hub.assert_organization_default_task_group(OLD.organization_id);
    END IF;

    IF TG_OP <> 'DELETE' THEN
        PERFORM hub.assert_organization_default_task_group(NEW.organization_id);
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER task_groups_validate_default
AFTER INSERT OR UPDATE OR DELETE ON hub.task_groups
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION hub.validate_organization_default_task_group();

CREATE FUNCTION hub.validate_organization_default_task_group_from_organization()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM hub.assert_organization_default_task_group(OLD.id);
    END IF;

    IF TG_OP <> 'DELETE' THEN
        PERFORM hub.assert_organization_default_task_group(NEW.id);
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER organizations_validate_default_task_group
AFTER INSERT OR UPDATE OR DELETE ON hub.organizations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION hub.validate_organization_default_task_group_from_organization();

COMMENT ON TABLE hub.delivery_request_versions IS
    'Immutable snapshots of the user-contract fields of a Delivery Request and its Task Graph.';

COMMENT ON COLUMN hub.delivery_request_versions.version_payload IS
    'Canonical task-graph-version/v1 payload. Delivery Request display text and execution-only task fields are excluded.';

COMMENT ON COLUMN hub.delivery_request_versions.content_hash IS
    'SHA-256 of the canonical version payload.';

COMMENT ON COLUMN hub.delivery_request_versions.source_agent_analysis_id IS
    'Logical reference to the AI Agent Analysis that proposed this version.';

COMMENT ON TABLE hub.delivery_request_edit_leases IS
    'Short-lived exclusive edit leases; at most one actor may edit a Delivery Request workspace.';

COMMENT ON TABLE hub.delivery_request_changes IS
    'The review and dual-approval process for publishing one immutable Delivery Request Version.';

COMMENT ON COLUMN hub.delivery_request_changes.baseline_version_id IS
    'Published version shown as the comparison baseline when the review was opened.';

COMMENT ON COLUMN hub.delivery_request_changes.candidate_version_id IS
    'Immutable version currently pinned for User and Admin review.';

COMMENT ON COLUMN hub.delivery_requests.current_version_id IS
    'Latest saved workspace version; it may be newer than the published version.';

COMMENT ON COLUMN hub.delivery_requests.published_version_id IS
    'Version currently projected into the formal Delivery Request and Task Graph tables.';

COMMENT ON COLUMN hub.delivery_requests.lock_version IS
    'Technical optimistic-lock counter for aggregate commands; it is not a business revision.';

COMMIT;
