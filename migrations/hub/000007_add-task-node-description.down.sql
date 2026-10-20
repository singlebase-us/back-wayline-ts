ALTER TABLE hub.task_nodes
    DROP CONSTRAINT IF EXISTS task_nodes_description_by_type,
    DROP CONSTRAINT IF EXISTS task_nodes_description_length,
    DROP COLUMN IF EXISTS description;
