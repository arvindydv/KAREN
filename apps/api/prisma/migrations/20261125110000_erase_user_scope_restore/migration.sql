-- 54-4 / T-03 (PHASE_03_EXECUTION_TRACKER.md): `identity.erase_user` left the erased user's
-- `karen.user_id` scope set in the caller's transaction on the SUCCESS path (the early outcomes
-- restored it). A caller that kept using the transaction afterwards would act in the erased
-- user's RLS scope. Body is byte-identical to 20261124100000 apart from the restore before the
-- final RETURN (CREATE OR REPLACE keeps the signature, owner and grants).
-- Reviewed SQL; never auto-applied to production.
-- Rollback (pre-production): re-run the erase_user definition of 20261124100000.
BEGIN;

CREATE OR REPLACE FUNCTION "identity"."erase_user"(p_request_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  r record;
  v_status text;
  v_uid uuid;
  v_prev_scope text := current_setting('karen.user_id', true);
BEGIN
  -- NEW-1: resolve the owner through the exact-id definer lookup policy, then act ONLY in that
  -- user's scope. The row lock and every check below run under the ordinary owner policy.
  PERFORM set_config('karen.data_rights_lookup_id', p_request_id::text, true);
  SELECT q."user_id" INTO v_uid FROM "consent"."data_rights_requests" q WHERE q."id" = p_request_id;
  PERFORM set_config('karen.data_rights_lookup_id', '', true);
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'erase_user: no deletion request %', p_request_id USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM set_config('karen.user_id', v_uid::text, true);
  SELECT q."id", q."user_id", q."kind", q."status", q."scheduled_for" INTO r
    FROM "consent"."data_rights_requests" q
   WHERE q."id" = p_request_id AND q."user_id" = v_uid FOR UPDATE;
  IF NOT FOUND OR r.kind <> 'deletion' THEN
    PERFORM set_config('karen.user_id', coalesce(v_prev_scope, ''), true);
    RAISE EXCEPTION 'erase_user: no deletion request %', p_request_id USING ERRCODE = 'no_data_found';
  END IF;
  -- Early outcomes restore the caller's scope (the pre-NEW-1 body set no scope on these paths).
  IF r.status = 'completed' THEN PERFORM set_config('karen.user_id', coalesce(v_prev_scope, ''), true); RETURN 'completed'; END IF;
  IF r.status = 'cancelled' THEN PERFORM set_config('karen.user_id', coalesce(v_prev_scope, ''), true); RETURN 'cancelled'; END IF;
  IF r.status <> 'scheduled' THEN
    RAISE EXCEPTION 'erase_user: request % is %', p_request_id, r.status USING ERRCODE = 'check_violation';
  END IF;
  IF r.scheduled_for > now() THEN PERFORM set_config('karen.user_id', coalesce(v_prev_scope, ''), true); RETURN 'not_due'; END IF;

  SELECT u."status"::text INTO v_status FROM "identity"."users" u WHERE u."id" = r.user_id FOR UPDATE;
  IF v_status IS DISTINCT FROM 'DELETION_REQUESTED' THEN
    RAISE EXCEPTION 'erase_user: account is %', v_status USING ERRCODE = 'check_violation';
  END IF;

  DELETE FROM "identity"."refresh_credentials" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."sessions" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."devices" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."verification_challenges" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."password_credentials" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."user_emails" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."user_preferences" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."saved_places" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."onboarding_progress" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."external_identities" WHERE "user_id" = r.user_id;
  DELETE FROM "identity"."staff_role_grants" WHERE "user_id" = r.user_id;
  DELETE FROM "consent"."consent_grants" WHERE "user_id" = r.user_id;
  DELETE FROM "platform"."idempotency_records" WHERE "user_id" = r.user_id;
  -- Phase 03 (ADR-0036): every memory table, explicitly (users are scrubbed, not deleted).
  DELETE FROM "memory"."access_events" WHERE "user_id" = r.user_id;
  DELETE FROM "memory"."item_revisions" WHERE "user_id" = r.user_id;
  DELETE FROM "memory"."suggestions" WHERE "user_id" = r.user_id;
  DELETE FROM "memory"."items" WHERE "user_id" = r.user_id;
  DELETE FROM "memory"."extraction_jobs" WHERE "user_id" = r.user_id;
  DELETE FROM "memory"."user_settings" WHERE "user_id" = r.user_id;
  -- Phase 02: conversations (cascade: messages, stream events, feedback) and AI usage.
  DELETE FROM "conversation"."threads" WHERE "user_id" = r.user_id;
  DELETE FROM "platform"."ai_invocations" WHERE "user_id" = r.user_id;
  DELETE FROM "platform"."usage_ledger" WHERE "user_id" = r.user_id;
  UPDATE "consent"."data_rights_requests" SET "export_payload" = NULL, "export_sha256" = NULL,
         "updated_at" = now()
   WHERE "user_id" = r.user_id AND "export_payload" IS NOT NULL;

  UPDATE "identity"."users" SET "status" = 'DELETED', "display_name" = NULL, "preferred_name" = NULL,
         "country" = NULL, "currency" = NULL, "locale" = 'en-IN', "timezone" = 'UTC',
         "version" = "version" + 1, "updated_at" = now()
   WHERE "id" = r.user_id;

  UPDATE "consent"."data_rights_requests"
     SET "status" = 'completed', "active_kind" = NULL, "completed_at" = now(),
         "version" = "version" + 1, "updated_at" = now(),
         "retention_exceptions" = jsonb_build_array(
           jsonb_build_object('category', 'account_tombstone', 'reason', 'scrubbed row keeps references consistent; no personal data'),
           jsonb_build_object('category', 'consent_receipts', 'reason', 'proof of consent decisions (pending legal review)'),
           jsonb_build_object('category', 'legal_acceptances', 'reason', 'proof of accepted terms (pending legal review)'),
           jsonb_build_object('category', 'audit_events', 'reason', 'security audit trail; UUIDs and reason codes only'),
           jsonb_build_object('category', 'backups', 'reason', 'database backups expire on their own schedule (not instant)'))
   WHERE "id" = p_request_id;
  -- 54-4 / T-03: the success path restores the caller's scope too (early outcomes already did).
  PERFORM set_config('karen.user_id', coalesce(v_prev_scope, ''), true);
  RETURN 'completed';
END;
$$;
REVOKE ALL ON FUNCTION "identity"."erase_user"(uuid) FROM PUBLIC;

COMMIT;
