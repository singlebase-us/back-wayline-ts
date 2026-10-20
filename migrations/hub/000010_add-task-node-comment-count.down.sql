BEGIN;

ALTER TABLE hub.task_nodes
    DROP COLUMN IF EXISTS comment_count;

COMMIT;
