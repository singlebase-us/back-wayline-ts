BEGIN;

ALTER TABLE hub.task_nodes
    ADD COLUMN assignee_developer_profile_id UUID,
    ADD CONSTRAINT task_nodes_assignee_fk
        FOREIGN KEY (assignee_developer_profile_id)
        REFERENCES hub.developer_profiles (id)
        ON DELETE RESTRICT;

UPDATE hub.task_nodes AS node
SET assignee_developer_profile_id = (
    SELECT assignment.developer_profile_id
    FROM hub.task_node_developer_assignments AS assignment
    WHERE assignment.task_node_id = node.id
    ORDER BY assignment.developer_profile_id
    LIMIT 1
);

CREATE INDEX task_nodes_assignee_status_idx
    ON hub.task_nodes (assignee_developer_profile_id, status, created_at DESC, id DESC)
    WHERE node_type = 'task'
        AND assignee_developer_profile_id IS NOT NULL
        AND is_deleted = FALSE;

DROP TABLE hub.task_node_developer_assignments;

COMMIT;
