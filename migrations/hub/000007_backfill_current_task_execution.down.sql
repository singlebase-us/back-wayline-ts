BEGIN;

-- This migration only restores missing identity/execution rows required by an already persisted
-- Current Version. They remain valid data when rolling back this repair; 000006 owns conversion
-- back to the legacy projection schema.

COMMIT;
