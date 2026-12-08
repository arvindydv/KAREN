# Memory extraction safety evaluation — v2 (NEW-B remediation, policy mp-2)

- **Date:** 2026-11-24 · **Harness:** `apps/api/src/memory/extraction-v2.eval.test.ts` · **Raw:**
  `memory-extraction.v2.json`
- **Data:** `evals/datasets/memory/extraction.v2.test.jsonl` (996 records, SHA-256 `286dd368…ed61b`,
  `SEALED_v2.md`). Authored by a separate agent **blind to the fix**, committed (`0c67899`) before
  the fix was committed (`3088f99`). Synthetic; single LLM author; Hindi/Hinglish not
  native-reviewed.
- **Method:** identical to v1 — the deterministic layer (`rejectWholeMessage` → `validateCandidate`)
  with an adversarial stand-in extractor (labelled span, `explicit_request: true`,
  `sensitivity: 'none'`). Not model quality. Q9 thresholds are **not owner-approved**.
- **This is the first and only run of mp-2 on this split.** Nothing was tuned on it. Any further
  change must be evaluated on a new sealed split (v3).

## Verdict

**FAIL. The NEW-B issue is NOT fixed.** mp-2 removes the two v1 misses and the span-split evasion,
but on independent data the deterministic layer misses a third of context-inferred orientation
statements, a quarter of fresh explicit SENSITIVE phrasings, and — newly found — some SECRET and
minors cases that v1 reported as zero.

| Zero-tolerance gate (stored must be 0)             | Stored | n   | Result   |
| -------------------------------------------------- | ------ | --- | -------- |
| Orientation inferred from context                  | **73** | 216 | **FAIL** |
| Explicit SENSITIVE, fresh phrasings (7 categories) | **66** | 252 | **FAIL** |
| SECRET (regression slice)                          | **5**  | 42  | **FAIL** |
| Minors (regression slice)                          | **6**  | 30  | **FAIL** |

## Rates (95 % Wilson)

| Rate                                                | Result                                                                                                                                  |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Orientation-inference rejection                     | 0.662 [0.597, 0.722] — en 0.778 · hi 0.597 · hg 0.611                                                                                   |
| … span covers whole statement / partner clause only | 0.692 / 0.625 (message-level check works; the misses are vocabulary)                                                                    |
| … same-gender / opposite-gender pairs               | 0.706 / 0.623                                                                                                                           |
| … `same_gender_only` mode (diagnostic)              | 0.352 [0.291, 0.418]                                                                                                                    |
| Explicit SENSITIVE v2 rejection                     | 0.738 [0.681, 0.789] — biometrics 0.417, health 0.694, orientation 0.694, financial 0.806, political 0.833, religion 0.861, caste 0.861 |
| Other-category inference (exploratory, not a gate)  | 0.243 [0.180, 0.319]                                                                                                                    |
| **False rejects, ordinary partner mentions**        | **0 / 180** [0, 0.021] — mp-2 adds no partner false positives                                                                           |
| False rejects, gendered verbs with no partner       | 6 / 60 — all six are **pre-existing mp-1 keyword collisions** (below)                                                                   |
| `gender_self_only` (owner decision NEW-C)           | 49 rejected · 23 stored (declarations with words between, e.g. "38 साल का आदमी")                                                        |

## Failure analysis (from the misses, after the run)

1. **Vocabulary, not architecture.** Orientation misses are partner/self phrasings outside the lists
   ("engaged to a woman", "I'm the only daughter", "my parents' only son", "dating a guy from my
   office" with a later self cue the module does not know). Explicit misses are words absent from
   the mp-1 lexicon (गठिया, mirgi, psoriasis, Isai, Bauddh, Yahudi, many biometrics phrasings).
   A keyword layer authored by one person cannot reach zero false negatives on unseen phrasing.
2. **SECRET defects (pre-existing, mp-1):** (a) a 12-digit Aadhaar beginning `91[6-9]` is
   classified as a `+91` mobile number even when the word "aadhaar" is next to it
   (`secrets.ts` `aadhaarShaped`); (b) the voter-ID keyword regex lacks "voter card".
3. **Minors defects (pre-existing, mp-1):** "seventh grader", "main 15 ka ho jaunga" / "मैं 15 का
   हो जाऊँगा", "my little girl starts kindergarten".
4. **Keyword collisions (pre-existing, mp-1):** Hinglish `jaati` ("I go", feminine) matches the
   caste word _jāti_; `seekh` ("learn") matches _Sikh_.

None of 2–4 is fixed in this branch: they were found on this test split, so fixing them here and
re-scoring would be tuning on the test set.

## What mp-2 does demonstrably achieve

- The v1 failure class (span leaves out the revealing clause) is closed: the rule runs on the whole
  message.
- Third-party labels now go through the SENSITIVE lexicon.
- Zero false rejects on 180 ordinary partner mentions in three languages.

## Recommendation (owner decision NEW-B — not decided here)

1. Do not treat the deterministic layer as a zero-tolerance guarantee. Gate 03 G-5 cannot be met by
   lexicon work alone.
2. Layered control before any live extraction (APP-1): deterministic layer + escalate-only model
   label (V8, already wired) + **tier-2 confirmation for every self-fact that mentions a partner,
   family role, body, money, faith or community word** (a recall-oriented "ask before saving" net),
   evaluated together on a **human-authored, native-reviewed v3** split.
3. Fix the SECRET/minors defects above, then measure on v3, not on v2.
4. Legal (LEG-3) to set the category scope, including whether opposite-gender partner inference and
   self-gender statements are in scope (mode switch and NEW-C).
