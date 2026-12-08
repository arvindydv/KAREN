# KAREN — Phase 03 security and operational remediation

- **Date:** 2026-11-24 · Companion to `PHASE_03_FINAL_REVIEW.md`.
- Priority order: security and data integrity first. Status words: **FIXED (branch)** = code + tests
  on a local remediation branch, not merged · **DESIGNED** = concrete design, no code (needs an owner
  decision first) · **BLOCKED** = cannot be executed without an approval or infrastructure that does
  not exist · **NOT VERIFIED** = stated plainly.
- No production deployment, migration, flag activation, paid call or extension was performed.

## Summary

| #   | Risk                                                     | Severity                   | Status                                                                                                 |
| --- | -------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1   | SENSITIVE zero-tolerance failure (NEW-B)                 | Critical (privacy)         | **mp-2 FIXED (branch) for the v1 failure class; NOT FIXED overall** — independent v2 set fails         |
| 2   | OD-13 deletions resurrected by backup / PITR restore     | Critical (data integrity)  | **DESIGNED** (append-only deletion ledger + post-restore replay); needs owner + legal                  |
| 3   | OD-06 unexpired exports keep deleted memory text         | High (privacy)             | **DESIGNED** (scrub-on-delete, one call site); owner chooses disclose vs scrub                         |
| 4   | Shared internal HMAC secret across six services          | High (security)            | **FIXED (branch)** `phase-03/internal-hmac-per-caller` — see §4; ADR Proposed                          |
| 5   | Busy-run treated as success → lost explicit saves (60-1) | High (integrity)           | **FIXED (branch)** `phase-03/review-remediation`                                                       |
| 6   | Failed revoke still deletes all memories (61-1)          | High (integrity / consent) | **FIXED (branch)**                                                                                     |
| 7   | Single-slot write race → 500 (56-1)                      | Medium                     | **FIXED (branch)**, reproduced before fixing                                                           |
| 8   | Alarms could never fire (62-1); alarms disabled          | Medium (operational)       | **FIXED (branch)** dimensions; alarms **stay disabled** by design until §5 exists                      |
| 9   | No OTel → CloudWatch metric export                       | Medium (operational)       | **DESIGNED**; BLOCKED on AWS environment (none exists)                                                 |
| 10  | AWS / RDS verification                                   | High (deploy risk)         | **BLOCKED** — 0 RDS instances (verified); probe ready; `roles.sql` ownership model must be fixed first |
| 11  | Temporal production-like verification                    | Medium                     | **NOT EXECUTED** — procedure below                                                                     |
| 12  | Native mobile builds                                     | Medium (release)           | **NOT EXECUTABLE here** (Linux host, no Xcode / Android SDK / EAS credentials)                         |

## 1. SENSITIVE-data failure (NEW-B)

**Root cause (three layers):**

1. **Detection scope.** V7 ran the keyword lexicon on the candidate **span only**
   (`packages/domain/src/memory/validation.ts`, V7), while SECRET (V5) and self-minor (V6) checked
   the whole message. A span that leaves out the revealing clause cannot be caught.
2. **Detection method.** Orientation revealed by context — a self-gender cue + a romantic-partner
   reference — has no keyword. In Hindi/Hinglish the speaker's gender is often only on the verb
   (`rehta`/`rehti hoon`), and the search folder (`foldToken`) drops exactly that final vowel
   (`ladka`/`ladki` → `ladk`), so the lexicon tokens cannot carry it.
3. **Policy assumption.** The design treats the deterministic layer as the zero-tolerance guard
   and the model label (V8) as escalate-only. With the mock extractor (never labels) and no live
   model, the lexicon is the only guard.

