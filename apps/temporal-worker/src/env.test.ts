import { describe, expect, it } from 'vitest';
import { loadWorkerEnv } from './env.js';

const deployed = { APP_ENV: 'dev', TEMPORAL_TLS_ENABLED: 'true' };
const WORKER = 'test-only-worker-secret-0123456789abcdef';
const LEGACY = 'test-only-legacy-shared-secret-0123456789';

describe('worker internal-auth env (ADR-0038)', () => {
  it('requires the worker’s own signing key when deployed', () => {
    expect(() => loadWorkerEnv(deployed)).toThrow(/INTERNAL_HMAC_SECRET_TEMPORAL_WORKER/);
    expect(() =>
      loadWorkerEnv({ ...deployed, INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: WORKER }),
    ).not.toThrow();
  });

  it('accepts the legacy shared key when deployed only behind the migration flag', () => {
    expect(() => loadWorkerEnv({ ...deployed, INTERNAL_SERVICE_HMAC_SECRET: LEGACY })).toThrow();
    expect(() =>
      loadWorkerEnv({
        ...deployed,
        INTERNAL_SERVICE_HMAC_SECRET: LEGACY,
        INTERNAL_HMAC_ALLOW_LEGACY_SHARED: 'true',
      }),
    ).not.toThrow();
  });

  it('needs nothing locally', () => {
    expect(() => loadWorkerEnv({ APP_ENV: 'local' })).not.toThrow();
  });
});
