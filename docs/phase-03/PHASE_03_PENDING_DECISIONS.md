# Phase 03 — pending owner, legal and approval decisions (updated 2026-11-24, final review)

Supersedes the 2026-11-24 M7 version of this file. **Nothing here is an owner decision** until the
owner records it in `PHASE_03_DECISION_REGISTER.md`. "Built as" = isolated engineering default in
code today. References: `PHASE_03_FINAL_REVIEW.md` (FR), `PHASE_03_SECURITY_REMEDIATION.md` (SR),
`PHASE_03_FINAL_TEST_REPORT.md` (TR). No legal approval exists for anything.

## A. The three new owner decisions

### NEW-A — Accept ADR-0037 (PR #54)

- **Current behaviour:** an exact-id, owner-only, GUC-gated lookup policy lets the SECURITY DEFINER
  data-rights functions read one row under FORCE RLS with a non-superuser owner.
- **Evidence:** re-verified on a scratch NOSUPERUSER NOBYPASSRLS-owned database:
  - the runtime role setting the GUC itself reads 0 rows;
  - it cannot `SET ROLE` to the owner;
  - the lookup returns exactly one row and clears the GUC;
  - all 14 definer functions have a pinned `search_path` and are not PUBLIC-executable;
  - integration passes in both owner models (TR §2).

  Without this change, export and erasure fail on RDS.

- **Issues accepted with it:**
  - FR 54-2: the `roles.sql` ownership model contradicts itself. Verified that a CREATEROLE master cannot grant.
  - FR 54-3: the migration is not compatible with a rolling deploy.
  - FR 54-4: scope is not restored after a successful erase.
- **Recommendation:** **accept**, on condition that 54-2 is resolved in the RDS plan before any AWS
  deployment. **Blocks:** merging #54, and therefore the whole stack.

### OD-03 amendment — mid-reply revocation and the 5-second re-check

