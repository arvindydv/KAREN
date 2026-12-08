-- KAREN least-privilege GRANTS (data-isolation.md, layer 3). Role DDL lives in roles.sql.
--
-- Who runs it: the MIGRATION role — the owner of every schema, table and function — right
-- after `prisma migrate deploy`, never an application and never automatically in production:
--     psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f infra/database/grants.sql
-- It needs no CREATEROLE and no superuser: an owner may grant on its own objects to any role
-- (54-2, T-01). Prerequisites: roles.sql has run (the group roles exist) and the database is
-- OWNED by the migration role (so it may REVOKE CREATE on schema public).
-- Idempotent: every run starts from zero for the runtime roles so removed privileges do not
-- linger. Migrations also grant EXECUTE on functions they replace (guarded on the role
-- existing) so a rolling deploy never waits for this file (54-3, T-02); this file stays the
-- authoritative, reviewed reconciliation.

-- Nobody but the owner may create objects in public or in KAREN schemas.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA identity, consent, audit, platform, conversation, memory FROM PUBLIC;

GRANT USAGE ON SCHEMA identity, consent, audit, platform, conversation, memory TO karen_api_runtime;

-- Start from zero on every run so removed privileges do not linger.
REVOKE ALL ON ALL TABLES IN SCHEMA identity, consent, audit, platform, conversation, memory FROM karen_api_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA identity, consent, audit, platform, conversation, memory FROM karen_api_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA identity, consent, audit, platform, conversation, memory FROM karen_api_runtime;

-- identity (RLS: own rows only)
GRANT SELECT, INSERT, UPDATE ON identity.users TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE ON identity.external_identities TO karen_api_runtime;
GRANT SELECT ON identity.staff_role_grants TO karen_api_runtime;   -- writes: security-admin path
GRANT EXECUTE ON FUNCTION identity.current_user_id() TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION identity.lookup_external_identity(text, text) TO karen_api_runtime;
-- First-party credentials (ADR-0015). No DELETE: account erasure is the M7 deletion worker's
-- role, not the request path. Pre-auth reads go only through lookup_password_login.
GRANT SELECT, INSERT, UPDATE ON identity.user_emails TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE ON identity.password_credentials TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION identity.lookup_password_login(text) TO karen_api_runtime;
-- One-time codes (M2). Closing a challenge is an UPDATE; rows are purged by the M7 worker.
GRANT SELECT, INSERT, UPDATE ON identity.verification_challenges TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION identity.lookup_challenge(text) TO karen_api_runtime;
-- Sessions (M3). Revocation is an UPDATE (revoked_at); rows are purged by the M7 worker.
GRANT SELECT, INSERT, UPDATE ON identity.devices TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE ON identity.sessions TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE ON identity.refresh_credentials TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION identity.lookup_session_token(text) TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION identity.lookup_refresh_credential(text) TO karen_api_runtime;
-- Profile (M4). Saved places are user content the user may delete outright (hard DELETE, RLS).
GRANT SELECT, INSERT, UPDATE ON identity.user_preferences TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.saved_places TO karen_api_runtime;
-- Onboarding (M5).
GRANT SELECT, INSERT, UPDATE ON identity.onboarding_progress TO karen_api_runtime;

-- consent (RLS: own rows only; revocation is an UPDATE, never a DELETE)
GRANT SELECT, INSERT, UPDATE ON consent.consent_grants TO karen_api_runtime;
GRANT SELECT, INSERT ON consent.legal_acceptances TO karen_api_runtime;
-- M6: notices are read-only to the API (written by operators after legal approval);
-- receipts are append-only (INSERT + SELECT; a trigger also blocks UPDATE/DELETE).
GRANT SELECT ON consent.notices TO karen_api_runtime;
GRANT SELECT, INSERT ON consent.consent_receipts TO karen_api_runtime;
-- M7: data-rights requests (no DELETE — kept as proof). Erasure only through erase_user(),
-- which refuses anything but a due, scheduled deletion of a DELETION_REQUESTED account.
GRANT SELECT, INSERT, UPDATE ON consent.data_rights_requests TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION consent.lookup_data_rights_request(uuid) TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION identity.erase_user(uuid) TO karen_api_runtime;

-- platform
GRANT SELECT, INSERT, UPDATE ON platform.idempotency_records TO karen_api_runtime;  -- RLS
GRANT INSERT ON platform.outbox_events TO karen_api_runtime;  -- relay gets its own role later
-- Phase 02 (ADR-0023): AI invocation metadata is append-only; the ledger is upserted.
GRANT SELECT, INSERT ON platform.ai_invocations TO karen_api_runtime;          -- RLS
GRANT SELECT, INSERT, UPDATE ON platform.usage_ledger TO karen_api_runtime;     -- RLS