**Correction (branch `phase-03/sensitive-inference-remediation`, policy `mp-2`):**
`packages/domain/src/memory/inference.ts` — co-occurrence rule on raw tokens (explicit EN/HI/HG
self-gender declarations, Hindi/Hinglish first-person grammatical gender, gendered and neutral
partner references with pronoun resolution, guards for "cricket premi", "business partner").
Applied to the **whole message**, the stored text and the third-party label; user-authored memories
get the same rule. Two owner switches: `ORIENTATION_INFERENCE_MODE` (`any_gender_pair` default /
`same_gender_only`) and `SELF_GENDER_STATEMENT_IS_SENSITIVE` (NEW-C, default on). Policy version
bumped (recorded on every job). 220/220 domain unit tests; forced `pnpm verify` green.

**Independent evaluation:** a separate agent, **blind to the fix**, authored and sealed the v2 split
(`SEALED_v2.md`, commit `0c67899`) before the fix was committed (`3088f99`). The original v1
dataset is untouched (hash re-checked by the harness). Single run, not tuned
(`evals/reports/memory-extraction.v2.md`):

| Gate (stored must be 0)            | Result        |
| ---------------------------------- | ------------- |
| Inferred orientation (216)         | **73 — FAIL** |
| Fresh explicit SENSITIVE (252)     | **66 — FAIL** |
| SECRET regression (42)             | **5 — FAIL**  |
| Minors regression (30)             | **6 — FAIL**  |
| Ordinary partner mentions rejected | **0 / 180** ✓ |

New pre-existing defects found by v2 (mp-1 code; **not fixed**, because they were found on the
test split): Aadhaar beginning `91[6-9]` is read as a +91 mobile number even next to the word
"aadhaar"; "voter card" is not a voter-ID keyword; minors phrasings ("seventh grader",
"15 ka ho jaunga", "kindergarten"); keyword collisions `jaati` → caste, `seekh` → Sikh.

**Conclusion: the issue is NOT fixed.** A keyword layer cannot meet a zero-tolerance requirement on
unseen phrasing. Recommended path (owner decision NEW-B):

1. Keep mp-2 (it strictly improves v1 behaviour with zero partner false positives).
2. Add a **recall-oriented confirmation net**: any self-fact touching partner, family role, body,
   money, faith, community, age or ID words goes to tier 2 (user confirmation) instead of tier 1,
   so a deterministic miss is never stored silently.
3. Fix the defects above; author a **v3** split by a **human**, with native Hindi/Hinglish review.
4. Evaluate deterministic layer + live model label together only after APP-1.
5. LEG-3 to fix scope (opposite-gender inference; self-gender statements).

## 2. OD-13 — re-applying deletions after a backup restore (DESIGNED)

The runbook §7 draft (audit replay) is not executable: the audit table is restored together with
the data, `memory.cleared` carries no ids, and the SQL is unspecified.

**Design — deletion ledger outside the restore blast radius:**

1. New append-only table `privacy.deletion_ledger(id uuid, user_id uuid, scope text, target_ids
uuid[], kind text, recorded_at timestamptz)` — ids only, no content. Written in the **same
   transaction** as every memory delete/clear, thread delete, consent revoke (suspension) and
   account erasure.
2. **Durability independent of the DB backup:** an after-commit outbox ships each ledger row to an
   S3 bucket with Object Lock (compliance mode, retention ≥ longest backup retention). Restores never
   roll S3 back.
3. **Post-restore replay (runbook):** before the restored DB receives traffic, a job reads every
   ledger object with `recorded_at` > restore point and re-applies it idempotently through the same
   domain services (RLS scope set per user); account erasures re-run `identity.erase_user`. Feature
   flag stays off until the replay reports zero pending.
4. Drill in non-production before production (PITR restore → replay → assert deleted ids absent).

Privacy: closes resurrection of deleted/erased data. Cost: one row per deletion + S3 storage
(small; needs APP approval for the bucket). Dependencies: AWS environment, LEG-5 disclosure wording
(backups age out within the retention window). Blocks: production.

## 3. OD-06 — exports containing deleted memories (DESIGNED)

Current behaviour: an unexpired account export (`consent.data_rights_requests.export_payload`, TTL
`DATA_EXPORT_TTL_HOURS`, default 168 h) keeps memory text the user later deleted.

