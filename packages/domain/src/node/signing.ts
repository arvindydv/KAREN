/**
 * Deterministic hashing and timestamped HMAC signatures (Node only). Split from index.ts so
 * sibling modules (client-ip.ts) can import them without an index ↔ module cycle.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalJson } from '../approval.js';

export const sha256Hex = (input: string | Buffer): string =>
  createHash('sha256').update(input).digest('hex');

/** `sha256:<hex>` of the canonical JSON payload — the value bound into approvals. */
export const computePayloadHash = (payload: unknown): string =>
  `sha256:${sha256Hex(canonicalJson(payload))}`;

export const hmacSha256Hex = (secret: string, message: string | Buffer): string =>
  createHmac('sha256', secret).update(message).digest('hex');

export function constantTimeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export type SignatureFailure = 'MALFORMED' | 'TIMESTAMP_OUT_OF_TOLERANCE' | 'SIGNATURE_MISMATCH';

/**
 * Timestamped HMAC-SHA256 signature scheme used for (a) mock/sandbox provider webhooks and
 * (b) internal service-to-service requests. Header format: `t=<unix seconds>,v1=<hex>`.
 * The signed message is `<t>.<payload>` which binds the timestamp and defeats replay
 * outside the tolerance window. Replay *inside* the window is handled by a dedupe store.
 */
export function signTimestamped(secret: string, payload: string, unixSeconds: number): string {
  return `t=${unixSeconds},v1=${hmacSha256Hex(secret, `${unixSeconds}.${payload}`)}`;
}

export function verifyTimestamped(opts: {
  secret: string;
  payload: string;
  header: string | undefined;
  nowUnixSeconds: number;
  toleranceSeconds: number;
}): { ok: true; timestamp: number } | { ok: false; reason: SignatureFailure } {
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(opts.header ?? '');
  if (!match?.[1] || !match[2]) return { ok: false, reason: 'MALFORMED' };
  const timestamp = Number(match[1]);
  if (Math.abs(opts.nowUnixSeconds - timestamp) > opts.toleranceSeconds) {
    return { ok: false, reason: 'TIMESTAMP_OUT_OF_TOLERANCE' };
  }
  const expected = hmacSha256Hex(opts.secret, `${timestamp}.${opts.payload}`);
  return constantTimeEqualHex(expected, match[2])
    ? { ok: true, timestamp }
    : { ok: false, reason: 'SIGNATURE_MISMATCH' };
}

/**
 * `verifyTimestamped` against several accepted keys (per-caller current/previous, ADR-0038).
 * Every key is tried (no early exit) so timing does not reveal which one matched. No keys ⇒
 * SIGNATURE_MISMATCH (deny by default).
 */
export function verifyTimestampedWithAnyKey(opts: {
  secrets: readonly string[];
  payload: string;
  header: string | undefined;
  nowUnixSeconds: number;
  toleranceSeconds: number;
}): { ok: true; timestamp: number } | { ok: false; reason: SignatureFailure } {
  const { secrets, ...rest } = opts;
  const results = secrets.map((secret) => verifyTimestamped({ ...rest, secret }));
  const match = results.find((r) => r.ok);
  if (match) return match;
  // No keys: still report MALFORMED/stale precisely, but never accept (an empty key is not a key).
  const first = results[0] ?? verifyTimestamped({ ...rest, secret: '' });
  return first.ok ? { ok: false, reason: 'SIGNATURE_MISMATCH' } : first;
}
