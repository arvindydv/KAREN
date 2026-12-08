-- T-13 (PHASE_03_EXECUTION_TRACKER.md, ADR-0039, policy mp-3): suggestions held by the confirmation
-- net carry reason 'confirm_sensitive'. Expand-only: the CHECK gains one value; existing rows and
-- the previous API build (which never writes it) are unaffected. Reviewed SQL; never auto-applied to
-- production. Rollback (pre-production, no such rows): restore the previous CHECK list.
BEGIN;

ALTER TABLE "memory"."suggestions" DROP CONSTRAINT "suggestions_reason";
ALTER TABLE "memory"."suggestions"
  ADD CONSTRAINT "suggestions_reason" CHECK ("reason" IN ('stated', 'third_party', 'conflict', 'ask_before_saving', 'restore_conflict', 'confirm_sensitive'));

COMMIT;
