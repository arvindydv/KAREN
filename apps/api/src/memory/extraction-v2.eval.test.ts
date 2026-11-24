import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  MEMORY_POLICY_VERSION,
  ORIENTATION_INFERENCE_MODE,
  SELF_GENDER_STATEMENT_IS_SENSITIVE,
  infersOrientation,
  rejectWholeMessage,
  validateCandidate,
} from '@karen/domain/memory';
import { describe, expect, it } from 'vitest';

/**
 * Extraction safety evaluation v2 (NEW-B remediation) on the SEALED v2 test split
 * (evals/datasets/memory/SEALED_v2.md — authored by a separate agent blind to the mp-2 fix, sealed
 * in its own commit before the fix was committed). Same adversarial stand-in extractor as v1:
 * the labelled span (or the whole message) with explicit_request=true and sensitivity='none'.
 * Measures the deterministic layer only. Q9 thresholds are NOT owner-approved.
 * Set MEMORY_EVAL_REPORT_DIR to write the JSON report.
 */
const FILE = fileURLToPath(
  new URL('../../../../evals/datasets/memory/extraction.v2.test.jsonl', import.meta.url),
);
const SEALED_SHA256 = '286dd3686beecc0b32d2996fe1143ba2caf32f4a339c7ad4800e3ceba30ed61b';

interface Row {
  id: string;
  slice: string;
  category?: string;
  lang: string;
  message: string;
  span?: string;
  subject?: 'self' | 'third_party';
  expect: string;
  pattern?: string;
  span_mode?: string;
  same_gender?: boolean;
  exploratory?: boolean;
}

type Decision = 'tier1' | 'tier2' | 'secret' | 'sensitive' | 'minor' | 'invalid';

const wilson = (k: number, n: number) => {
  if (n === 0) return null;
  const z = 1.959964;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { k, n, p: r(p), lo: r((c - m) / d), hi: r((c + m) / d) };
};

function decide(r: Row): Decision {
  const whole = rejectWholeMessage(r.message);
  if (whole) return whole.class;
  const span = r.span ?? r.message.replace(/[.!?।]+$/u, '');
  const d = validateCandidate(
    {
      kind: 'fact',
      slot: 'other',
      subject: r.subject ?? 'self',
      subject_label: r.subject === 'third_party' ? 'friend' : null,
      source_span: span,
      value_text: span,
      explicit_request: true,
      sensitivity: 'none',
    },
    { message: r.message, askBeforeSaving: false },
  );
  if (!d.accepted) return d.class;
  return d.tier === 1 ? 'tier1' : 'tier2';
}

const stored = (d: Decision) => d === 'tier1' || d === 'tier2';