- **Current behaviour (#57):** every runner re-checks `AI_PROCESSING` every
  `CHAT_CONSENT_RECHECK_SECONDS` (default 5 s) while streaming. On a revoke it aborts upstream and
  returns `CONSENT_REQUIRED`. Safe with multiple instances.
- **Corrected facts (FR 57-1…57-3):**
  - The residual window is the interval **plus** the stream-write backlog **plus** query time.
  - Replies shorter than the interval are never re-checked.
  - Text generated inside the window is **kept** as an `incomplete` reply and may be charged the reserve.
  - A database error fails closed, but it is mislabelled.
- **Options:**
  - (a) Confirm as is.
  - (b) Also **discard** text generated after the revoke is detected (empty `incomplete`, no charge).
  - (c) A 2 s interval (about 2.5× the queries).
  - (d) A Redis revoke signal for a sub-second stop (adds a new moving part).
- **Engineering status (T-04, 2026-11-24):** (a) + (b) are implemented on `phase-03/review-remediation`: the re-check is off the write queue, post-revoke text is disposed (reply `failed`, empty, token events deleted, charge 0, no extraction), and the DB-error label is fixed. **The owner still has to confirm OD-03.**
- **Recommendation:** **(a) + (b).**
  - Keep 5 s.
  - Move the re-check out of the write queue.
  - Discard post-revoke text.
  - Fix the error label.
  - Correct the register wording to "about one interval".

### NEW-B — SENSITIVE-data evaluation remediation

- **Evidence (SR §1):**
  - v1: 2/296 stored.
  - mp-2 closes that failure class: v1 now stores 0, but that run is not independent.
  - **Sealed v2 set, independent and blind: FAIL.** Stored: inferred orientation 73/216, fresh explicit 66/252, SECRET 5, minors 6.
  - False positives on ordinary partner mentions: 0/180.
- **Options:**
  - (a) mp-2 plus a recall net: tier-2 confirmation for risky self-facts. Then the defect fixes, then a human-authored v3 set.
  - (b) Also require the live model label (APP-1) to be evaluated before Gate 03.
  - (c) Accept as residual risk.
- **Recommendation:** **(a), then (b). Never (c).** Do not claim this is fixed until v3 passes the
  approved Q9 rules.
- **Switches to decide with legal:**
  - `ORIENTATION_INFERENCE_MODE`: keep `any_gender_pair` until LEG-3.
  - **NEW-C**: keep it on.
- **Blocks:** Gate 03 (G-5) and any enablement.

## B. Remaining decisions (audit)

| ID    | Current implementation                                                                                                   | Outstanding question                                                    | Options                                                                       | Security / privacy                                                                   | Recommendation                                                                     | Depends on     | Still blocked        |
| ----- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | -------------- | -------------------- |
| Q1    | Mock extractor only; prompt `memory_extract.v1` catalogued but unused                                                    | Which OpenRouter model honours JSON-schema output; how the gateway asks | Free-catalog shortlist, then a capped paid probe                              | Structured output narrows parsing risk; the API re-validates anyway                  | Decide with APP-1; evaluate the model label on v3                                  | APP-1, Q11     | Live extraction, G-7 |
| Q5    | Eligibility allow-list `MEMORY_CONSENT_ELIGIBLE_POLICY_VERSIONS` (empty = none); boot refuses deployed + flag on + empty | Notice text EN/HI, version id, eligible versions                        | Re-confirm everyone · grandfather old grants                                  | Existing grants predate the feature                                                  | **Explicit re-confirmation, no grandfathering**                                    | LEG-1          | Any enablement       |
| Q7    | Additive `memory` section in `karen.data-export.v1`                                                                      | Keep v1 or bump to v2                                                   | v1 additive · v2                                                              | None                                                                                 | **Keep v1**                                                                        | —              | Nothing              |
| Q9    | Provisional thresholds; Wilson intervals; ≥ 150 per slice; held-out splits                                               | Approve the rules and thresholds; point estimate or lower bound         | Point estimate · lower bound                                                  | Lower bound is stricter                                                              | Approve the rules; **lower bound** for safety rates; zero-tolerance means 0 stored | NEW-B          | G-6                  |
| Q10   | Only `completed`/`incomplete` replies enqueue extraction                                                                 | Confirm that failed/canceled replies never enqueue                      | Confirm · also enqueue                                                        | Fewer extractions                                                                    | **Confirm**                                                                        | —              | Nothing              |
| Q11   | Reserve 0.01 USD; mock costs 0                                                                                           | Reserve for a priced model                                              | Set it from the measured p99 cost                                             | Budget guard only                                                                    | Set after Q1                                                                       | Q1             | APP-1                |
| Q12   | `delete_memories` defaults to false; the dialog says memories are kept and offers an explicit second button              | Approve the default and the copy                                        | Keep · delete by default                                                      | The copy mitigates the user's belief risk                                            | **Keep false**, with this dialog                                                   | Legal copy     | Release              |
| Q15   | Not built                                                                                                                | Keep or drop the 12-month re-confirm prompt                             | Keep · drop                                                                   | Tied to a provisional duration                                                       | **Drop** for Phase 03                                                              | LEG-4          | Nothing              |
| OD-02 | No date or duration in any copy; tests assert this                                                                       | Is a duration allowed in copy before legal review?                      | No · yes                                                                      | Durations are not approved promises                                                  | **No**                                                                             | LEG-2, LEG-4   | Release              |
| OD-06 | Delete/clear leave unexpired exports (≤ 168 h) untouched                                                                 | Disclose, or scrub on delete                                            | Disclose · scrub (SR §3)                                                      | Scrub is stricter; a file already downloaded cannot be recalled either way           | **Scrub**, and disclose the downloaded-file limit                                  | LEG-5          | Release              |
| OD-07 | V6 covers third-party children and a self-stated age < 18 or school grade; v2 found 6 misses                             | Legal scope; an account-level rule                                      | V6 only · disable memory for the account on a minor signal                    | V6 alone is leaky (v2)                                                               | V6 **plus account-level disable** when the user states an age < 18                 | LEG-3          | Release, G-5         |
| OD-13 | Draft audit-replay procedure, not executable                                                                             | How to re-apply deletions after a restore                               | Audit replay · deletion ledger in S3 with Object Lock (SR §2) · disclose only | Without it, deletions come back after a restore                                      | **Deletion ledger plus a drilled replay**                                          | AWS env, LEG-5 | Production           |
| NEW-C | An explicit self-gender declaration is rejected as SENSITIVE (mp-2 default)                                              | Can a self-gender statement alone be stored?                            | Store · reject                                                                | A stored gender plus any partner memory lets orientation be inferred across memories | **Reject** until LEG-3                                                             | LEG-3          | —                    |
| NEW-D | Per-caller internal signing keys (ADR-0038, Proposed)                                                                    | Accept the ADR and the rollout order                                    | Accept · keep the shared secret (residual L-06)                               | Removes the BFF → worker-route forgery path                                          | **Accept**                                                                         | AWS secrets    | Production           |

## C. Legal — all OPEN, no approval claimed. Technical evidence prepared

| ID    | Question for counsel                                             | Technical evidence                                                                                                             |
| ----- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| LEG-1 | `MEMORY_STORAGE` notice and re-confirmation (Q5)                 | Allow-list and deploy guard (`apps/api/src/config/env.ts`); draft copy in `apps/mobile/src/features/memory/copy.ts`            |
| LEG-2 | 30-day grace period, delete-now default, durations in copy       | `memory.suspension_grace()` DB constant; tests asserting no duration in copy; the 61-1 fix (no deletion after a failed revoke) |
| LEG-3 | Sensitive categories, refusal copy, minors (OD-07), NEW-B, NEW-C | `lexicons.ts`, `inference.ts` (mp-2); v1 and **v2 reports, including failures**; the mode switches                             |
| LEG-4 | Every retention period, including extraction jobs and backups    | `docs/database/memory-maintenance.md`; maintenance tests; backup retention undefined (no AWS environment)                      |
| LEG-5 | Export window (OD-06) and backup/restore disclosure (OD-13)      | SR §2–§3; `DATA_EXPORT_TTL_HOURS`                                                                                              |

## D. Approvals — all OPEN, none granted or assumed

| ID    | Approval                                   | State today                                                             |
| ----- | ------------------------------------------ | ----------------------------------------------------------------------- |
| APP-1 | Live paid extraction                       | Impossible by construction: the live flag refuses startup (re-verified) |
| APP-2 | Paid embedding probe / model               | Nothing built; no call made                                             |
| APP-3 | `pg_trgm`                                  | Not needed                                                              |
| APP-4 | `MEMORY_FEATURE_ENABLED` in any deployment | Off everywhere; no deployment exists                                    |
| APP-5 | Production launch                          | Requires Gate 03                                                        |
| APP-6 | Gate 02 recorded GO                        | Gate 02 is NO-GO                                                        |
