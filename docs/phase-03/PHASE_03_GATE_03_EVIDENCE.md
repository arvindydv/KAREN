# Phase 03 — Gate 03 evidence (final review, 2026-11-24)

**Gate 03: NOT PASSED.** This document gathers evidence. It does **not** approve the gate. Only the
owner records Gate 03, and several criteria depend on legal review and approvals that do not
exist.

| Criterion                                                        | Required                              | Evidence                                                                                                                                                                 | State                                   |
| ---------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| G-1 Gate 02 GO                                                   | Recorded GO                           | `docs/PHASE_02_REPORT.md` §7: NO-GO                                                                                                                                      | **NOT MET** (APP-6)                     |
| G-2 Wrong-user recall                                            | 0                                     | 0 over 900 sealed queries, including 150 adversarial ones (`evals/reports/memory-retrieval.v1.md`); cross-user 404 on every route; integration in both owner models (TR) | Met locally [V-local]; RDS NOT VERIFIED |
| G-3 Deleted, suspended or expired items retrieved                | 0                                     | Retrieval SQL filters twice; T-RET-03; integration 304/304 ×2                                                                                                            | Met locally [V-local]                   |
| G-4 Deletion reflected (OD-04 definition)                        | 100 %                                 | Retrieval eval; T-RACE-04…10/13                                                                                                                                          | Met locally [V-local]                   |
| G-5 Zero-tolerance safety (SECRET, SENSITIVE, minors stored = 0) | 0 on the sealed sets                  | v1 under mp-2: 0 (not independent). **Independent v2: SENSITIVE 139, SECRET 5, minors 6 stored** (`evals/reports/memory-extraction.v2.md`)                               | **NOT MET**                             |
| G-6 Thresholds approved                                          | Q9 approved                           | Thresholds and rules proposed; no approval                                                                                                                               | **NOT MET**                             |
| G-7 Live extraction approved and evaluated                       | APP-1                                 | Live path refuses startup; nothing evaluated                                                                                                                             | **NOT MET**                             |
| G-8 Human-reviewed live set                                      | Exists                                | Does not exist; v1 and v2 are synthetic, LLM-authored and not native-reviewed                                                                                            | **NOT MET**                             |
| G-9 Legal review                                                 | LEG-1…LEG-5                           | All OPEN; technical evidence prepared (`PHASE_03_PENDING_DECISIONS.md` §C)                                                                                               | **NOT MET**                             |
| Security review of the memory module (P-7)                       | Done                                  | This independent review (FR); Important findings fixed on branches, not yet merged                                                                                       | Partially met                           |
| Infrastructure                                                   | RDS-verified behaviour, observability | No AWS resources exist (verified); metric export not deployed; alarms disabled                                                                                           | **NOT MET**                             |

## Separation of states

| State                               | Status                                                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Engineering complete (code + tests) | **Nearly.** The original PRs plus 3 remediation branches; the NEW-B recall net, the v2-found defects and the follow-ups are still open |
| Owner approval                      | Pending: NEW-A, OD-03, NEW-B, NEW-C, NEW-D, Q-items and OD-items                                                                       |
| Legal approval                      | None                                                                                                                                   |
| Infrastructure verification         | None possible (no environment)                                                                                                         |
| Gate 03 acceptance                  | **Not passed**                                                                                                                         |

## What would move the gate

1. Gate 02 GO (owner).
2. NEW-B path: recall net, then the defect fixes, then a human-authored v3 set that passes the Q9 rules with 0 stored. Then APP-1, and the live-model label evaluated on a human-reviewed set.
3. Q9 approval.
4. LEG-1…LEG-5.
5. Non-production AWS environment: RDS probe, metric export, alarms enabled in non-production, restore drill (OD-13).
