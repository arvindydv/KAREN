# Phase 03 — sequential merge checklist (#54 → #62 + remediation)

**Nothing on this list has been merged.** Merging is the owner's action (D13). `main` is protected
with 16 required checks, PR required, admins included, no force push. Merge **in order**. Each PR's
base is its predecessor's branch, so after merging PR _n_ the owner must retarget PR _n+1_ to
`main`: GitHub does this automatically when the base branch is deleted on merge, otherwise run
`gh pr edit <n+1> --base main`. Then wait for the 16 checks to go green again on the new base.

Required checks (each PR): Container build × 8 (admin, ai-service, api, api-migrate,
provider-worker, temporal-worker, voice-agent, web) · Integration (PostgreSQL/pgvector, Redis,
Temporal, migrations) · Mobile (Expo config + JS bundle) · Python × 2 · Security (secret scan +
dependency vulnerabilities) · Terraform · TypeScript (format, lint, typecheck, unit, build,
contracts) · Web Playwright smoke. **State on 2026-11-24: 16/16 green on every PR #54–#62.**

| Step | PR                                                      | Depends on                                                                                                   | Blockers before merge                                                                                                                                                              | Owner action                                     |
| ---- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 1    | [#54](https://github.com/arvindydv/karen/pull/54) NEW-1 | `main` @ `e647f97`                                                                                           | **ADR-0037 acceptance (NEW-A)**; recommended: record the 54-2/54-3 deployment conditions in the RDS plan                                                                           | Accept ADR-0037 (status line, name, date); merge |
| 2    | [#55](https://github.com/arvindydv/karen/pull/55) M2b   | #54 (definer pattern, migration order `…100000` < `…110000`)                                                 | None (follow-ups 55-1…3)                                                                                                                                                           | Retarget to `main`; merge                        |
| 3    | [#56](https://github.com/arvindydv/karen/pull/56) M3    | #55 (`purge_expired`, lookup functions)                                                                      | **56-1 single-slot race** → fixed in the remediation PR (step 10). Merge #56 only if the owner accepts that the remediation PR follows before any enablement (flag off everywhere) | Decide: merge now + remediation later, or hold   |
| 4    | [#57](https://github.com/arvindydv/karen/pull/57) M4a   | #56 (memory status in turns); contract v5 bumps api ↔ ai-service together                                    | OD-03 amendment confirmation (wording correction in `PHASE_03_PENDING_DECISIONS.md`)                                                                                               | Confirm OD-03; merge                             |
| 5    | [#58](https://github.com/arvindydv/karen/pull/58) M4b   | #57 (contract v5 `memory_context`); #55 functions                                                            | Q9 approval for the eval numbers (reported, not accepted — does not block merge)                                                                                                   | Merge                                            |
| 6    | [#59](https://github.com/arvindydv/karen/pull/59) M5a   | #58 (`generation.service.ts` imports); migration `…120000`                                                   | None                                                                                                                                                                               | Merge                                            |
| 7    | [#60](https://github.com/arvindydv/karen/pull/60) M5b   | #59 (`UsageModule`, ledger column)                                                                           | **60-1 busy-as-success** → fixed in the remediation PR                                                                                                                             | Same choice as step 3                            |
| 8    | [#61](https://github.com/arvindydv/karen/pull/61) M6    | #60 (activity endpoint)                                                                                      | **61-1…5** (failed revoke deletes memories; dialog with flag off; restore-card delete scope; a11y; undo) → fixed in the remediation PR. App-store release legal-gated              | Same choice; do not ship a build from #61 alone  |
| 9    | [#62](https://github.com/arvindydv/karen/pull/62) M7    | #61                                                                                                          | **62-1 alarm dimensions** → fixed in the remediation PR; alarms stay disabled                                                                                                      | Merge                                            |
| 10   | `phase-03/review-remediation` (to open)                 | #62                                                                                                          | Its 16 checks; pushes nothing until the owner asks                                                                                                                                 | Review; merge                                    |
| 11   | `phase-03/sensitive-inference-remediation` (to open)    | #62 (independent of step 10; rebase trivial — touches `packages/domain/src/memory`, evals, `.gitleaks.toml`) | NEW-B decision. Merging records mp-2 and the **failed** v2 result; it does not claim a fix                                                                                         | Decide NEW-B, NEW-C; merge                       |
| 12   | `phase-03/internal-hmac-per-caller` (to open)           | #62 (independent; touches env/guards across api, worker, web, admin, ai-service)                             | ADR-0038 acceptance (NEW-D); Terraform secrets needed before any deploy                                                                                                            | Accept ADR-0038; merge                           |

## Pre-merge sanity for each step

1. `gh pr view <n> --json baseRefName,mergeable` shows base `main` and `MERGEABLE`.
2. `gh pr checks <n>` shows 16/16 pass on the **current** base.
3. No new migration has a timestamp earlier than one already on `main`.
4. After merging, `pnpm db:migrate:status` locally on a fresh DB shows the migrations in order; nothing is applied anywhere else.
5. `MEMORY_FEATURE_ENABLED` stays `false` in every environment file and Terraform variable.

## Do not

- Do not squash-merge the stack out of order, and do not force-push branches already under review.
- Do not merge any PR while one of its predecessors is unmerged.
- Do not treat a merge as Gate 03 acceptance or as enablement approval (APP-4).
