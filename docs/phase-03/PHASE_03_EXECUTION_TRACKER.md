# Phase 03 — execution tracker (single source of truth)

- **Window:** 2026-11-24 → **2026-12-24** (30 calendar days), per the Execution Acceleration and
  Closure Directive of 2026-11-24.
- **Baseline (frozen):** `PHASE_03_MILESTONE_PLAN.md`, `PHASE_03_MEMORY_ARCHITECTURE.md`, ADR-0036,
  PRs #54–#62, the three remediation branches. Inputs: `PHASE_03_FINAL_REVIEW.md` (FR),
  `PHASE_03_SECURITY_REMEDIATION.md` (SR), `PHASE_03_PENDING_DECISIONS.md` (PD).
- **Scope rule:** only P0 and P1 work may expand the implementation. P2 is recorded and deferred.
  - **P0:** critical security, privacy, data-integrity or correctness issue.
  - **P1:** required for Phase 03 acceptance.
  - **P2:** an improvement that can safely be deferred.
- **Status words:**
  - **TODO**
  - **IN PROGRESS**
  - **DONE**: every acceptance criterion is met and evidence is recorded. It is not reopened without new evidence of a defect.
  - **BLOCKED**: the blocker is named.
  - **DEFERRED**: P2.
  - **OWNER**: needs an owner, legal or human action, not engineering.
- **Never implied by DONE:** merge, production deploy, production migration, paid model call,
  `MEMORY_FEATURE_ENABLED` activation (stays `false` everywhere), legal approval, or Gate 03
  acceptance (directive §7).
- **Owners:** _Eng_ = engineering (Claude Code under owner direction) · _Owner_ = product/repo
  owner · _Legal_ = counsel · _NR_ = independent native Hindi/Hinglish reviewers (to be appointed).

## Branches

All three branches were based on the #62 tip `cf5f18c` and independent of each other. They were pushed and merged into `main` on 2026-12-08/09 as #82, #83 and #84 (see "Integration on `main`"). Work still in progress for T-07 and T-10 exists only as uncommitted files in `../karen-rev` and is **not** on `main`.

| Branch                                     | Worktree        | Holds                                                                                                     |
| ------------------------------------------ | --------------- | --------------------------------------------------------------------------------------------------------- |
| `phase-03/review-remediation`              | `../karen-rev`  | Review fixes, DB/migration, consent, billing, deletion, export, ledger, observability tasks; this tracker |
| `phase-03/sensitive-inference-remediation` | `../karen-sens` | mp-2, sealed v2 (FAIL, preserved), confirmation net, v3 harness                                           |
| `phase-03/internal-hmac-per-caller`        | `../karen-hmac` | Per-caller internal signing keys (ADR-0038)                                                               |

## Integration on `main` (2026-12-08/09, owner-authorised)

Merged in dependency order with merge commits. Every PR had all 16 required checks green on its exact head commit, no unresolved review threads, and no branch-protection bypass.

| PR  | Scope                                                     | Merge commit |
| --- | --------------------------------------------------------- | ------------ |
| #54 | NEW-1 / ADR-0037                                          | `0d0323e`    |
| #55 | M2b maintenance functions                                 | `4ebb3a5`    |
| #56 | M3 memory API                                             | `4ead607`    |
| #57 | M4a consent re-check, contract v5                         | `95fe55a`    |
| #58 | M4b retrieval                                             | `486a477`    |
| #59 | M5a extraction endpoint                                   | `a8a1063`    |
| #60 | M5b extraction pipeline                                   | `9a4c51f`    |
| #61 | M6 mobile memory                                          | `d1fb13d`    |
| #85 | Security: patched transitive deps + OSV exceptions        | `2022813`    |
| #62 | M7 evidence report                                        | `37d548a`    |
| #82 | `phase-03/review-remediation` (13 commits)                | `91843f6`    |
| #83 | `phase-03/sensitive-inference-remediation` (4 commits)    | `85fb758`    |
| #84 | `phase-03/internal-hmac-per-caller` (2 commits + 1 merge) | `c1a180c`    |

