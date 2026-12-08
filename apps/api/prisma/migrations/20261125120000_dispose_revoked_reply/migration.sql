-- T-04 (PHASE_03_EXECUTION_TRACKER.md, OD-03 b): when AI_PROCESSING is revoked mid-reply, the runner
-- disposes of the generated text, including the reply's `token_delta` stream events. The runtime
-- role keeps NO DELETE on conversation.message_events (stream events are never deleted by the
-- request path; conversations.int.test.ts asserts it). Instead, one narrow definer function:
--   * acts only in the caller's own scope (identity.current_user_id(); NULL scope → nothing);
--   * only on an ASSISTANT message that has ALREADY ended `failed` with CONSENT_REQUIRED and no
--     text (the runner writes that terminal state earlier in the same transaction);
--   * deletes only that message's `token_delta` events; returns how many.
-- Reviewed SQL; never auto-applied to production. Rollback: DROP FUNCTION
-- conversation.dispose_revoked_reply(uuid) (the API then fails closed: the terminal write errors).
BEGIN;

CREATE FUNCTION "conversation"."dispose_revoked_reply"(p_message_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uid uuid := "identity"."current_user_id"();
  v_n integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 0;
  END IF;
  PERFORM 1 FROM "conversation"."messages" m
   WHERE m."id" = p_message_id AND m."user_id" = v_uid AND m."role" = 'assistant'
     AND m."status" = 'failed' AND m."error_code" = 'CONSENT_REQUIRED' AND m."content" = '';
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  DELETE FROM "conversation"."message_events" e
   WHERE e."message_id" = p_message_id AND e."user_id" = v_uid AND e."type" = 'token_delta';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION "conversation"."dispose_revoked_reply"(uuid) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'karen_api_runtime') THEN
    GRANT EXECUTE ON FUNCTION "conversation"."dispose_revoked_reply"(uuid) TO karen_api_runtime;
  END IF;
END
$$;

COMMIT;
