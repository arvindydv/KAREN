import { describe, expect, it } from 'vitest';
import { clientIpSigningSecret, getServerEnv, publicEnv } from './env';

describe('public env', () => {
  it('contains only NEXT_PUBLIC_ values and no API address (the browser talks only to the BFF)', () => {
    expect(Object.keys(publicEnv).every((k) => k.startsWith('NEXT_PUBLIC_'))).toBe(true);
    expect(Object.keys(publicEnv)).not.toContain('NEXT_PUBLIC_API_BASE_URL');
  });
});

describe('server env', () => {
  it('defaults the internal API URL to local', () => {
    const env = getServerEnv({});
    expect(env.API_INTERNAL_BASE_URL).toBe('http://localhost:4100');
    expect(env.APP_ENV).toBe('local');
  });

  it('refuses a deployed artifact without an explicit APP_ENV', () => {
    expect(() => getServerEnv({ KAREN_DEPLOYED_ARTIFACT: 'true' })).toThrow(/APP_ENV/);
  });
});

describe('server env: client-IP signing secret (ADR-0038)', () => {
  const deployed = { APP_ENV: 'production', WEB_PUBLIC_ORIGIN: 'https://app.karen.test' };
  const WEB = 'test-only-web-secret-0123456789abcdef0123';
  const LEGACY = 'test-only-legacy-shared-secret-0123456789';

  it('requires the web BFF’s own key outside local/test so users never share one bucket', () => {
    expect(() => getServerEnv(deployed)).toThrow(/INTERNAL_HMAC_SECRET_WEB/);
    const env = getServerEnv({ ...deployed, INTERNAL_HMAC_SECRET_WEB: WEB });
    expect(clientIpSigningSecret(env)).toBe(WEB);
    expect(clientIpSigningSecret(getServerEnv({ APP_ENV: 'local' }))).toBeUndefined();
  });

  it('uses the legacy shared key when deployed only behind the migration flag', () => {
    expect(() => getServerEnv({ ...deployed, INTERNAL_SERVICE_HMAC_SECRET: LEGACY })).toThrow(
      /INTERNAL_HMAC_SECRET_WEB/,
    );
    const env = getServerEnv({
      ...deployed,
      INTERNAL_SERVICE_HMAC_SECRET: LEGACY,
      INTERNAL_HMAC_ALLOW_LEGACY_SHARED: 'true',
    });
    expect(clientIpSigningSecret(env)).toBe(LEGACY);
  });

  it('prefers its own key over the legacy one; local falls back to legacy', () => {
    expect(
      clientIpSigningSecret(
        getServerEnv({
          APP_ENV: 'local',
          INTERNAL_SERVICE_HMAC_SECRET: LEGACY,
          INTERNAL_HMAC_SECRET_WEB: WEB,
        }),
      ),
    ).toBe(WEB);
    expect(
      clientIpSigningSecret(
        getServerEnv({ APP_ENV: 'local', INTERNAL_SERVICE_HMAC_SECRET: LEGACY }),
      ),
    ).toBe(LEGACY);
  });
});
