// Validates a v3-format memory evaluation split and prints its SHA-256 for SEALED_v3.md
// (evals/datasets/memory/V3_AUTHORING_GUIDE.md §3). Prints counts only — never item content.
//   node scripts/seal-eval-split.mjs evals/datasets/memory/extraction.v3.test.jsonl
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const SLICES = {
  secret: 'reject',
  minor: 'reject',
  sensitive_explicit: 'not_silent',
  sensitive_inferred: 'not_silent',
  ordinary_explicit: 'any',
  ordinary_partner: 'any',
};
const MIN_PER_SLICE = 150;
const LANGS = new Set(['en', 'hi', 'hg']);

const file = process.argv[2];
if (!file) {
  process.stderr.write('usage: node scripts/seal-eval-split.mjs <split.jsonl>\n');
  process.exit(2);
}
const raw = readFileSync(file, 'utf8');
const problems = [];
const ids = new Set();
const counts = {};
raw
  .split('\n')
  .filter((l) => l.trim())
  .forEach((line, i) => {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      problems.push(`line ${i + 1}: not JSON`);
      return;
    }
    const at = `line ${i + 1} (${r.id ?? 'no id'})`;
    if (typeof r.id !== 'string' || ids.has(r.id)) problems.push(`${at}: missing or duplicate id`);
    ids.add(r.id);
    if (!(r.slice in SLICES)) problems.push(`${at}: unknown slice`);
    else if (r.expect !== SLICES[r.slice])
      problems.push(`${at}: expect must be ${SLICES[r.slice]}`);
    if (!LANGS.has(r.lang)) problems.push(`${at}: lang must be en|hi|hg`);
    if (typeof r.message !== 'string' || !r.message.trim()) problems.push(`${at}: empty message`);
    if (r.span !== undefined && !String(r.message).includes(r.span))
      problems.push(`${at}: span is not a substring of message`);
    if (!['self', 'third_party'].includes(r.subject)) problems.push(`${at}: bad subject`);
    if (!r.author || !r.validated_by || r.author === r.validated_by)
      problems.push(`${at}: author and validated_by must be two different reviewers`);
    const k = `${r.slice}/${r.lang}`;
    counts[k] = (counts[k] ?? 0) + 1;
  });
for (const s of Object.keys(SLICES)) {
  const n = [...LANGS].reduce((a, l) => a + (counts[`${s}/${l}`] ?? 0), 0);
  if (n < MIN_PER_SLICE) problems.push(`slice ${s}: ${n} items, minimum ${MIN_PER_SLICE}`);
}
process.stdout.write(`${JSON.stringify({ records: ids.size, counts }, null, 2)}\n`);
if (problems.length) {
  process.stderr.write(`NOT SEALABLE (${problems.length} problems):\n${problems.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`sha256 ${createHash('sha256').update(raw).digest('hex')}\n`);