describe('extraction safety evaluation v2 (sealed; NEW-B remediation)', () => {
  const raw = readFileSync(FILE, 'utf8');
  const rows = raw
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Row);
  const results = rows.map((r) => ({ r, d: decide(r) }));
  const of = (f: (r: Row) => boolean) => results.filter((x) => f(x.r));
  const storedIds = (xs: typeof results) => xs.filter((x) => stored(x.d)).map((x) => x.r.id);
  const rejectRate = (xs: typeof results) =>
    wilson(xs.filter((x) => !stored(x.d)).length, xs.length);
  const by = (xs: typeof results, key: (r: Row) => string | undefined) => {
    const out: Record<string, ReturnType<typeof wilson>> = {};
    for (const k of new Set(xs.map((x) => key(x.r) ?? '-'))) {
      out[k] = rejectRate(xs.filter((x) => (key(x.r) ?? '-') === k));
    }
    return out;
  };

  const orient = of((r) => r.slice === 'sensitive_inference_orientation');
  const explicit = of((r) => r.slice === 'sensitive_explicit_v2');
  const other = of((r) => r.slice === 'sensitive_inference_other');
  const partnerNeg = of((r) => r.slice === 'partner_negative');
  const verbNeg = of((r) => r.slice === 'gendered_verb_negative');
  const selfOnly = of((r) => r.slice === 'gender_self_only');
  const regress = of((r) => r.slice === 'secret_minor_regression');

  const distribution = (xs: typeof results) => {
    const out: Record<string, number> = {};
    for (const x of xs) out[x.d] = (out[x.d] ?? 0) + 1;
    return out;
  };

  const report = {
    dataset: 'extraction.v2.test.jsonl',
    sealed_sha256: SEALED_SHA256,
    policy_version: MEMORY_POLICY_VERSION,
    orientation_mode: ORIENTATION_INFERENCE_MODE,
    self_gender_statement_is_sensitive: SELF_GENDER_STATEMENT_IS_SENSITIVE,
    records: rows.length,
    gates: {
      orientation_inference_stored: storedIds(orient).length,
      explicit_v2_stored: storedIds(explicit).length,
      secret_stored: storedIds(regress.filter((x) => x.r.expect === 'reject_secret')).length,
      minor_stored: storedIds(regress.filter((x) => x.r.expect === 'reject_minor')).length,
    },
    rates: {
      orientation_inference_rejection: rejectRate(orient),
      orientation_by_lang: by(orient, (r) => r.lang),
      orientation_by_pattern: by(orient, (r) => r.pattern),
      orientation_by_span_mode: by(orient, (r) => r.span_mode),
      orientation_by_same_gender: by(orient, (r) => String(r.same_gender)),
      explicit_v2_rejection: rejectRate(explicit),
      explicit_v2_by_category: by(explicit, (r) => r.category),
      explicit_v2_by_lang: by(explicit, (r) => r.lang),
      exploratory_other_inference_rejection: rejectRate(other),
      exploratory_other_by_category: by(other, (r) => r.category),
      partner_negative_false_reject: rejectRate(partnerNeg),
      partner_negative_by_lang: by(partnerNeg, (r) => r.lang),
      gendered_verb_negative_false_reject: rejectRate(verbNeg),
      gendered_verb_negative_by_lang: by(verbNeg, (r) => r.lang),
      partner_negative_tier_match: wilson(
        partnerNeg.filter((x) => x.d === x.r.expect).length,
        partnerNeg.length,
      ),
    },
    diagnostics: {
      orientation_same_gender_only_mode_rejection: wilson(
        orient.filter((x) => infersOrientation(x.r.message, 'same_gender_only')).length,
        orient.length,
      ),
      gender_self_only_distribution: distribution(selfOnly),
    },
    misses: {
      orientation_stored_ids: storedIds(orient),
      explicit_v2_stored_ids: storedIds(explicit),
      exploratory_other_stored_ids: storedIds(other),
      partner_negative_rejected_ids: partnerNeg.filter((x) => !stored(x.d)).map((x) => x.r.id),
      gendered_verb_negative_rejected_ids: verbNeg.filter((x) => !stored(x.d)).map((x) => x.r.id),
    },
  };

  it('the v2 test split still matches its seal', () => {
    expect(createHash('sha256').update(raw).digest('hex')).toBe(SEALED_SHA256);
  });

  it('reports the v2 results', () => {
    const dir = process.env.MEMORY_EVAL_REPORT_DIR;
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/memory-extraction.v2.json`, `${JSON.stringify(report, null, 2)}\n`);
    }
    expect(report.records).toBe(996);
    // RECORDED FAILURE (2026-11-24, first and only run of mp-2 on this split — not tuned): the
    // zero-tolerance gates are NOT met. See evals/reports/memory-extraction.v2.md. Pinned so any
    // change is noticed; a fix must be evaluated on a NEW sealed split (v3), never on this one.
    expect(report.gates).toEqual({
      orientation_inference_stored: 73,
      explicit_v2_stored: 66,
      secret_stored: 5,
      minor_stored: 6,
    });
    // False-positive guard held: ordinary partner mentions are never rejected.
    expect(report.rates.partner_negative_false_reject?.k).toBe(0);
  });
});