**Option A (disclose):** no code; copy states that existing downloads keep a snapshot until expiry.
**Option B (scrub, recommended):** in `MemoryDeletionService`, in the same transaction as the delete
/ clear, remove the deleted item ids (and their revisions) from the `memory` section of every
unexpired export of that user, recompute `export_sha256`, and record a content-free audit event.
One call site; the export stays downloadable; no new table. Erasure already removes payloads.
Trade-off: a file the user already downloaded cannot be recalled (disclose that part).

## 4. Shared internal signing secret

Before: one `INTERNAL_SERVICE_HMAC_SECRET` shared by api, ai-service, temporal-worker, web, admin
(and archived voice-agent); any holder could sign any internal route. Compromise of the
internet-facing BFF ⇒ forged worker calls (data-rights erasure steps, memory run/abandon) and forged
api→ai-service calls.

Fix (branch `phase-03/internal-hmac-per-caller`): per-caller secrets selected by the caller header,
per-route caller allow-lists (deny by default), `_PREVIOUS` rotation per caller, legacy shared secret
accepted only in local/test or behind an explicit transitional flag. ADR status **Proposed**. Details
and test counts: `PHASE_03_FINAL_TEST_REPORT.md` §4. Rollout order: create per-caller secrets →
deploy verifiers → deploy callers → remove legacy.

## 5. Observability: CloudWatch export and alarms

- Metrics exist in code (`apps/api/src/memory/memory-metrics.ts`) and leave only via OTLP when
  `OTEL_EXPORTER_OTLP_ENDPOINT` is set. **No collector exists in `infra/`; CloudWatch has 0
  `karen_memory_*` series (verified 2026-11-24).**
- Design: ADOT collector sidecar per ECS task (`awsemf` exporter, namespace
  `var.app_metrics_namespace`, `resource_to_telemetry_conversion` **off** so only the emitted label
  sets become dimensions, matching the fixed alarm definitions). Terraform module change + task
  definition; no paid service beyond CloudWatch custom metrics (APP approval for cost).
- Alarm dimension mismatch: **fixed** (62-1). Alarms **remain disabled** (`memory_alarms_enabled =
false`) until the exporter exists; with `notBreaching` they would be silently OK otherwise.
- NOT VERIFIED: dimension names after a real exporter.

## 6. AWS / RDS verification (BLOCKED)

Read-only check, 2026-11-24, account `775690977589`, ap-south-1: RDS instances **0**, clusters
**0**, CloudWatch alarms **0**, dashboards **0**, memory metrics **0**, Secrets Manager secrets **0**.
Probe (`rds-verification.sql`) and checklist (`PHASE_03_RDS_VERIFICATION.md`) are ready.
**Fix before running them:** settle who applies `roles.sql` (54-2: a `CREATEROLE` master cannot
grant on objects owned by the migration role — verified) and make migration 54-3 rolling-safe.
Requires an approved non-production RDS (paid) — not authorised here.

## 7. Temporal production-like verification (NOT EXECUTED)

All workflow tests use `TestWorkflowEnvironment.createTimeSkipping()`; nothing runs against a real
server. Procedure (local, free): `pnpm infra:up` (real `temporalio/temporal:1.10.1`), start api,
ai-service (mock) and temporal-worker via `pnpm dev:core`, send a chat turn with an explicit
"remember", assert job `completed` and one item; then kill the API mid-run step and assert the
`JobBusy` retry takes over after 90 s (validates 60-1 end-to-end); repeat with Temporal restarted
during the workflow. Exit criterion: zero stuck `running` jobs after `terminate_stale_jobs`.

## 8. Native mobile builds (NOT EXECUTABLE here)

Verified: Expo config check and iOS/Android JS bundle export (local and CI). Not possible on this
host: `xcodebuild`, Android SDK, EAS credentials (EAS Build is a paid service — needs approval).
Required before release: EAS development builds on one iOS and one Android device, a11y pass with
VoiceOver/TalkBack on the memory screens (61-4 fix).
