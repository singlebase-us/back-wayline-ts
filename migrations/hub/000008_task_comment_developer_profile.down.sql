BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM hub.task_node_comments) THEN
        RAISE EXCEPTION
            'task_node_comments contains Developer Profile comments; remove them before rolling back migration 000008';
    END IF;
END
$$;

ALTER TABLE hub.task_node_comments
    DROP CONSTRAINT task_node_comments_developer_profile_fk;

ALTER TABLE hub.task_node_comments
    RENAME COLUMN developer_profile_id TO user_id;

COMMIT;
