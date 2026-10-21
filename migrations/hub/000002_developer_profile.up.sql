BEGIN;

CREATE TABLE hub.developer_profiles (
    id UUID PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    avatar_url VARCHAR(2048),
    bio TEXT NOT NULL DEFAULT '',
    technology_stack TEXT NOT NULL DEFAULT '',
    strengths TEXT NOT NULL DEFAULT '',
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT developer_profiles_name_not_blank CHECK (BTRIM(name) <> ''),
    CONSTRAINT developer_profiles_bio_length CHECK (CHAR_LENGTH(bio) <= 4000),
    CONSTRAINT developer_profiles_technology_stack_length
        CHECK (CHAR_LENGTH(technology_stack) <= 4000),
    CONSTRAINT developer_profiles_strengths_length
        CHECK (CHAR_LENGTH(strengths) <= 4000)
);

CREATE INDEX developer_profiles_page_idx
    ON hub.developer_profiles (created_at DESC, id DESC)
    WHERE is_deleted = FALSE;

COMMIT;
