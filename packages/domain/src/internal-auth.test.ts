import { describe, expect, it } from 'vitest';
import {
  INTERNAL_CALLERS,
  internalAuthConfigFrom,
  internalAuthConfigIssues,
  internalAuthWarnings,
  signingSecret,
  verificationKeys,
} from './internal-auth.js';

const WORKER = 'test-only-worker-secret-0123456789abcdef';
const WORKER_OLD = 'test-only-worker-secret-previous-0123456789';
const WEB = 'test-only-web-secret-0123456789abcdef0123';
const API = 'test-only-api-secret-0123456789abcdef0123';
const LEGACY = 'test-only-legacy-shared-secret-0123456789';

const cfg = (values: Record<string, string>) =>
  internalAuthConfigFrom({ APP_ENV: 'dev', ...values });

describe('verificationKeys: per-caller selection', () => {
  it('selects only the named caller’s keys (current, then previous during rotation)', () => {
    const c = cfg({
      INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: WORKER,
      INTERNAL_HMAC_SECRET_TEMPORAL_WORKER_PREVIOUS: WORKER_OLD,
      INTERNAL_HMAC_SECRET_WEB: WEB,
    });
    expect(verificationKeys(c, INTERNAL_CALLERS.temporalWorker)).toEqual([WORKER, WORKER_OLD]);
    expect(verificationKeys(c, INTERNAL_CALLERS.web)).toEqual([WEB]);
    expect(verificationKeys(c, INTERNAL_CALLERS.admin)).toEqual([]);
  });

  it('gives unknown or missing callers no keys (deny by default)', () => {
    const c = cfg({ INTERNAL_HMAC_SECRET_WEB: WEB, INTERNAL_SERVICE_HMAC_SECRET: LEGACY });
    expect(verificationKeys(c, 'voice-agent')).toEqual([]);
    expect(verificationKeys(c, undefined)).toEqual([]);
    expect(verificationKeys(c, ['karen-web'])).toEqual([]);
  });
});

describe('legacy shared secret', () => {
  it('is ignored when deployed without the explicit migration flag', () => {
    const c = cfg({ INTERNAL_SERVICE_HMAC_SECRET: LEGACY });
    expect(verificationKeys(c, INTERNAL_CALLERS.temporalWorker)).toEqual([]);
    expect(signingSecret(c, INTERNAL_CALLERS.temporalWorker)).toBeUndefined();
  });

  it('is accepted in addition to per-caller keys while INTERNAL_HMAC_ALLOW_LEGACY_SHARED=true', () => {
    const c = cfg({
      INTERNAL_SERVICE_HMAC_SECRET: LEGACY,
      INTERNAL_HMAC_ALLOW_LEGACY_SHARED: 'true',
      INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: WORKER,
    });
    expect(verificationKeys(c, INTERNAL_CALLERS.temporalWorker)).toEqual([WORKER, LEGACY]);
    expect(verificationKeys(c, INTERNAL_CALLERS.web)).toEqual([LEGACY]);
    // Callers prefer their own secret.
    expect(signingSecret(c, INTERNAL_CALLERS.temporalWorker)).toBe(WORKER);
    expect(signingSecret(c, INTERNAL_CALLERS.web)).toBe(LEGACY);
    expect(internalAuthWarnings(c)).toHaveLength(1);
  });

  it('local/test: only a FALLBACK for callers without their own secret', () => {
    const c = internalAuthConfigFrom({
      APP_ENV: 'test',
      INTERNAL_SERVICE_HMAC_SECRET: LEGACY,
      INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: WORKER,
    });
    expect(verificationKeys(c, INTERNAL_CALLERS.temporalWorker)).toEqual([WORKER]);
    expect(verificationKeys(c, INTERNAL_CALLERS.web)).toEqual([LEGACY]);
    expect(signingSecret(c, INTERNAL_CALLERS.web)).toBe(LEGACY);
    expect(internalAuthWarnings(c)).toEqual([]);
  });
});

describe('internalAuthConfigIssues', () => {
  it('requires the needed per-caller secrets when deployed', () => {
    const issues = internalAuthConfigIssues(cfg({}), ['karen-api', 'karen-temporal-worker']);
    expect(issues.join('\n')).toMatch(/INTERNAL_HMAC_SECRET_API: required/);
    expect(issues.join('\n')).toMatch(/INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: required/);
  });

  it('accepts the legacy secret for required callers only with the migration flag', () => {
    expect(
      internalAuthConfigIssues(cfg({ INTERNAL_SERVICE_HMAC_SECRET: LEGACY }), ['karen-api']),
    ).toHaveLength(1);
    expect(
      internalAuthConfigIssues(
        cfg({ INTERNAL_SERVICE_HMAC_SECRET: LEGACY, INTERNAL_HMAC_ALLOW_LEGACY_SHARED: 'true' }),
        ['karen-api'],
      ),
    ).toEqual([]);
  });

  it('nothing is required in local/test', () => {
    expect(
      internalAuthConfigIssues(internalAuthConfigFrom({ APP_ENV: 'local' }), ['karen-api']),
    ).toEqual([]);
  });

  it('rejects short secrets, orphan _PREVIOUS and reused values — without echoing them', () => {
    const issues = internalAuthConfigIssues(
      cfg({
        INTERNAL_HMAC_SECRET_WEB: 'short',
        INTERNAL_HMAC_SECRET_ADMIN_PREVIOUS: WORKER_OLD,
        INTERNAL_HMAC_SECRET_API: API,
        INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: API,
      }),
      ['karen-api', 'karen-temporal-worker'],
    );
    const text = issues.join('\n');
    expect(text).toMatch(/INTERNAL_HMAC_SECRET_WEB must be at least 32/);
    expect(text).toMatch(/INTERNAL_HMAC_SECRET_ADMIN_PREVIOUS requires INTERNAL_HMAC_SECRET_ADMIN/);
    expect(text).toMatch(/INTERNAL_HMAC_SECRET_TEMPORAL_WORKER must differ from/);
    expect(text).not.toContain(API);
    expect(text).not.toContain('short');
  });
});
