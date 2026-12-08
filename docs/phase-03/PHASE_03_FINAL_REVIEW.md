# KAREN — Phase 03 final independent review (PRs #54–#62)

- **Date:** 2026-11-24 · **Reviewer roles:** principal architecture, security, QA, release readiness
- **Method:** each PR diff reviewed against its predecessor branch (not against `main`), by four
  independent read-only reviewers plus spot re-verification of every Important finding by the
  final reviewer. Empirical checks: a scratch non-superuser-owned PostgreSQL 17 database (#54/#55),
  local integration runs, and reproduction tests. Nothing was merged, deployed, migrated outside
  local/CI, or enabled. `MEMORY_FEATURE_ENABLED` stays `false` everywhere.
- **Companion documents:** `PHASE_03_SECURITY_REMEDIATION.md`, `PHASE_03_PENDING_DECISIONS.md`,
  `PHASE_03_MERGE_CHECKLIST.md`, `PHASE_03_GATE_03_EVIDENCE.md`, `PHASE_03_FINAL_TEST_REPORT.md`.

## 1. Verdict

| Question                                       | Answer                                                                                                                                                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is the stack structurally sound?               | **Yes.** Linear chain, every PR based on its predecessor, every head equal to its remote, 16/16 required checks green on every PR                                                                                       |
| Engineering complete?                          | **No, not yet.** 4 Important defects in the original PRs (1 in #56, 1 in #60, 4 in #61, 1 in #62) — **all fixed on `phase-03/review-remediation`** (local, not pushed) with tests; 3 Important process/ops items on #54 |
| Is the SENSITIVE zero-tolerance failure fixed? | **No.** The mp-2 correction closes the v1 failure class, but the independent sealed v2 set shows the deterministic layer still misses 73/216 inferred-orientation, 66/252 fresh explicit, 5 SECRET and 6 minors cases   |
| Merge-ready?                                   | #54 after ADR-0037 acceptance; #55, #57, #58, #59 after predecessors; #56, #60, #61, #62 only together with the remediation PR (see merge checklist)                                                                    |
| Gate 03                                        | **NOT PASSED** (and cannot be passed by engineering alone — see Gate 03 evidence)                                                                                                                                       |
| Production                                     | **NOT READY.** No AWS infrastructure exists (RDS 0, alarms 0, metrics 0, secrets 0 in ap-south-1, verified 2026-11-24)                                                                                                  |

Engineering completion, owner approval, legal approval, infrastructure verification and Gate 03
acceptance are separate states. **None of the last four is claimed here.**

## 2. Stack integrity [verified]

| PR                                                      | Branch                                     | Base               | Head      | +/−           | Checks | Ancestry |
| ------------------------------------------------------- | ------------------------------------------ | ------------------ | --------- | ------------- | ------ | -------- |
| [#54](https://github.com/arvindydv/karen/pull/54) NEW-1 | `phase-03/new1-force-rls-definer-lookups`  | `main` (`e647f97`) | `022a38e` | +899/−26      | 16/16  | OK (+1)  |
| [#55](https://github.com/arvindydv/karen/pull/55) M2b   | `phase-03/m2b-maintenance-functions`       | #54                | `b68d4fc` | +777/−26      | 16/16  | OK (+3)  |
| [#56](https://github.com/arvindydv/karen/pull/56) M3    | `phase-03/m3-memory-api`                   | #55                | `b3a2062` | +18 149/−201¹ | 16/16  | OK (+1)  |
| [#57](https://github.com/arvindydv/karen/pull/57) M4a   | `phase-03/m4a-consent-recheck-contract-v5` | #56                | `1688140` | +2 576/−79    | 16/16  | OK (+3)  |
| [#58](https://github.com/arvindydv/karen/pull/58) M4b   | `phase-03/m4b-retrieval`                   | #57                | `1f81ce5` | +1 800/−32    | 16/16  | OK (+1)  |
| [#59](https://github.com/arvindydv/karen/pull/59) M5a   | `phase-03/m5a-extraction-endpoint`         | #58                | `67234aa` | +705/−38      | 16/16  | OK (+1)  |
| [#60](https://github.com/arvindydv/karen/pull/60) M5b   | `phase-03/m5b-extraction-pipeline`         | #59                | `6615222` | +2 570/−106   | 16/16  | OK (+1)  |
| [#61](https://github.com/arvindydv/karen/pull/61) M6    | `phase-03/m6-mobile-memory`                | #60                | `d1c8a8d` | +1 632/−41    | 16/16  | OK (+1)  |
| [#62](https://github.com/arvindydv/karen/pull/62) M7    | `phase-03/m7-evidence-report`              | #61                | `cf5f18c` | +557/−48      | 16/16  | OK (+1)  |

¹ Mostly the regenerated OpenAPI document and client (checked: `pnpm contracts:check` OK — generated, not hand-edited).
Commands: `gh pr list`, `gh pr checks <n>`, `git merge-base --is-ancestor <base> <head>` for each pair, local vs `origin/*` SHAs. No PR has a review decision recorded.

## 3. Findings by PR

Severity: **I** = Important (fix before merge or record an owner decision) · **m** = minor · **n** = nit.
"Fixed" means fixed on a remediation branch with a test; the original PR is unchanged (no history rewrite).

### #54 NEW-1 — definer lookups under FORCE RLS

| #    | Sev | Finding                                                                                                                                                                                                                                                                                                                                             | Status                                                                            |
| ---- | --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 54-1 | I   | ADR-0037 is **Proposed**; the ADR and the PR body both say the PR must not merge before owner acceptance                                                                                                                                                                                                                                            | Owner decision NEW-A                                                              |
| 54-2 | I   | `docs/runbooks/database-migrations.md` contradicts itself on who applies `roles.sql` (step 1: the migration role; step 8: a `CREATEROLE` master). Verified on a scratch DB: a `CREATEROLE NOSUPERUSER` role **cannot** `GRANT EXECUTE` on functions owned by the migration role (`permission denied for schema memory`). CI applies it as superuser | Open — must be settled in the RDS verification plan before any AWS deploy         |
| 54-3 | I   | The migration drops the old `conversation.reap_stale_generations(timestamptz)` / `purge_expired(timestamptz, interval)` and grants nothing on the replacements: old pods break during a rolling deploy and new pods get `permission denied` until `roles.sql` is re-applied (runbook step 9 says "deploy together")                                 | Accepted pre-prod; fix before first AWS deploy (compat wrappers or guarded GRANT) |
| 54-4 | m   | `identity.erase_user` leaves the erased user's `karen.user_id` scope set in the caller's transaction on the **success** path (early outcomes restore it). Pre-existing; the ADR text implies otherwise                                                                                                                                              | Follow-up migration                                                               |
| 54-5 | m   | Definer allow-list test scans only 7 schemas and does not assert `proconfig`/`proacl` per function (all 14 functions do pass these today — verified from `pg_proc`)                                                                                                                                                                                 | Follow-up                                                                         |
| 54-6 | n   | `rds-verification.sql` R-11 names a policy that only #55 creates                                                                                                                                                                                                                                                                                    | Fine in stack order                                                               |

Verified correct: GUC spoofing by the runtime role reads 0 rows; runtime cannot `SET ROLE` to the
owner; lookup returns exactly one row and clears the GUC; all 14 definer functions pin
`search_path=pg_catalog, pg_temp`, are schema-qualified and have no PUBLIC EXECUTE; `erase_user`
still deletes all 6 memory tables plus the 22 M2a deletes; both migrations apply cleanly as a
non-superuser owner.

### #55 M2b — maintenance functions

| #    | Sev | Finding                                                                                                                                                                                          | Status    |
| ---- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| 55-1 | m   | `terminate_stale_jobs` waits on job-row locks (no `SKIP LOCKED` on the candidate scan); one long run step stalls the sweep. No deadlock path                                                     | Follow-up |
| 55-2 | m   | `purge_expired` caps users per call, not rows per user: one large backlog = one long transaction                                                                                                 | Follow-up |
| 55-3 | m   | `extraction_jobs_owner_lookup USING (true)` is the pattern ADR-0037 rejected for data rights; justified as content-free, but `rejected_class` can name a sensitive category. Document explicitly | Doc       |

Verified correct: no caller-controlled time, interval or grace; limits clamped; caller scope
restored; lock order user → memory rows.

### #56 M3 — memory API

| #    | Sev | Finding                                                                                                                                                                                                                                                                                         | Status                                                                                                                                                                         |
| ---- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 56-1 | I   | Concurrent first writes of a **single-valued slot** (e.g. two devices set `home_city`) both pass `SELECT … FOR UPDATE` (nothing to lock), and the second insert hits `items_single_slot` as a raw unique violation → **HTTP 500**. Reproduced: statuses `[201, 409, 500, 500]`, 3 runs out of 3 | **Fixed** (`pg_advisory_xact_lock` on (user, slot) in `lockActiveSingleSlot`, used by every write path incl. extraction); regression test passes 3/3 runs in both owner models |
| 56-2 | m   | Active-item cap can be exceeded by N−1 under N concurrent creates (count-then-insert under shared locks)                                                                                                                                                                                        | Follow-up (cap is provisional)                                                                                                                                                 |
| 56-3 | m   | Replayed create returns 200 not 201; rate limit charged before the idempotency claim (a retried clear can 429)                                                                                                                                                                                  | Follow-up                                                                                                                                                                      |
| 56-4 | m   | Export includes expired-but-unpurged revisions; the docstring says "unexpired"                                                                                                                                                                                                                  | Align code or doc                                                                                                                                                              |
| 56-5 | n   | Conversation delete locks the thread before the user row (arch §5.4 says user first). No deadlock path found                                                                                                                                                                                    | Follow-up                                                                                                                                                                      |

Verified correct: user only from the verified principal; cross-user → 404; consent checked inside
the write transaction; flag-off matrix matches arch §3.7/L-11 (writes 404; read/delete/export stay
available by design); idempotency records content-free; audit content-free; no empty catches;
user-typed text passes V4–V7.

### #57 M4a — consent re-check, contract v5

| #    | Sev | Finding                                                                                                                                                                              | Status                                           |
| ---- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| 57-1 | m   | The re-check runs through the stream-write queue, so the residual window is interval + backlog + query time — the register's "≤ one interval" is not strictly true                   | Wording corrected in the decision packet (OD-03) |
| 57-2 | m   | A DB error during the re-check fails **closed** (stream aborted) but is labelled `GENERATION_INTERRUPTED`, logged as "Stream write failed", and untested                             | Follow-up                                        |
| 57-3 | m   | On a revoke abort, the text generated inside the window is persisted as an `incomplete` reply and can be charged the reserve — a product decision (keep vs discard post-revoke text) | Owner (OD-03 sub-question)                       |
| 57-4 | m   | TS `z.string().max()` counts UTF-16 units, Python `max_length` counts code points: 280 astral characters pass Python and fail TS, failing the whole extract response                 | Follow-up (fail-safe direction)                  |

Verified correct: consent at load in the same transaction; timers cleared in `finally`; abort
cancels the upstream reader; TS↔Python v5 schemas and fixtures match; `chat.v5` renders memories
as JSON-quoted data lines in a delimited block; injection golden cases honestly NOT_EVALUATED live.

### #58 M4b — retrieval · #59 M5a — usage + extract endpoint

No Important findings. #58: retrieval SQL owner- and status-filtered twice, inside RLS scope;
lexical tokens cannot break `tsquery`; savepoint protects the turn. #59: live extraction cannot be
enabled by any env combination (truthy values all raise at load; container hard-wires the mock);
migration expand-only (nit: `ADD CONSTRAINT … CHECK` could be `NOT VALID` + `VALIDATE` at scale).

### #60 M5b — extraction pipeline

| #    | Sev | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Status                                                                                                                                                                                           |
| ---- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 60-1 | I   | A retry that finds the job `running` (< 90 s) gets HTTP 200 `{outcome:'running'}`; the activity treats it as **success**, so the workflow completes. If attempt 1 crashed after claiming (TX-B failure, consent query error), the job stays `running` until the 24 h stale sweep and an explicit "remember this" is lost; re-kick cannot help (`due_extraction_jobs` = pending only; `REJECT_DUPLICATE`). Also the 5-attempt budget (5+10+20+40 s = 75 s) never reached the 90 s takeover window | **Fixed** — worker throws retryable `JobBusy` on `running`; attempts 5 → 6 (155 s > 90 s); tests for both. The unsettled Redis reservation on that path remains (follow-up: settle in `finally`) |
| 60-2 | m   | V7 SENSITIVE ran on the span only and never on `subject_label`                                                                                                                                                                                                                                                                                                                                                                                                                                   | **Fixed in mp-2** (whole-message V7b, label check)                                                                                                                                               |
| 60-3 | m   | `afterCommit` is awaited on finalize; `startWorkflow` has no connect timeout — a Temporal outage delays reply finalisation                                                                                                                                                                                                                                                                                                                                                                       | Follow-up                                                                                                                                                                                        |
| 60-4 | m   | Daily job cap can be overshot under concurrent finalizes; metrics emitted inside TX-B before commit                                                                                                                                                                                                                                                                                                                                                                                              | Follow-up                                                                                                                                                                                        |
| 60-5 | m   | Items derived from the mock extractor carry no item-level mock marker (`ai_invocations.is_mock=true` does). Items are the user's own verbatim words, so not fabricated — owner to confirm vs principle 7                                                                                                                                                                                                                                                                                         | Owner note                                                                                                                                                                                       |

### #61 M6 — mobile

| #    | Sev | Finding                                                                                                                                    | Status                                                                                                                           |
| ---- | --- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| 61-1 | I   | "Turn off and delete" **deleted all memories even when the revoke failed** (`decide()` swallowed its errors, then `clear scope:'all'` ran) | **Fixed** — clear only after a successful revoke; tests for 503 and 412                                                          |
| 61-2 | I   | The memory revoke dialog appeared with `MEMORY_FEATURE_ENABLED=false` (breaks "no memory UI when flag off")                                | **Fixed** — gated on `feature_enabled === true`; unknown = off                                                                   |
| 61-3 | I   | Restore card "Delete them now" (paused memories) called `clear scope:'all'` — **active memories deleted too**                              | **Fixed (honest copy)** — button/dialog now say "all"; a server `suspended` scope is the proper fix (follow-up, contract change) |
| 61-4 | I   | Restore card wrapper `accessible` hid its buttons from screen readers                                                                      | **Fixed**                                                                                                                        |
| 61-5 | I   | Undo acted on the first of N saved items while the chip said "Saved N memories"                                                            | **Fixed** — undoes all, resumable after partial failure                                                                          |
| 61-6 | m   | Detail-screen Restore not disabled without eligible consent; `catch {}` without context; no search debounce                                | First two fixed; debounce follow-up                                                                                              |

### #62 M7 — evidence, infra, runbook

| #    | Sev | Finding                                                                                                                                                                                                   | Status                                                                                                                                              |
| ---- | --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 62-1 | I   | Three of five alarms (`enqueue_failures`, `retrieval_drops`, `retrieval_latency`) and the dashboard used **no dimensions** while the code emits `{stage}`, `{reason}`, `{status}` — they could never fire | **Fixed** — alarms use the exact emitted label sets (metric math for multiple); `infra:validate` 4/4. Exporter-added dimensions remain NOT VERIFIED |
| 62-2 | m   | Report said "eight stacked PRs" (nine listed) and "#61: 2 still running"; `memory.tf` comment said alarms would fire on missing data (`notBreaching` keeps them silent)                                   | **Fixed**                                                                                                                                           |
| 62-3 | m   | OD-13 restore procedure (runbook §7) is not executable as written (audit log is in the same DB; no SQL; no RLS scope; `memory.cleared` has no ids). It is honestly labelled DRAFT                         | Replaced by the deletion-ledger design (`PHASE_03_SECURITY_REMEDIATION.md` §2)                                                                      |
| 62-4 | m   | Runbook §4 SQL updates `consent_grants` without bumping `version` or writing a receipt                                                                                                                    | Follow-up                                                                                                                                           |

Report claims re-checked and true: 16 routes; mobile 98 tests / 19 memory; integration 303/303 in
both owner models (re-run, see test report); metric names all exist in code; no CloudWatch export
exists.

## 4. Cross-cutting assessment

- **Architecture and boundaries.** Contracts follow principle 5 (zod → OpenAPI; AI wire TS + Python
  mirror + shared fixtures; charset tables generated into fixtures). Dependency-cruiser passes. No
  new deployable. Policy stays pure in `@karen/domain`.
- **Migrations.** Three reviewed SQL migrations, `BEGIN/COMMIT`, drift-clean; apply under a
  non-superuser owner. Deployment ordering risk (54-2, 54-3) is the main open operational item.
- **RLS.** FORCE RLS on all memory tables; cross-user 404 on every route; wrong-user recall 0. The
  owner-only lookup policies are tightly scoped (verified empirically).
- **Backward compatibility.** Export stays `karen.data-export.v1` (additive). Contract v5 is a
  coordinated api ↔ ai-service bump. Migration 54-3 is not rolling-deploy compatible.
- **Test coverage.** Strong at DB/API level (both owner models). Gaps: real Temporal server,
  mobile dialogs (now covered), re-check DB error path, devices.
- **Documentation.** Accurate apart from the items fixed above; the decision packet now records the
  true OD-03 window semantics.

## 5. Remediation branches produced by this review (local, not pushed, not merged)

| Branch                                     | Base            | Commits                                                  | Contents                                                                           |
| ------------------------------------------ | --------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `phase-03/sensitive-inference-remediation` | #62 (`cf5f18c`) | `0c67899` seal v2 → `3088f99` mp-2 → `7fda85e` v2 result | Sealed v2 set (blind author), mp-2 policy (V7b), v2 evaluation — **FAIL recorded** |
| `phase-03/review-remediation`              | #62 (`cf5f18c`) | see merge checklist                                      | 56-1, 60-1, 61-1…5, 62-1/2 fixes with tests; this review's six documents           |
| `phase-03/internal-hmac-per-caller`        | #62 (`cf5f18c`) | see security remediation                                 | Per-caller internal HMAC secrets + route allow-lists (ADR, Proposed)               |
