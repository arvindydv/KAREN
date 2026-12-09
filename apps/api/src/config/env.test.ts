import { ConfigError } from '@karen/config';
import { describe, expect, it } from 'vitest';
import { loadApiEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5442/karen',
  REDIS_URL: 'redis://localhost:6390/0',
};
// Shape-valid, NOT a real key (config validation checks structure only).
const fakeJwk = (kid: string) => ({
  kty: 'EC',
  crv: 'P-256',
  x: 'A'.repeat(43),
  y: 'B'.repeat(43),
  d: 'C'.repeat(43),
  kid,
});
const deployed = {
  AUTH_MODE: 'first-party',
  ACCESS_TOKEN_SIGNING_KEYS: JSON.stringify([fakeJwk('k1'), fakeJwk('k0')]),
  ACCESS_TOKEN_CURRENT_KID: 'k1',
  INTERNAL_HMAC_SECRET_API: 'a'.repeat(40),
  INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: 'w'.repeat(40),
  LOG_PSEUDONYMIZATION_KEY: 'k'.repeat(40),
  PASSWORD_PEPPERS: `p1:${Buffer.alloc(32, 7).toString('base64url')}`,
  PASSWORD_PEPPER_CURRENT_ID: 'p1',
  OTP_HMAC_KEY: 'o'.repeat(40),
  CONSENT_RECEIPT_KEY: 'c'.repeat(40),
  EMAIL_TRANSPORT: 'brevo-smtp',
  BREVO_SMTP_LOGIN: 'login@smtp-brevo.example',
  BREVO_SMTP_KEY: 'test-only-not-a-key',
  EMAIL_FROM: 'KAREN <no-reply@example.com>',
};