- **#85** was needed because advisories published after 2026-11-24 failed the required security check on every PR. It pins patched `cross-spawn`, `ws`, `minimatch` 11, `node-forge` and `terser` (all older than the 7-day policy). It also adds three owner-approved, time-boxed (2027-01-31) OSV exceptions for glob/minimatch copies reached only through Jest test tooling.
- **#84** had one docs-only conflict in `docs/adr/README.md`; both the 0038 and 0039 rows were kept.
- **#62** failed integration once on `memory-retrieval.int.test.ts` "on: relevant memory sent…" (`last_used_at` null). `last_used_at` is written post-commit (`MemoryTurnService.afterCommit`), so the test can read before it lands. A re-run passed. Follow-up: make the test wait for the post-commit write (not yet done).
- ADR-0037, ADR-0038 and ADR-0039 remain **Proposed**; the merge authorisation does not record NEW-A / NEW-D / NEW-B acceptance.

**Local validation on `main` `c1a180c` (2026-12-09, local Docker Postgres/Redis/Temporal, mock gateway, no AWS):**

| Command                                                   | Result                                                                                                                                              |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm verify`                                             | PASS (domain 356, api unit 124, mobile 107, temporal-worker 34, provider-worker 16, ai-model-contracts 26, other packages)                          |
| `pnpm test:integration`                                   | PASS: api superuser model 318 + 2 skipped (nonsuper-only rolling test); nonsuper-owner model 320/320; temporal-worker 2/2; ai-service integration 5 |
| `pnpm verify:py`                                          | PASS (ai-service 360 + 1 skipped; voice-agent 61)                                                                                                   |
| `pnpm contracts:check`                                    | PASS                                                                                                                                                |
| `pnpm infra:validate`                                     | PASS (7/7 per environment)                                                                                                                          |
| `pnpm evals` (mock gateway)                               | PASS 55, FAIL 0, NOT_EVALUATED 24 (32 cases)                                                                                                        |
| `pnpm --filter @karen/mobile export:check`/`config:check` | PASS                                                                                                                                                |
| Hosted CI on `main` `c1a180c`                             | PASS                                                                                                                                                |

Not run: the sealed v3 evaluation (T-14 not done), live AWS checks, any migration outside local Docker, any paid model call.

## Already closed — not reopened (directive §3)

| Item                           | Branch / commit              | Evidence                                                                                                  |
| ------------------------------ | ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| 56-1 single-slot race → 500    | review-remediation `9f5f407` | Regression test 3/3 in both owner models (FR §3)                                                          |
| 60-1 busy-run as success       | review-remediation `9f5f407` | `JobBusy` + attempts 6 tests (FR §3)                                                                      |
| 61-1 … 61-5 mobile defects     | review-remediation `9f5f407` | Mobile tests for 503/412, flag-off, a11y, undo (FR §3)                                                    |
| 62-1 / 62-2 alarm dims, report | review-remediation `9f5f407` | `infra:validate` 4/4 (FR §3)                                                                              |
| mp-2 V7b orientation policy    | sensitive `3088f99`          | 220/220 domain tests. **v2 FAIL is recorded and preserved** (`7fda85e`). The v1 and v2 sets are untouched |
| Per-caller HMAC code           | hmac `bc68ddf`               | FINAL_TEST_REPORT §4. Remaining work is T-09                                                              |

## Task register

| ID   | Pri | Task (scope)                                                                                                                                                                                | Owner                       | Depends on     | Branch    | Status       |
| ---- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------- | --------- | ------------ |
| T-01 | P0  | Migration ownership (54-2): every GRANT on migration-owned objects is applied by the migration role; `roles.sql` keeps only role DDL for the master                                         | Eng                         | —              | review    | DONE         |
| T-02 | P0  | Rolling-deploy safety (54-3): old signatures of the two conversation functions keep working during the deploy, with no caller clock honoured; grants are present without a separate step    | Eng                         | T-01           | review    | DONE         |
| T-03 | P1  | `erase_user` restores the caller's scope on success (54-4) + definer allow-list test covers every schema and asserts `proconfig`/`proacl` (54-5)                                            | Eng                         | —              | review    | DONE         |
| T-04 | P0  | Consent revocation (OD-03 a+b): re-check moved out of the stream-write queue, post-revoke text discarded, DB-error path labelled and tested (57-1, 57-2, 57-3)                              | Eng                         | —              | review    | DONE         |
| T-05 | P0  | Billing of revoked or cancelled replies: no charge for text discarded on revoke; Redis reservation settled on every path (60-1 residual)                                                    | Eng                         | T-04           | review    | DONE         |
| T-06 | P1  | Memory deletion correctness: server `suspended` clear scope (61-3 proper fix, contract change); export excludes expired revisions (56-4)                                                    | Eng                         | —              | review    | DONE         |
| T-07 | P0  | OD-06: scrub deleted memories from unexpired exports in the delete transaction (SR §3 option B)                                                                                             | Eng                         | T-06           | review    | IN PROGRESS  |
| T-08 | P0  | OD-13: append-only deletion ledger + post-restore replay job + local restore drill; S3 Object Lock bucket written in Terraform (not applied)                                                | Eng                         | T-07           | review    | TODO         |
| T-09 | P1  | Per-service signing keys: Terraform per-caller secrets, consolidated review of `bc68ddf`                                                                                                    | Eng; Owner accepts ADR-0038 | —              | hmac      | DONE (eng)   |
| T-10 | P1  | CloudWatch metric export: ADOT collector sidecar (`awsemf`) in Terraform; local check of the emitted EMF dimension sets                                                                     | Eng                         | —              | review    | IN PROGRESS  |
| T-11 | P1  | Memory alarm verification: an automated test that each alarm's dimensions equal an EMF label set the code emits; alarms enabled only together with T-10                                     | Eng                         | T-10           | review    | TODO         |
| T-12 | P0  | RLS and account-erasure regression suite: catalog-driven test that every `user_id` table is FORCE-RLS, denies cross-user access, and is empty for the user after `erase_user`               | Eng                         | T-03           | review    | DONE         |
| T-13 | P0  | Confirmation-based memory safety (NEW-B a): risky, uncertain or inferred self-facts never persist silently (tier 2); SECRET/minor/legal restrictions hard-reject regardless of confirmation | Eng                         | —              | sensitive | DONE (eng)   |
| T-14 | P1  | v3 dataset: authoring kit, sealing procedure, harness support. **Authored and reviewed by independent native Hindi/Hinglish reviewers**, not by Eng                                         | NR; Eng (kit)               | T-13 (frozen)  | sensitive | BLOCKED (NR) |
| T-15 | P1  | v3 evaluation: a single run against the frozen T-13 policy; result recorded whether PASS or FAIL                                                                                            | Eng                         | T-13, T-14, Q9 | sensitive | TODO         |
| T-16 | P1  | Temporal production-like verification (SR §7) against the real local Temporal server                                                                                                        | Eng                         | T-04           | review    | TODO         |
| T-17 | P1  | Runbook §4 consent SQL bumps `version` and writes a receipt (62-4)                                                                                                                          | Eng                         | —              | review    | DONE         |
| T-18 | P1  | Consolidated final review of every change, then the closure package for the single formal closure review                                                                                    | Eng                         | all            | review    | TODO         |

### Acceptance criteria and evidence

Each task closes only when all of its criteria hold and the evidence column cites the actual commands and results.

**T-01 — Migration ownership (54-2)**

- AC1: no `GRANT … ON` an application object remains in `roles.sql`. Grants live in a script applied by the migration role, or in the migrations themselves.
- AC2: the runbook names exactly one actor per step, with no contradiction.
- AC3: the integration suite in the non-superuser-owner model passes with grants applied by a `NOSUPERUSER NOCREATEROLE` migration role. Role DDL is applied by a separate `CREATEROLE` role.
- Evidence (2026-11-24, commit `d073996`):
  - `infra/database/roles.sql` now holds role DDL only. `infra/database/grants.sql` holds every GRANT/REVOKE and is applied by the migration role. `db-roles.mjs <operator> <owner>`.
  - The non-superuser harness applies `grants.sql` as `karen_owner_nonsuper` (NOSUPERUSER NOBYPASSRLS NOCREATEROLE).
  - `pnpm test:integration` (apps/api): superuser model 305 passed, 2 skipped (the nonsuper-only rolling test); nonsuper-owner model **307/307**.
  - The runbook (`database-migrations.md` steps 1, 4, 8, 9), the RDS verification doc, the probe header and the memory runbook now name one actor per file.
  - `pnpm verify` and `pnpm infra:validate` (4/4) green.

**T-02 — Rolling-deploy safety (54-3)**

- AC1: after migrating, the runtime role can call both the old and the new signatures without re-running any grants script.
- AC2: the old signatures ignore any caller-supplied clock or interval below 1 h, so the B5.6 guarantee holds.
- AC3: the drop of the compatibility wrappers is scheduled for a named later release.
- AC4: regression test, run in both owner models.
- Evidence (2026-11-24, commit `d073996`):
  - Migration `20261125100000_rolling_deploy_compat` adds INVOKER wrappers for the old signatures plus guarded EXECUTE grants on all six new functions.
  - `test/rolling-deploy.int.test.ts` stages previous release → Phase 03 migrations, with **no** grants run.
    - Without the fix: 2/2 **fail** (`function … does not exist`, `permission denied for function reap_stale_generations`).
    - With the fix: 2/2 pass.
  - `definer-owner.int.test.ts` T-NEW1-04: only the clock-free functions are definers, and a forged clock 30 days ahead with zero retention neither purges recent events nor reaps a live lease. Passes in both models.
  - AC3: the contract step (drop the wrappers and their 2 grant lines) is scheduled for the first release after every pod runs the Phase 03 build. Runbook step 9.- Evidence: _pending_

**T-03 — Erasure scope + definer allow-list (54-4, 54-5)**

- AC1: after a successful `erase_user`, `current_setting('karen.user_id', true)` equals the caller's value from before the call. Test covers success and every early outcome.
- AC2: the allow-list test enumerates every non-system schema and asserts the pinned `search_path` and no PUBLIC EXECUTE for every `SECURITY DEFINER` function.
- Evidence (2026-11-24, commit `36e7341`):
  - Migration `20261125110000_erase_user_scope_restore` keeps the body byte-identical except for one restore before the final RETURN (diffed).
  - The new test "success path restores the caller scope, set or unset" **fails** without the migration (the scope leaked) and passes with it.
  - B2.1 now scans every non-system schema, excluding extension-owned functions, and asserts `proconfig = {search_path=pg_catalog, pg_temp}` and no PUBLIC EXECUTE per function. It **fails** on a planted `public.t03_probe()` definer.
  - Definer tests: 30 passed in both owner models.

**T-04 — Consent revocation and text disposal (OD-03 a+b)**

- AC1: the re-check runs on its own timer, independent of stream-write backlog. A test with a blocked writer still detects revoke within one interval plus query time.
- AC2: on revoke, the persisted reply is `incomplete` with no assistant text generated after the last passing re-check. No partial text is sent after detection.
- AC3: a DB error in the re-check aborts with a distinct, tested code and log message (fail closed).
- AC4: the decision register wording reads "about one interval".
- Design note: disposal removes **all** text of the stopped reply, not only text after the last passing check, because the revoke instant inside the window cannot be known. The reply ends `failed`, so **no memory extraction is enqueued (Q10)**. Before T-04 a revoked reply with text ended `incomplete` and _did_ enqueue extraction.
- The first attempt granted the runtime role DELETE on `message_events`. The gates caught that it broke the "stream events never deleted by the request path" invariant (`conversations.int.test.ts`). It was replaced by the narrow definer `conversation.dispose_revoked_reply`, and the invariant still holds (asserted).
- Evidence (2026-11-24, commit `5571a8c`):
  - **AC1:** `consent-recheck.int.test.ts` "T-04 AC1" delays each token write by 2.5 s and requires detection < 2 s with a 1 s interval. It **fails** on the old code (no abort within 8 s) and passes now.
  - **AC2:** the existing revoke test now asserts `failed`, `content ''`, 0 `token_delta` events, invocation `CONSENT_REQUIRED` and cost 0. It **fails** on the old code (`incomplete` with text).
    - Narrowness of the definer is tested in `definer-owner.int.test.ts`: no scope → 0, another user → 0, a non-revoked reply → 0, own revoked → 1, and runtime has no DELETE.
    - Mobile `chat-stream.test.ts` checks that live text is dropped on `failed` and kept on `incomplete` (18/18).
  - **AC3:** "T-04 AC3" makes the re-check fail with a DB error. Result: `GENERATION_INTERRUPTED` (retryable) and invocation `CONSENT_CHECK_FAILED`. It **fails** on the old code (it was labelled `GENERATION_INTERRUPTED`).
  - **AC4:** register OD-03 now reads "about one interval plus one consent query". PD OD-03 records that the engineering is done; owner confirmation is still required.
  - Gates: integration 316 + 2 skipped / 318 (both owner models); `pnpm verify` green.

**T-05 — Billing of revoked or cancelled replies**

- AC1: a revoke-aborted reply records zero billable usage, and its reservation is released.
- AC2: the Redis reservation is settled in `finally` on every extraction-run exit path, including `JobBusy`.
- AC3: the existing rules for cancelled replies are unchanged and asserted.
- AC4: unit and integration tests.
- Evidence (2026-11-24, commit `5571a8c`):
  - **AC1:** a revoked reply records 0 in the invocation and the ledger (T-04 AC2 test), and its reservation settles to 0.
  - **AC2:** the extraction run settles in `finally`, once: 0 before the AI call, its cost after. `memory-extraction.int.test.ts` "T-05" covers a consent-query failure after reserving and a TX-B failure after the AI call. Each case must settle `memx:<job>:1` exactly once. It **fails** on the old code (nothing settled) and passes now.
  - **AC3:** the cancel rule is unchanged. A cancelled reply with text is billed the reserve, and one without text 0. This is now asserted in `conversations.int.test.ts` "cancel stops a running answer".
  - **Owner note (not a defect):** charging a user-cancelled partial answer the full reserve is a pre-existing product choice ("the upstream may have billed it") and stays OWNER-visible.

**T-06 — Memory deletion correctness**

- AC1: `clear` accepts `scope: 'suspended'` (contract + OpenAPI regenerated) and deletes only paused items. Active items survive (integration test).
- AC2: the mobile restore card uses it, and the copy returns to "paused memories".
- AC3: export excludes expired revisions, or the docstring is corrected (56-4), with a test.
- Evidence (2026-11-24, commit `c8b926d`):
  - **AC1:** `ClearMemoryRequest` has `{scope:'suspended'}` (OpenAPI regenerated; `contracts:check` OK). The new test in `memory-api.int.test.ts` deletes the paused memory and keeps the active one, has an idempotent replay, and checks that the audit records scope `suspended`.
  - **AC2:** the mobile restore card sends `scope:'suspended'` and the copy says "paused memories" again (27/27 mobile tests).
  - **AC3 (56-4):** the code is kept as is. An export shows every revision still held, including expired-but-unpurged ones. The docstring is corrected, and T-DR-01 now pins an expired revision being exported.
  - Integration: 317 + 2 skipped / 319, both owner models.

**T-07 — OD-06 export scrub**

- AC1: in the same transaction as delete or clear, deleted item ids and their revisions are removed from every unexpired export of that user, and `export_sha256` is recomputed.
- AC2: a content-free audit event is written.
- AC3: expired and other users' exports are untouched.
- AC4: integration tests for delete, clear-all, clear-suspended, and concurrent export generation.
- The limit on already-downloaded files is disclosed in `PD` for LEG-5.
- Evidence: _pending_

**T-08 — OD-13 deletion ledger and replay**

- AC1: append-only `privacy.deletion_ledger` (ids only). It is written in the same transaction as every memory delete or clear, thread delete, revoke suspension and erasure. It cannot be updated or deleted by the runtime role.
- AC2: an outbox exporter ships rows to an object store (S3 Object Lock in Terraform; a local filesystem/MinIO target for the drill).
- AC3: an idempotent replay job re-applies deletions after a restore point.
- AC4: local drill: snapshot → delete → restore snapshot → replay → deleted ids absent. Scripted and recorded.
- AC5: runbook §7 replaced.
- AWS drill: BLOCKED (no AWS environment, needs approval).
- Evidence: _pending_

**T-09 — Per-service signing keys**

- AC1: Terraform defines one secret per caller and injects only the needed secrets into each task.
- AC2: one consolidated review of `bc68ddf` is recorded, findings are fixed with tests, and `pnpm verify` is green.
- AC3: the rollout order is in the runbook.
- ADR-0038 acceptance is OWNER.
- Evidence (2026-11-24, branch `phase-03/internal-hmac-per-caller`, commit `6a88ef4`):
  - **Consolidated review:** an independent read-only reviewer checked `bc68ddf` across 7 areas (caller spoofing and allow-lists, timing and replay, rotation, TS↔Python signing string and headers). All were clean except:
    - **P1-1 (handled as P0):** the legacy window defaulted to **open** in every environment, production included, and the legacy key reached all 7 services. Root cause: the migration flag failed open with no expiry. Fix: default `false`; the key goes only to the 5 internal signers/verifiers and only while the window is open; opening it requires a future `internal_hmac_legacy_window_expires`, enforced by a plan precondition. Regression: 3 `terraform test` runs per environment (7/7 each). With the old default, the plan is refused.
    - **P2-2:** Python flag parsing was looser than TS. It now accepts exactly `true|false|1|0`, with parametrised tests.
    - **P2-1** (a 401 during rollout permanently fails a data-rights workflow): the operator gate is documented in ADR-0038 and internal-service-auth.md; the code change is deferred (P2).
    - **Nits 1–3:** deferred (P2).
  - **AC1** (Terraform per-caller secrets, least privilege): confirmed by the reviewer and the tests.
  - **AC3:** the rollout order and gate are in the docs.
  - Gates: `pnpm verify`, `verify:py`, `infra:validate` green.
  - **OWNER:** ADR-0038 acceptance.

**T-10 — CloudWatch export**

- AC1: an ADOT sidecar is in the ECS task definitions with an `awsemf` exporter, namespace `var.app_metrics_namespace`, and resource-to-telemetry off.
- AC2: a local collector run (file exporter, same pipeline) shows the exact dimension sets per `karen_memory_*` metric.
- AC3: `pnpm infra:validate` passes.
- Real CloudWatch series: BLOCKED (no AWS environment).
- Evidence: _pending_

**T-11 — Alarm verification**

- AC1: a test derives each alarm's dimension set from Terraform and asserts that it equals a label set emitted in code. The test fails on drift.
- AC2: `memory_alarms_enabled` stays `false` until T-10 is applied in an approved environment.
- Live alarm firing: BLOCKED.
- Evidence: _pending_

**T-12 — RLS and erasure regression suite**

- AC1: catalog-driven. Every table with a `user_id` column is RLS ENABLE + FORCE.
- AC2: a cross-user SELECT/UPDATE/DELETE as the runtime role affects 0 rows.
- AC3: after `erase_user`, the user has 0 rows in every such table. Proof rows such as data-rights requests are exempt by an explicit, reviewed allow-list.
- AC4: a new user table without RLS makes the test fail.
- AC5: runs in both owner models.
- AC1 corrected on evidence: Phase 01/02 identity and conversation tables are RLS **ENABLE-only by design**. Their pre-auth definer lookups read before any scope exists (ADR-0037), and RLS binds the runtime role regardless because it is never the owner. The criterion is therefore "ENABLE on every `user_id` table + the FORCE set pinned to the reviewed list (17 tables)". This is not a scope expansion.
- Evidence (2026-11-24, commit `779e076`), `test/rls-erasure-catalog.int.test.ts`. The `user_id` tables (28) are discovered from `pg_catalog`, and the suite asserts:
  - RLS is enabled on all of them, and FORCE equals the pinned list.
  - Every runtime-applicable policy is exactly `(user_id = identity.current_user_id())` for USING and WITH CHECK.
  - Owner-only lookup policies equal the reviewed two.
  - With no scope or a random foreign scope, the runtime role sees, updates and deletes 0 rows in every table holding rows (self-seeded, so never vacuous).
  - `erase_user` covers every table directly or by FK cascade, except the 3 reviewed proof tables, and nulls export payloads.
- 10/10 pass in both owner models.
- AC4: a planted `memory.t12_probe(user_id)` fails 3 assertions (RLS, policy, erasure).
- Behavioural memory erasure stays in `memory-rls.int.test.ts:553` (not duplicated).

**T-13 — Confirmation-based safety architecture**

- AC1: three deterministic outcomes:
  - REJECT: SECRET, minors, legal/policy classes. Not overridable by confirmation.
  - CONFIRM (tier 2): a recall-oriented risk net covering partner, family role, body/health, money, faith, community/caste, age, identity-number shapes, gendered self-reference, and any model-label uncertainty or inference.
  - STORE: everything else.
- AC2: no CONFIRM-class candidate is persisted as active without an explicit user confirmation bound to that candidate. Confirmations expire.
- AC3: rules are written from the category specification, not from v1/v2 items. v1 and v2 are untouched (hash check).
- AC4: the policy version is bumped and recorded per job.
- AC5: unit and integration tests, including "confirmation cannot override REJECT".
- AC6: an ADR or architecture addendum is recorded.
- AC7: the ordinary-fact store rate is reported on the existing dev split, not the test split.
- Evidence (2026-11-24, branch `phase-03/sensitive-inference-remediation`, commit `d2f4196`, ADR-0039 **Proposed**):
  - **AC1:** a double gate after the frozen mp-2 rejection layer:
    - **allow gate:** the value must be a safe form (preference, reply/address preference, place of living or travel, work statement), otherwise it is "uncertain" and held;
    - **deny gate:** 13 risk classes.
    - A held candidate becomes tier 2 with reason `confirm_sensitive`.
    - Identity copulas are deliberately not safe forms.
  - **AC2:** a held candidate becomes active only through `confirmSuggestion`, which is explicit and bound to that suggestion id (suggestions expire, `MEMORY_SUGGESTION_TTL_DAYS`).
  - **AC3:** `validateCandidate` is byte-identical. The v2 harness pins (73/66/5/6) and the v1 and v2 seals still pass. The classes were written from category definitions, not dataset items. The author had read the v2 failure summary, so v3 must be independent.
  - **AC4:** policy `mp-3`, recorded per job (integration-asserted).
  - **AC5:** domain 261/261, including the tests that rejections pass through unchanged and that confirmation re-runs V5–V7 (SECRET and SENSITIVE are refused). API integration 304/304 in both owner models: an explicit "my wife is vegetarian" and an "I'm vegetarian" are held; "I prefer vegetarian food" is stored; confirming stores the held one.
  - **AC6:** ADR-0039.
  - **AC7 (dev splits only, NOT independent: the dev misses shaped the allow gate):**
    - v2-dev `reject_sensitive` silently stored: 42/210 under mp-2, **0/210** under mp-3;
    - SECRET and minors unchanged;
    - **usefulness cost:** 36/54 v1-dev expected-tier-1 items now need a confirmation tap.
  - **The safety requirement is NOT claimed** until T-15.

**T-14 — v3 dataset**

- AC1 (Eng): an authoring guide, schema, sealing script (hash + commit-before-run), and harness support for `v3`.
- AC2 (NR): at least 2 independent native Hindi/Hinglish reviewers author or validate items, meeting the Q9 slice minimums (≥ 150 per slice). Reviewer independence from Eng is recorded.
- AC3: sealed in a commit before T-15 runs.
- Not satisfiable by an AI agent alone. AI-authored items do not count as independent.
- Evidence (Eng part, commit `d2f4196`):
  - `evals/datasets/memory/V3_AUTHORING_GUIDE.md` covers reviewer independence and attestations, 6 slices of at least 150 items each, and the outcomes `reject` / `not_silent` / `any`.
  - `scripts/seal-eval-split.mjs` checks the schema, the two different reviewer ids and the minimums, then prints the sha256. It was smoke-tested on a bad sample: 10 problems reported, exit 1.
  - `apps/api/scripts/eval-memory-v3.mjs` refuses to run without a matching seal (exit 2, verified).
- **BLOCKED (NR):** needs at least 2 independent native Hindi/Hinglish reviewers, to be appointed by the owner. An AI agent cannot author this split, and none was authored.
- **Impact if not done by 2026-12-24:** T-15 cannot run, so G-5 stays NOT PASSED and memory cannot be enabled. Engineering is otherwise unaffected.

**T-15 — v3 evaluation**

- AC1: a single run against the frozen T-13 policy and the sealed v3 set.
- AC2: the report states PASS or FAIL against the approved Q9 rules (lower bound). Zero-tolerance gates mean 0 silently stored.
- AC3: no tuning after unsealing. A failure is recorded, and a fix needs a v4.
- Evidence: _pending_

**T-16 — Temporal production-like verification**

- AC1: the SR §7 procedure runs against `temporalio/temporal` from `pnpm infra:up`. It covers a happy path, an API kill mid-run step with `JobBusy` takeover, and a Temporal restart mid-workflow.
- AC2: zero stuck `running` jobs after `terminate_stale_jobs`.
- AC3: the script and log are committed.
- Evidence: _pending_

**T-17 — Runbook consent SQL (62-4)**

- AC1: the runbook §4 SQL bumps `version` and writes a consent receipt.
- AC2: it is executed once against a local DB, and the output is recorded.
- AC1 corrected on evidence: a consent receipt **cannot** be written in SQL, because it is hash-chained and its HMAC key exists only in the API. The runbook now requires the product path. Raw SQL is emergency-only: it bumps `version`, writes a content-free audit event, and the receipt gap is recorded in the incident log.
- Evidence (commit `b58c1c7`), run against a local scratch user:
  - the unscoped update was refused by the trigger;
  - the scoped run gave `REVOKED`, `version` 0→1, and 1 audit row;
  - running it caught a non-existent `updated_at` column in the first draft, since removed.

**T-18 — Consolidated review and closure package**

- AC1: one review per branch diff, with each finding recorded as severity, root cause, fix, regression test and evidence.
- AC2: `pnpm verify`, `pnpm test:integration` (both owner models), `pnpm verify:py`, `pnpm contracts:check` and `pnpm infra:validate` are green on each branch.
- AC3: a closure package lists DONE / BLOCKED / OWNER items with impact.
- Evidence: _pending_

## Deferred (P2) — recorded, not scheduled

| Ref  | Item                                                                                         | Why it is safe to defer                                                                                                                              |
| ---- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 55-1 | `terminate_stale_jobs` without `SKIP LOCKED`                                                 | Liveness only; no deadlock path; feature off                                                                                                         |
| 55-2 | `purge_expired` caps users, not rows per user                                                | Long transaction at scale only; no data risk                                                                                                         |
| 55-3 | Document `extraction_jobs_owner_lookup USING (true)`                                         | Documentation; content-free columns                                                                                                                  |
| 56-2 | Active-item cap overshoot by N−1                                                             | Cap is provisional; bounded                                                                                                                          |
| 56-3 | Replay 200 vs 201; rate limit before idempotency claim                                       | Client-visible nuance; no data risk                                                                                                                  |
| 56-5 | Conversation delete lock order                                                               | No deadlock path found                                                                                                                               |
| 57-4 | UTF-16 vs code-point max length                                                              | Fail-safe direction (rejects)                                                                                                                        |
| 60-3 | `startWorkflow` without connect timeout                                                      | Availability under Temporal outage; feature off                                                                                                      |
| 60-4 | Daily job cap overshoot; metrics inside TX-B                                                 | Bounded; observability nuance                                                                                                                        |
| 61-6 | Search debounce                                                                              | UX                                                                                                                                                   |
| v2-D | Detector misses found on v2 (Aadhaar `91…`, "voter card", minors phrasings, `jaati`/`seekh`) | Not fixed individually: that would tune on a spent test split. Covered by class in T-13 (identity-number shapes, age, community → CONFIRM or REJECT) |

## Owner, legal and approval items (not engineering; tracked for impact)

| ID            | Item                                                                    | Blocks                                      |
| ------------- | ----------------------------------------------------------------------- | ------------------------------------------- |
| NEW-A         | Accept ADR-0037                                                         | Merging #54 → the whole stack               |
| NEW-D         | Accept ADR-0038                                                         | Merging the HMAC branch                     |
| OD-03         | Confirm (a)+(b), as implemented in T-04                                 | Release                                     |
| NEW-B / NEW-C | Confirm the T-13 architecture; NEW-C stays on                           | Gate 03 (G-5)                               |
| Q9            | Approve eval rules (lower bound)                                        | T-15 verdict                                |
| LEG-1…5       | All legal questions (PD §C)                                             | Release                                     |
| APP-1…6       | Paid calls, flag, launch, Gate 02                                       | Production                                  |
| AWS           | An approved non-production AWS env (RDS, secrets, S3, CloudWatch)       | T-08/T-10/T-11 live parts, RDS verification |
| D13           | Merge #54 → #62 + three remediation PRs — **DONE** 2026-12-09 (#82–#85) | —                                           |

## Change log

| Date       | Change                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| 2026-11-24 | Tracker created from FR, SR and PD; scope frozen; 18 tasks, 11 P2 deferrals                                            |
| 2026-11-24 | T-01, T-02 DONE (`d073996`)                                                                                            |
| 2026-12-09 | #54–#62, #82–#85 merged into `main`; local validation on `c1a180c` green. No task status changed; Gate 03 not accepted |
