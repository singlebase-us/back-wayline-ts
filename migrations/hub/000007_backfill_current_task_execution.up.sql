BEGIN;

-- 000006 preserves every node that existed in the old published projection. A request may also
-- already have a newer saved Current Version whose nodes have never been projected. Register those
-- identities so their execution state is available immediately after the upgrade.
INSERT INTO hub.task_node_identities (
    id,
    delivery_request_id,
    node_ref,
    node_type,
    comment_count,
    created_at,
    updated_at
)
SELECT
    gen_random_uuid(),
    request.id,
    node.value ->> 'ref',
    node.value ->> 'type',
    0,
    version.created_at,
    version.created_at
FROM hub.delivery_requests AS request
JOIN hub.delivery_request_versions AS version
    ON version.id = request.current_version_id
CROSS JOIN LATERAL jsonb_array_elements(version.version_payload -> 'graph' -> 'nodes') AS node(value)
ON CONFLICT (delivery_request_id, node_ref) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM hub.delivery_requests AS request
        JOIN hub.delivery_request_versions AS version
            ON version.id = request.current_version_id
        CROSS JOIN LATERAL jsonb_array_elements(
            version.version_payload -> 'graph' -> 'nodes'
        ) AS node(value)
        JOIN hub.task_node_identities AS identity
            ON identity.delivery_request_id = request.id
            AND identity.node_ref = node.value ->> 'ref'
        WHERE identity.node_type <> node.value ->> 'type'
    ) THEN
        RAISE EXCEPTION 'current task graph reuses a node ref with a different type';
    END IF;
END;
$$;

INSERT INTO hub.task_node_execution_states (
    task_node_id,
    status,
    priority,
    assignee_developer_profile_ids,
    lock_version,
    created_at,
    updated_at
)
SELECT
    identity.id,
    'not_started',
    'medium',
    ARRAY[]::UUID[],
    0,
    version.created_at,
    version.created_at
FROM hub.delivery_requests AS request
JOIN hub.delivery_request_versions AS version
    ON version.id = request.current_version_id
CROSS JOIN LATERAL jsonb_array_elements(version.version_payload -> 'graph' -> 'nodes') AS node(value)
JOIN hub.task_node_identities AS identity
    ON identity.delivery_request_id = request.id
    AND identity.node_ref = node.value ->> 'ref'
WHERE node.value ->> 'type' = 'task'
ON CONFLICT (task_node_id) DO NOTHING;

COMMIT;