describe('API environment validation', () => {
  it('accepts a minimal local configuration', () => {
    const env = loadApiEnv({ ...base, AUTH_MODE: 'local-dev' });
    expect(env).toMatchObject({ APP_ENV: 'local', API_PORT: 4100, AUTH_MODE: 'local-dev' });
  });

  it.each(['dev', 'staging', 'production'])(
    'refuses the local-dev auth mode when APP_ENV=%s',
    (APP_ENV) => {
      expect(() => loadApiEnv({ ...base, ...deployed, APP_ENV, AUTH_MODE: 'local-dev' })).toThrow(
        /local-dev is forbidden/,
      );
    },
  );

  it('defaults to first-party auth and refuses the removed OIDC mode', () => {
    expect(loadApiEnv(base).AUTH_MODE).toBe('first-party');
    expect(() => loadApiEnv({ ...base, AUTH_MODE: 'oidc' })).toThrow(ConfigError);
  });

  it('requires shared access-token signing keys when deployed and validates them', () => {
    const { ACCESS_TOKEN_SIGNING_KEYS: _k, ...noKeys } = deployed;
    expect(() => loadApiEnv({ ...base, ...noKeys, APP_ENV: 'staging' })).toThrow(
      /ACCESS_TOKEN_SIGNING_KEYS: required/,
    );
    expect(() =>
      loadApiEnv({ ...base, ...deployed, APP_ENV: 'staging', ACCESS_TOKEN_CURRENT_KID: 'k9' }),
    ).toThrow(/must name a key/);
    expect(() =>
      loadApiEnv({
        ...base,
        ACCESS_TOKEN_SIGNING_KEYS: '{not json',
        ACCESS_TOKEN_CURRENT_KID: 'x',
      }),
    ).toThrow(/JSON array/);
    const rsa = JSON.stringify([{ kty: 'RSA', n: 'AQAB', e: 'AQAB', d: 'AQAB', kid: 'r' }]);
    expect(() =>
      loadApiEnv({ ...base, ACCESS_TOKEN_SIGNING_KEYS: rsa, ACCESS_TOKEN_CURRENT_KID: 'r' }),
    ).toThrow(/EC P-256/);
    const dup = JSON.stringify([fakeJwk('k1'), fakeJwk('k1')]);
    expect(() =>
      loadApiEnv({ ...base, ACCESS_TOKEN_SIGNING_KEYS: dup, ACCESS_TOKEN_CURRENT_KID: 'k1' }),
    ).toThrow(/duplicate kid/);
    try {
      loadApiEnv({
        ...base,
        ACCESS_TOKEN_SIGNING_KEYS: '{secret-ish',
        ACCESS_TOKEN_CURRENT_KID: 'x',
      });
    } catch (e) {
      expect(String(e)).not.toContain('secret-ish');
    }
  });

  it('rejects an idle timeout longer than the absolute session lifetime', () => {
    expect(() =>
      loadApiEnv({ ...base, WEB_SESSION_IDLE_HOURS: '100', WEB_SESSION_ABSOLUTE_DAYS: '1' }),
    ).toThrow(/WEB_SESSION_IDLE_HOURS/);
  });

  it('requires per-caller internal HMAC secrets when deployed (ADR-0038)', () => {
    const { INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: _w, ...noWorker } = deployed;
    expect(() => loadApiEnv({ ...base, ...noWorker, APP_ENV: 'staging' })).toThrow(
      /INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: required/,
    );
    const { INTERNAL_HMAC_SECRET_API: _a, ...noApi } = deployed;
    expect(() => loadApiEnv({ ...base, ...noApi, APP_ENV: 'staging' })).toThrow(
      /INTERNAL_HMAC_SECRET_API: required/,
    );
    expect(() => loadApiEnv({ ...base, ...deployed, APP_ENV: 'staging' })).not.toThrow();
  });

  it('accepts the legacy shared secret when deployed only behind the explicit migration flag', () => {
    const {
      INTERNAL_HMAC_SECRET_API: _a,
      INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: _w,
      ...legacyOnly
    } = deployed;
    const legacy = {
      ...base,
      ...legacyOnly,
      APP_ENV: 'staging',
      INTERNAL_SERVICE_HMAC_SECRET: 'x'.repeat(40),
    };
    expect(() => loadApiEnv(legacy)).toThrow(/INTERNAL_HMAC_SECRET_API: required/);
    expect(() =>
      loadApiEnv({ ...legacy, INTERNAL_HMAC_ALLOW_LEGACY_SHARED: 'true' }),
    ).not.toThrow();
  });

  it('refuses per-caller secrets that reuse another caller’s value', () => {
    expect(() =>
      loadApiEnv({
        ...base,
        ...deployed,
        APP_ENV: 'staging',
        INTERNAL_HMAC_SECRET_WEB: 'w'.repeat(40),
      }),
    ).toThrow(/must differ/);
  });

  it('refuses API docs and wildcard CORS in production', () => {
    expect(() =>
      loadApiEnv({ ...base, ...deployed, APP_ENV: 'production', API_DOCS_ENABLED: 'true' }),
    ).toThrow(/API_DOCS_ENABLED/);
    expect(() =>
      loadApiEnv({ ...base, ...deployed, APP_ENV: 'production', API_CORS_ALLOWED_ORIGINS: '*' }),
    ).toThrow(/CORS/);
  });

  it('requires a valid password pepper when deployed and validates it everywhere', () => {
    const { PASSWORD_PEPPERS: _p, PASSWORD_PEPPER_CURRENT_ID: _c, ...noPepper } = deployed;
    expect(() => loadApiEnv({ ...base, ...noPepper, APP_ENV: 'staging' })).toThrow(
      /PASSWORD_PEPPERS: required/,
    );
    expect(() =>
      loadApiEnv({ ...base, ...deployed, APP_ENV: 'staging', PASSWORD_PEPPER_CURRENT_ID: 'p9' }),
    ).toThrow(/must name a key/);
    expect(() =>
      loadApiEnv({ ...base, AUTH_MODE: 'local-dev', PASSWORD_PEPPERS: 'p1:dG9vLXNob3J0' }),
    ).toThrow(/≥ 32 bytes/);
    expect(() =>
      loadApiEnv({ ...base, AUTH_MODE: 'local-dev', PASSWORD_PEPPERS: deployed.PASSWORD_PEPPERS }),
    ).toThrow(/CURRENT_ID is required/);
    // Local development may run without a pepper.
    expect(loadApiEnv({ ...base, AUTH_MODE: 'local-dev' }).PASSWORD_PEPPERS).toBeUndefined();
  });

  it('requires real e-mail delivery and an OTP key when deployed; memory transport is local-only', () => {
    expect(() =>
      loadApiEnv({ ...base, ...deployed, APP_ENV: 'staging', EMAIL_TRANSPORT: 'memory' }),
    ).toThrow(/EMAIL_TRANSPORT must be brevo-smtp/);
    const { OTP_HMAC_KEY: _o, ...noOtp } = deployed;
    expect(() => loadApiEnv({ ...base, ...noOtp, APP_ENV: 'staging' })).toThrow(/OTP_HMAC_KEY/);
    expect(() =>
      loadApiEnv({ ...base, AUTH_MODE: 'local-dev', EMAIL_TRANSPORT: 'brevo-smtp' }),
    ).toThrow(/BREVO_SMTP_KEY/);
    expect(() =>
      loadApiEnv({
        ...base,
        ...deployed,
        APP_ENV: 'staging',
        EMAIL_FROM: 'KAREN <a@b>\r\nBcc: x@y',
      }),
    ).toThrow(/EMAIL_FROM/);
    expect(loadApiEnv({ ...base, AUTH_MODE: 'local-dev' }).EMAIL_TRANSPORT).toBe('memory');
  });

  it('never serves draft notices when deployed and requires a receipt key', () => {
    expect(() =>
      loadApiEnv({ ...base, ...deployed, APP_ENV: 'production', ALLOW_DRAFT_NOTICES: 'true' }),
    ).toThrow(/ALLOW_DRAFT_NOTICES/);
    const { CONSENT_RECEIPT_KEY: _c, ...noKey } = deployed;
    expect(() => loadApiEnv({ ...base, ...noKey, APP_ENV: 'staging' })).toThrow(
      /CONSENT_RECEIPT_KEY/,
    );
    expect(loadApiEnv({ ...base, ALLOW_DRAFT_NOTICES: 'true' }).ALLOW_DRAFT_NOTICES).toBe(true);
  });

  it('runs data-rights workflows durably when deployed, with a real cancellation window', () => {
    expect(() =>
      loadApiEnv({ ...base, ...deployed, APP_ENV: 'staging', DATA_RIGHTS_DISPATCH: 'manual' }),
    ).toThrow(/DATA_RIGHTS_DISPATCH/);
    expect(() =>
      loadApiEnv({ ...base, ...deployed, APP_ENV: 'staging', DATA_DELETION_GRACE_SECONDS: '60' }),
    ).toThrow(/at least one day/);
    expect(
      loadApiEnv({ ...base, DATA_DELETION_GRACE_SECONDS: '2' }).DATA_DELETION_GRACE_SECONDS,
    ).toBe(2);
  });

  it('keeps the staff realm off by default and refuses unsafe staff configuration', () => {
    expect(loadApiEnv(base).STAFF_AUTH_ENABLED).toBe(false);
    expect(() => loadApiEnv({ ...base, STAFF_AUTH_ENABLED: 'true' })).toThrow(/STAFF_DATABASE_URL/);
    const staff = {
      STAFF_AUTH_ENABLED: 'true',
      STAFF_DATABASE_URL: 'postgresql://s:p@localhost:5442/karen',
      STAFF_WEBAUTHN_RP_ID: 'admin.karen.example',
      STAFF_WEBAUTHN_ORIGINS: 'https://admin.karen.example',
    };
    expect(loadApiEnv({ ...base, ...staff }).STAFF_WEBAUTHN_ORIGINS).toEqual([
      'https://admin.karen.example',
    ]);
    expect(() => loadApiEnv({ ...base, ...staff, STAFF_DATABASE_URL: base.DATABASE_URL })).toThrow(
      /separate staff DB role/,
    );
    expect(() =>
      loadApiEnv({
        ...base,
        ...deployed,
        ...staff,
        APP_ENV: 'staging',
        STAFF_WEBAUTHN_ORIGINS: 'http://admin.local',
      }),
    ).toThrow(/https/);
  });
});
