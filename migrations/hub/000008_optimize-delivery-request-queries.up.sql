CREATE INDEX delivery_requests_global_page_idx
    ON hub.delivery_requests (created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE INDEX delivery_requests_user_page_idx
    ON hub.delivery_requests (user_id, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

CREATE INDEX delivery_requests_status_page_idx
    ON hub.delivery_requests (status, created_at DESC, id DESC)
    WHERE is_deleted = FALSE;
