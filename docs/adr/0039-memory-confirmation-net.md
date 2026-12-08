# 0039 — Confirmation-based memory safety: a recall net after the rejection layer (policy mp-3)

- Status: **Proposed** (engineering, 2026-11-24). Needs owner acceptance (decision NEW-B, option
  (a)) and legal review of the class scope and copy (LEG-3). Gate 03 G-5 stays **NOT PASSED**
  until an independent v3 evaluation demonstrates the requirement (tracker T-14/T-15).
- Scheduling: Phase 03 Execution Acceleration and Closure Directive (2026-11-24) §4 — "implement a
  conservative confirmation-based memory safety architecture"; tracker task T-13.
- Related: ADR-0036 (memory architecture), `evals/reports/memory-extraction.v2.md` (sealed v2
  FAIL), `docs/phase-03/PHASE_03_SECURITY_REMEDIATION.md` §1, `PHASE_03_PENDING_DECISIONS.md` NEW-B.
- Code: `packages/domain/src/memory/risk-net.ts`; wired in
  `apps/api/src/memory/memory-extraction.service.ts`; migration
  `20261125130000_suggestion_reason_confirm_sensitive`.

## Context

Memories are saved in two ways (ADR-0036): **tier 1** saves silently when the user explicitly asks
("remember that …") and **tier 2** creates a suggestion the user must confirm. Before either, a
deterministic **rejection layer** (V5 SECRET, V6 minors, V7/V7b SENSITIVE) refuses whole classes.

The rejection layer is keyword- and rule-based. The independent, blind, sealed v2 evaluation showed
it cannot meet a zero-tolerance requirement on unseen phrasing. Stored items were: inferred
orientation 73/216, explicit SENSITIVE 66/252, SECRET 5/42, minors 6/30. Root cause (SR §1): a
vocabulary authored by one person always has gaps. With the mock extractor and no live model label
(APP-1), it is the only guard. Tuning it against v2 is forbidden (the split is spent).

## Decision

Add a second, **recall-oriented** layer after the rejection layer, and change what a miss costs:

1. **REJECT (unchanged, mp-2, frozen).** SECRET, minors, and detected SENSITIVE classes are refused.
   Nothing is stored, not even as a suggestion. **Confirmation can never override this:**
   confirming a suggestion re-runs V4–V7 on the text being saved (`validateUserAuthoredMemory`).
   Legal and policy restrictions are therefore independent of user confirmation.
2. **CONFIRM (new, mp-3): a double gate.** A candidate the rejection layer would save
   **silently** (tier 1) stays silent only if **both** gates pass. Otherwise it is held as a tier-2
   suggestion with reason `confirm_sensitive`.
   - **Allow gate, which handles "uncertain".** The value must be in a positively recognised
     **safe form**:
     - a preference (like/love/prefer/hate/favourite/pasand/पसंद);
     - a reply-language or address preference;
     - an explicit place-of-living or travel statement ("I live in", "I'm in X this week");
     - a work statement.

     Everything else is held, so unknown phrasing fails safe. Identity copulas ("I am X",
     "main X hoon") are deliberately **not** a safe form, because that is where sensitive
     self-identity lives.

   - **Deny gate, which handles "risky".** The message, value and label must touch no **risk
     class**: relationship, family role, health/body, financial, faith, community/caste,
     age/school, identifiers (document words and number shapes), gendered self-reference
     (explicit, and grammatical gender in the stored value, switch `NET_GRAMMATICAL_GENDER`),
     sexuality, political, biometric, legal. So "I like going to the gurdwara" is held.

   A silent miss now needs **both** a deny-gate miss **and** a safe-form match. The gates are
   deliberately broad: a false positive costs one confirmation tap, while a false negative becomes
   a silent memory.

3. **STORE.** Only candidates that pass both layers are saved silently.

The net can only make a decision **more** conservative. It never rejects, and it never accepts
anything the rejection layer refused. Pending suggestions are visible in the inbox, never used in
replies, and expire (`MEMORY_SUGGESTION_TTL_DAYS`). The mobile copy says the item may be personal,
that it is saved only if confirmed, and that KAREN never keeps health, religion, caste or similar
details.

## What this changes in the safety claim

- **Claim after mp-3:** a rejection-layer miss is not stored **silently**. The miss reaches the user
  as an explicit confirmation request, worded so they can decline.
- **Not claimed:** that sensitive text can never be stored. A user who confirms a held suggestion
  that the rejection layer failed to detect (for example a health condition missing from the
  lexicon) stores it. This residual is inherent to deterministic detection. Whether it is acceptable
  is for owner Q9 and legal LEG-3 to decide. v3 must report it separately as "held for confirmation"
  so the decision is made on evidence.
- **Evaluation:** the v3 gate is **silently stored = 0** for the zero-tolerance slices, with "held"
  and "rejected" reported separately. Nothing is claimed until a sealed v3 split authored and
  reviewed by independent native Hindi/Hinglish reviewers passes (T-14/T-15).

## Why the rejection layer is untouched

`validateCandidate` (mp-2) is byte-for-byte unchanged and the net composes on top of it
(`applyConfirmationNet`). The sealed v2 harness calls only `validateCandidate`, so its recorded FAIL
(73/66/5/6) remains reproducible. The v1/v2 datasets and reports are unchanged. The mp-1 defects
found on v2 (Aadhaar `91…` read as a phone number, "voter card", some minors phrasings, the
`jaati`/`seekh` collisions) are **not** patched individually, because that would be tuning on a spent
test split. The net covers them by class (identifier, age/school, community, faith → CONFIRM).

## Consequences

- **Usefulness cost (dev splits, development evidence only, not independent).**
  - Of v1-dev items expected at tier 1, 18/54 stay silent and 36/54 (67 %) are held for one
    confirmation.
  - Silent storage of v2-dev `reject_sensitive` items drops from 42/210 (mp-2) to 0/210. This dev
    figure informed the allow-gate design, so it proves nothing about unseen data. Only sealed v3
    can.
  - SECRET and minors are unchanged.
  - Narrowing `NET_GRAMMATICAL_GENDER` or adding safe forms is a policy change. It needs a version
    bump and a new evaluation.
- **Contract.** `confirm_sensitive` is added to `MEMORY_SUGGESTION_REASONS` (OpenAPI regenerated) and
  to the DB CHECK (expand-only migration). Every extraction job records policy `mp-3`.
- **Not addressed here.** Live model labelling (APP-1) and cross-memory inference beyond the stored
  value. Both remain listed residuals.

## Alternatives considered

- **Keep extending the lexicon, or a deny-only net.** Rejected. v2 shows a keyword layer cannot
  reach zero on unseen phrasing, and tuning on v2 is forbidden. A deny-only first draft of this net
  still left 13/210 silent on the v2 dev split, all vocabulary gaps (loanwords in Devanagari,
  inflections). That is why the allow gate exists.
- **REJECT every risk-class hit.** Rejected: the classes are broad by design, so this would refuse
  most useful personal memories with no user recourse.
- **Ask in chat without persisting a suggestion.** Rejected for Phase 03: it needs a new
  conversational confirmation flow (scope freeze), and the suggestion inbox already provides
  explicit, expiring, user-visible confirmation.
