BEGIN;

ALTER TABLE hub.task_nodes
    ADD COLUMN comment_count INTEGER NOT NULL DEFAULT 0;

UPDATE hub.task_nodes AS node
SET comment_count = comments.comment_count
FROM (
    SELECT task_node_id, COUNT(*)::INTEGER AS comment_count
    FROM hub.task_node_comments
    WHERE is_deleted = FALSE
    GROUP BY task_node_id
) AS comments
WHERE node.id = comments.task_node_id;

COMMENT ON COLUMN hub.task_nodes.comment_count IS
    'Number of non-deleted comments for the Task Node.';

COMMIT;
