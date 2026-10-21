BEGIN;

ALTER TABLE ai.conversation_sessions
    DROP CONSTRAINT IF EXISTS conversation_sessions_active_analysis_fk;

ALTER TABLE ai.conversation_messages
    DROP CONSTRAINT IF EXISTS conversation_messages_analysis_fk;

DROP TABLE IF EXISTS ai.context_build_items;
DROP TABLE IF EXISTS ai.context_builds;
DROP TABLE IF EXISTS ai.model_runs;
DROP TABLE IF EXISTS ai.agent_analyses;
DROP TABLE IF EXISTS ai.conversation_messages;
DROP TABLE IF EXISTS ai.conversation_sessions;

COMMIT;