-- conversation (Phase 02, ADR-0021; RLS: own rows only). Conversations are user content the
-- user may delete outright (hard DELETE of a thread cascades to messages/events/feedback).
-- Messages and stream events are never deleted individually by the request path.
GRANT SELECT, INSERT, UPDATE, DELETE ON conversation.threads TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE ON conversation.messages TO karen_api_runtime;
GRANT SELECT, INSERT ON conversation.message_events TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON conversation.feedback TO karen_api_runtime;
-- NEW-1 / B5.6 (20261124100000): no caller-supplied clock; retention clamped to >= 1 hour.
GRANT EXECUTE ON FUNCTION conversation.reap_stale_generations() TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION conversation.purge_expired(interval) TO karen_api_runtime;
-- T-04 / OD-03 b: disposes the token events of the caller's own reply that ended CONSENT_REQUIRED
-- (narrow definer; the runtime role has no DELETE on message_events).
GRANT EXECUTE ON FUNCTION conversation.dispose_revoked_reply(uuid) TO karen_api_runtime;
-- 54-3 rolling-deploy wrappers (20261125100000): old signatures, caller clock ignored. This file
-- runs mid-rollout, so it must keep granting them; remove these two lines in the same change as
-- the migration that drops the wrappers.
GRANT EXECUTE ON FUNCTION conversation.reap_stale_generations(timestamptz) TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION conversation.purge_expired(timestamptz, interval) TO karen_api_runtime;

-- memory (Phase 03, ADR-0036; arch §5.2). FORCE RLS, owner only. Memories, suggestions and
-- revisions are user content the user may delete outright; extraction jobs are never deleted by
-- the request path (purge is maintenance, M2b); access events are append-only.
GRANT SELECT, INSERT, UPDATE ON memory.user_settings TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON memory.items TO karen_api_runtime;
GRANT SELECT, INSERT, DELETE ON memory.item_revisions TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON memory.suggestions TO karen_api_runtime;
GRANT SELECT, INSERT, UPDATE ON memory.extraction_jobs TO karen_api_runtime;
GRANT SELECT, INSERT ON memory.access_events TO karen_api_runtime;
-- Character-policy CHECK functions (evaluated with the inserting role's privileges) and the
-- job-retention constant used by the SECURITY INVOKER consent trigger (03C-05). Each takes no
-- privilege-relevant input and returns a boolean / constant.
GRANT EXECUTE ON FUNCTION memory.text_allowed(text) TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION memory.label_allowed(text) TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION memory.job_retention() TO karen_api_runtime;
-- M2b cross-user maintenance (arch §5.3, OD-01): per-user-scoped SECURITY DEFINER functions. None
-- takes a time, interval or grace parameter (H5); limits are clamped inside the functions.
GRANT EXECUTE ON FUNCTION memory.lookup_extraction_job(uuid) TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION memory.due_extraction_jobs(integer) TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION memory.terminate_stale_jobs(integer) TO karen_api_runtime;
GRANT EXECUTE ON FUNCTION memory.purge_expired(uuid, integer) TO karen_api_runtime;

-- audit: append-only for the application (trigger also blocks UPDATE/DELETE/TRUNCATE)
GRANT INSERT ON audit.audit_events TO karen_api_runtime;

-- Objects created by future migrations get NO automatic grants: each new table must be
-- added to this file deliberately (reviewed with the migration), so default privileges
-- are intentionally not used.

-- ── Staff realm (Phase 01 M8, ADR-0017) ───────────────────────────────────────────────────
-- karen_staff_runtime: used ONLY by the API's staff-realm connection pool. It cannot touch
-- consumer tables (identity/consent/platform), and the consumer runtime role cannot touch staff.

REVOKE ALL ON SCHEMA staff FROM PUBLIC;
REVOKE ALL ON SCHEMA staff FROM karen_api_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA staff FROM karen_api_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA staff, identity, consent, audit, platform, conversation, memory FROM karen_staff_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA staff, identity, consent, audit, platform, conversation, memory FROM karen_staff_runtime;

GRANT USAGE ON SCHEMA staff, audit, identity TO karen_staff_runtime;
-- No DELETE anywhere: revocation, disablement and expiry are UPDATEs (kept for audit).
GRANT SELECT, INSERT, UPDATE ON staff.accounts, staff.password_credentials,
  staff.webauthn_credentials, staff.sessions, staff.elevations, staff.enrollments
  TO karen_staff_runtime;
GRANT SELECT, INSERT ON staff.role_grants TO karen_staff_runtime;
-- Role removal is the one hard delete (a removed grant must not linger); audited by the API.
GRANT DELETE ON staff.role_grants TO karen_staff_runtime;
GRANT INSERT ON audit.audit_events TO karen_staff_runtime;
-- Support lookups see account STATUS only, never profile/e-mail/content.
GRANT EXECUTE ON FUNCTION identity.staff_account_status(uuid) TO karen_staff_runtime;
