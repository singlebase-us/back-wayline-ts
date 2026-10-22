BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM hub.task_node_comments) THEN
        RAISE EXCEPTION
            'task_node_comments contains legacy Hub User comments; map or remove them before migration 000008';
    END IF;
END
$$;

ALTER TABLE hub.task_node_comments
    RENAME COLUMN user_id TO developer_profile_id;

ALTER TABLE hub.task_node_comments
    ADD CONSTRAINT task_node_comments_developer_profile_fk
    FOREIGN KEY (developer_profile_id)
    REFERENCES hub.developer_profiles (id)
    ON DELETE RESTRICT;

COMMENT ON COLUMN hub.task_node_comments.developer_profile_id IS
    'Developer Profile represented as the author of this execution comment.';

COMMIT;
