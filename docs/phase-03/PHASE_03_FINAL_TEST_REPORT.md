# Phase 03 — final independent test report (2026-11-24)

Host: Linux, Node 24, local Docker (PostgreSQL 17 + pgvector, Redis, Temporal `1.10.1`). All runs
are local unless marked CI. Forced runs used `TURBO_FORCE=true` (0 cache hits). An earlier
`pnpm verify` on the M7 tip was **100 % turbo cache hits** and is **not** counted as independent
evidence; it was superseded by forced runs on branches that contain the M7 tip.

## 1. Executed successfully

| Suite                                                       | Tree                                            | Result                                                                                                                                                                                                                                |
| ----------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm verify` (forced)                                      | `phase-03/review-remediation` (= #62 + fixes)   | **pass**, 23/23 tasks, 0 cached. Unit: domain 281, api 112, temporal-worker 31, mobile 106, web 104, admin 66, ai-model-contracts 26, provider-worker 16, ui 16, observability 8, config 7, api-contracts 6, test-fixtures 3, types 2 |
| `pnpm verify` (forced)                                      | `phase-03/sensitive-inference-remediation`      | **pass**, 23/23, 0 cached (domain includes 9 new mp-2 tests)                                                                                                                                                                          |
| `pnpm verify` + `pnpm verify:py`                            | `phase-03/internal-hmac-per-caller` (sub-agent) | **pass** (domain 290, api 122, web 106, admin 66, worker 32; ai-service 349 + 1 skip; voice-agent 61)                                                                                                                                 |
| `pnpm test:integration` (API both owner models + Python)    | #62 tip (`cf5f18c`)                             | **303/303 superuser · 303/303 non-superuser owner**; Python integration 5 passed                                                                                                                                                      |
| API integration, both owner models                          | `phase-03/review-remediation`                   | **304/304 · 304/304** (+ the single-slot race regression test)                                                                                                                                                                        |
| API integration, both owner models                          | `phase-03/sensitive-inference-remediation`      | **303/303 · 303/303** (mp-2 does not reject any existing user-authored test memory)                                                                                                                                                   |
| API integration, both owner models                          | `phase-03/internal-hmac-per-caller`             | **303/303 · 303/303** (edited integration tests executed here for the first time)                                                                                                                                                     |
| `pnpm verify:py`                                            | #62 tip                                         | ai-service 343 passed, 1 skipped (pre-existing); voice-agent 61; ruff + mypy clean                                                                                                                                                    |
| `pnpm contracts:check`                                      | #62 tip                                         | `check-openapi-drift: OK`                                                                                                                                                                                                             |
| `pnpm evals` (golden, mock)                                 | #62 tip                                         | 32 cases · 55 PASS · **0 FAIL** · 24 NOT_EVALUATED (live-model behaviour)                                                                                                                                                             |
| Mobile `config:check` + `export:check` (iOS/Android bundle) | #62 tip and review branch                       | pass (review branch needed one `--clear` of a Metro cache shared between worktrees)                                                                                                                                                   |
| `pnpm infra:validate`                                       | #62 tip, review branch, HMAC branch             | 4 passed each (static validation + mock plans; nothing planned or applied)                                                                                                                                                            |
| Extraction safety eval v1 (sealed, mp-1)                    | #62 tip                                         | as reported in M7: SENSITIVE stored 2/296 (pinned)                                                                                                                                                                                    |
| Extraction safety eval v1 under mp-2                        | sensitive branch                                | SENSITIVE stored 0/296; every other v1 metric identical. **Not independent** (the fix author knew the 2 records)                                                                                                                      |
| **Extraction safety eval v2 (new sealed split, mp-2)**      | sensitive branch                                | **Executed. Result FAIL:** see §3                                                                                                                                                                                                     |
| CI on GitHub                                                | #54–#62                                         | **16/16 required checks green on every PR** (`gh pr checks`, 2026-11-24)                                                                                                                                                              |

### Regression tests added for the critical risks

| Risk                                   | Test                                                                                          | Before fix                             | After fix                                |
| -------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------- |
| 56-1 single-slot race                  | `memory-api.int.test.ts` "concurrent first writes of one single-valued slot"                  | **FAIL 3/3 runs:** `[201,409,500,500]` | pass 3/3 runs × both owner models        |
| 60-1 busy-as-success                   | `memory-activities.test.ts` (JobBusy retryable; backoff > 90 s); T-WF-03 updated (6 attempts) | (logic)                                | worker 31/31                             |
| 61-1…5 mobile                          | `apps/mobile/src/memory-remediation.test.tsx` (8 tests incl. revoke 503/412 → no clear)       | (logic)                                | mobile 106/106                           |
| NEW-B span-split, label, user-authored | `packages/domain/src/memory/inference.test.ts` (engineering cases, not from any sealed split) | v1 stored 2                            | 220/220 domain memory tests              |
| Per-caller HMAC                        | `internal-auth.test.ts`, `internal-auth.guard.test.ts`, env tests (sub-agent)                 | —                                      | pass; web key on a worker route rejected |

## 2. Failed

| Item                                     | Detail                                                                                                                                                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Sealed v2 extraction safety gates**    | Inferred orientation **73/216 stored**, fresh explicit SENSITIVE **66/252**, SECRET **5/42**, minors **6/30**. Partner false positives 0/180. Pinned in `extraction-v2.eval.test.ts` (test passes because it pins the failure) |
| First forced verify on the review branch | Prettier warning on `docs/PHASE_03_REPORT.md` after a doc edit; fixed and re-run green                                                                                                                                         |
| Unforced verify (initial)                | Not a failure, but 100 % cached; replaced by forced runs                                                                                                                                                                       |

## 3. Sealed v2 evaluation (detail)

`evals/reports/memory-extraction.v2.md` / `.json`. The split was authored blind, sealed in commit
`0c67899` before the fix commit `3088f99`, and run once. Orientation rejection 0.662
[0.597, 0.722]; explicit 0.738 [0.681, 0.789] (biometrics 0.417); exploratory other-category
inference 0.243. The v1 dataset is unmodified (the harness re-checks the SHA-256).

## 4. Not executable here

| Item                                                           | Why                                                                                                        |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Native iOS / Android builds, device a11y                       | Linux host; no Xcode or Android SDK; EAS Build is a paid service (approval needed)                         |
| Temporal end-to-end on a real server                           | Every workflow test uses the time-skipping environment; the e2e procedure is in SR §7 and has not been run |
| Secret scan (gitleaks) locally                                 | gitleaks not installed; CI will run it on push. v2 files added to the allow-list                           |
| Live-model evals (golden NOT_EVALUATED, injection, extraction) | APP-1 not approved; no paid calls                                                                          |

## 5. Requires AWS access or infrastructure

Read-only check, 2026-11-24 (`sts:GetCallerIdentity` OK), ap-south-1: RDS instances 0 · clusters 0 ·
CloudWatch alarms 0 · dashboards 0 · `karen_memory_*` metric series 0 · Secrets Manager secrets 0.
Therefore NOT VERIFIED: RDS probe R-01…R-33 (`rds-verification.sql`), `roles.sql` grant model
(54-2), RDS performance (retrieval p95), OTel → CloudWatch metric export and alarm firing,
per-caller secrets in Secrets Manager, OD-13 restore drill.

## 6. Requires human, owner or legal approval

Q9 thresholds (the evaluation numbers are reported, not accepted) · APP-1 live extraction ·
APP-2 embeddings · APP-4 flag enablement · human-reviewed live set (G-8) · native-speaker review of
the Hindi/Hinglish eval data · LEG-1…LEG-5 · ADR-0037 / ADR-0038 acceptance · Gate 02 GO ·
Gate 03.
