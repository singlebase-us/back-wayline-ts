ALTER TABLE hub.task_nodes
    ADD COLUMN description TEXT NOT NULL DEFAULT '';

UPDATE hub.task_nodes
SET description = title
WHERE node_type = 'task';

ALTER TABLE hub.task_nodes
    ADD CONSTRAINT task_nodes_description_length
        CHECK (CHAR_LENGTH(description) <= 20000),
    ADD CONSTRAINT task_nodes_description_by_type
        CHECK (
            (node_type = 'task' AND BTRIM(description) <> '')
            OR (node_type = 'summary' AND description = '')
        );
