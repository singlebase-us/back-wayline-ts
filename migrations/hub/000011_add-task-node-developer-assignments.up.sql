BEGIN;

CREATE TABLE hub.task_node_developer_assignments (
    task_node_id UUID NOT NULL,
    developer_profile_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_node_developer_assignments_pk
        PRIMARY KEY (task_node_id, developer_profile_id),
    CONSTRAINT task_node_developer_assignments_task_node_fk
        FOREIGN KEY (task_node_id)
        REFERENCES hub.task_nodes (id)
        ON DELETE CASCADE,
    CONSTRAINT task_node_developer_assignments_developer_profile_fk
        FOREIGN KEY (developer_profile_id)
        REFERENCES hub.developer_profiles (id)
        ON DELETE RESTRICT
);

CREATE INDEX task_node_developer_assignments_developer_idx
    ON hub.task_node_developer_assignments (developer_profile_id, task_node_id);

INSERT INTO hub.task_node_developer_assignments (task_node_id, developer_profile_id)
SELECT id, assignee_developer_profile_id
FROM hub.task_nodes
WHERE assignee_developer_profile_id IS NOT NULL;

DROP INDEX IF EXISTS hub.task_nodes_assignee_status_idx;

ALTER TABLE hub.task_nodes
    DROP CONSTRAINT IF EXISTS task_nodes_assignee_fk,
    DROP COLUMN assignee_developer_profile_id;

COMMIT;
