-- 54-3 / T-02 (PHASE_03_EXECUTION_TRACKER.md): rolling-deploy safety for 20261124100000 and
-- 20261124110000. Reviewed SQL; never auto-applied to production.
--
-- Defect: 20261124100000 dropped the clock-taking signatures
--   conversation.reap_stale_generations(timestamptz) and
--   conversation.purge_expired(timestamptz, interval)
-- that the previous API build calls, and neither that migration nor 20261124110000 granted
-- EXECUTE on the replacement / new functions. During a rolling deploy, old pods failed with
-- "function does not exist" and new pods with "permission denied" until grants.sql was re-run.
--
-- Fix:
--   1. Compatibility wrappers with the OLD signatures, SECURITY INVOKER, that delegate to the new
--      definer functions and IGNORE the caller's clock (B5.6 is preserved: no caller-supplied time
--      reaches a cross-user delete; retention is still clamped to >= 1 hour by the callee).
--   2. EXECUTE grants on every function the two migrations introduced, guarded on the runtime role
--      existing (fresh/CI databases create it after migrating; grants.sql then reconciles).
--      Granted by the migration role, which owns the functions (54-2: no CREATEROLE needed).
-- The short gap between 20261124100000 and this migration inside one `migrate deploy` run is
-- seconds; both callers are periodic maintenance jobs that retry on the next tick.
--
-- Removal: the wrappers are dropped in the first release after every API pod runs the Phase 03
-- build (T-02 follow-up in the execution tracker), in the same change that removes their two
-- GRANT lines from infra/database/grants.sql.
-- Rollback (pre-production): DROP FUNCTION conversation.reap_stale_generations(timestamptz);
--   DROP FUNCTION conversation.purge_expired(timestamptz, interval); — grants are harmless.
BEGIN;

CREATE FUNCTION "conversation"."reap_stale_generations"(p_now timestamptz)
RETURNS TABLE ("message_id" uuid, "user_id" uuid, "status" text)
LANGUAGE sql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT r."message_id", r."user_id", r."status" FROM "conversation"."reap_stale_generations"() r $$;
COMMENT ON FUNCTION "conversation"."reap_stale_generations"(timestamptz) IS
  'DEPRECATED rolling-deploy wrapper (54-3); p_now is ignored. Drop after the Phase 03 rollout.';
REVOKE ALL ON FUNCTION "conversation"."reap_stale_generations"(timestamptz) FROM PUBLIC;

CREATE FUNCTION "conversation"."purge_expired"(p_now timestamptz, p_event_retention interval)
RETURNS TABLE ("threads_deleted" integer, "events_deleted" integer)
LANGUAGE sql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT r."threads_deleted", r."events_deleted" FROM "conversation"."purge_expired"(p_event_retention) r $$;
COMMENT ON FUNCTION "conversation"."purge_expired"(timestamptz, interval) IS
  'DEPRECATED rolling-deploy wrapper (54-3); p_now is ignored, retention clamped >= 1 h by the callee.';
REVOKE ALL ON FUNCTION "conversation"."purge_expired"(timestamptz, interval) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'karen_api_runtime') THEN
    GRANT EXECUTE ON FUNCTION "conversation"."reap_stale_generations"() TO karen_api_runtime;
    GRANT EXECUTE ON FUNCTION "conversation"."purge_expired"(interval) TO karen_api_runtime;
    GRANT EXECUTE ON FUNCTION "conversation"."reap_stale_generations"(timestamptz) TO karen_api_runtime;
    GRANT EXECUTE ON FUNCTION "conversation"."purge_expired"(timestamptz, interval) TO karen_api_runtime;
    GRANT EXECUTE ON FUNCTION "memory"."lookup_extraction_job"(uuid) TO karen_api_runtime;
    GRANT EXECUTE ON FUNCTION "memory"."due_extraction_jobs"(integer) TO karen_api_runtime;
    GRANT EXECUTE ON FUNCTION "memory"."terminate_stale_jobs"(integer) TO karen_api_runtime;
    GRANT EXECUTE ON FUNCTION "memory"."purge_expired"(uuid, integer) TO karen_api_runtime;
  END IF;
END
$$;

COMMIT;
