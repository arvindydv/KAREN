import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  CLIENT_IP_HEADER,
  CLIENT_IP_SIGNATURE_HEADER,
  internalRequestSigningString,
  signClientIp,
  signTimestamped,
} from '@karen/domain/node';
import { describe, expect, it } from 'vitest';
import { loadApiEnv } from '../config/env.js';
import type { RedisService } from '../infrastructure/redis/redis.service.js';
import { ClientIpThrottlerGuard } from './client-ip-throttler.guard.js';
import { ALLOWED_CALLERS, InternalAuthGuard } from './internal-auth.guard.js';

const WORKER = 'test-only-worker-secret-0123456789abcdef';
const WORKER_OLD = 'test-only-worker-secret-previous-0123456789';
const WEB = 'test-only-web-secret-0123456789abcdef0123';
const ADMIN = 'test-only-admin-secret-0123456789abcdef01';
const API = 'test-only-api-secret-0123456789abcdef0123';
const LEGACY = 'test-only-legacy-shared-secret-0123456789';
const PATH = '/internal/v1/data-rights/00000000-0000-4000-8000-000000000001/erase';

const env = (overrides: Record<string, string> = {}) =>
  loadApiEnv({
    APP_ENV: 'test',
    DATABASE_URL: 'postgresql://x',
    REDIS_URL: 'redis://x',
    INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: WORKER,
    INTERNAL_HMAC_SECRET_WEB: WEB,
    INTERNAL_HMAC_SECRET_ADMIN: ADMIN,
    INTERNAL_HMAC_SECRET_API: API,
    ...overrides,
  });

/** In-memory SET NX so replay protection behaves as in Redis. */
const fakeRedis = (): RedisService => {
  const seen = new Set<string>();
  return {
    client: {
      set: (key: string) => {
        if (seen.has(key)) return Promise.resolve(null);
        seen.add(key);
        return Promise.resolve('OK');
      },
    },
  } as unknown as RedisService;
};

let clock = Math.floor(Date.now() / 1000);
const headers = (secret: string, caller: string | undefined, t = clock++) => ({
  'x-karen-signature': signTimestamped(secret, internalRequestSigningString('POST', PATH, ''), t),
  ...(caller === undefined ? {} : { 'x-karen-caller': caller }),
});

const ctx = (requestHeaders: Record<string, string>, allowed?: string[]): ExecutionContext => {
  const handler = () => undefined;
  if (allowed) Reflect.defineMetadata(ALLOWED_CALLERS, allowed, handler);
  return {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({
      getRequest: () => ({ method: 'POST', url: PATH, body: undefined, headers: requestHeaders }),
    }),
  } as unknown as ExecutionContext;
};

const guard = (overrides: Record<string, string> = {}) =>
  new InternalAuthGuard(env(overrides), fakeRedis(), new Reflector());
const WORKER_ONLY = ['karen-temporal-worker'];

describe('InternalAuthGuard — per-caller secrets (ADR-0038)', () => {
  it('accepts the worker signing with its own secret on a worker-only route', async () => {
    await expect(
      guard().canActivate(ctx(headers(WORKER, 'karen-temporal-worker'), WORKER_ONLY)),
    ).resolves.toBe(true);
  });

  it('rejects a web-BFF key on a worker route, whatever caller it claims', async () => {
    const g = guard();
    await expect(g.canActivate(ctx(headers(WEB, 'karen-web'), WORKER_ONLY))).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
    // Claiming to be the worker does not help: the worker's key is selected, not the web key.
    await expect(
      g.canActivate(ctx(headers(WEB, 'karen-temporal-worker'), WORKER_ONLY)),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(
      g.canActivate(ctx(headers(API, 'karen-temporal-worker'), WORKER_ONLY)),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('denies unknown/missing callers and routes without an allow-list', async () => {
    const g = guard();
    await expect(g.canActivate(ctx(headers(WORKER, 'voice-agent'), WORKER_ONLY))).rejects.toThrow();
    await expect(g.canActivate(ctx(headers(WORKER, undefined), WORKER_ONLY))).rejects.toThrow();
    await expect(g.canActivate(ctx(headers(WORKER, 'karen-temporal-worker')))).rejects.toThrow();
  });

  it('accepts the previous key during rotation; rejects a replayed signature', async () => {
    const g = guard({ INTERNAL_HMAC_SECRET_TEMPORAL_WORKER_PREVIOUS: WORKER_OLD });
    const h = headers(WORKER_OLD, 'karen-temporal-worker');
    await expect(g.canActivate(ctx(h, WORKER_ONLY))).resolves.toBe(true);
    await expect(g.canActivate(ctx(h, WORKER_ONLY))).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
    await expect(
      guard().canActivate(ctx(headers(WORKER_OLD, 'karen-temporal-worker'), WORKER_ONLY)),
    ).rejects.toThrow();
  });

  it('legacy shared secret: local/test fallback only when the caller has no own secret', async () => {
    const withOwn = guard({ INTERNAL_SERVICE_HMAC_SECRET: LEGACY });
    await expect(
      withOwn.canActivate(ctx(headers(LEGACY, 'karen-temporal-worker'), WORKER_ONLY)),
    ).rejects.toThrow();
    const fallback = guard({
      INTERNAL_SERVICE_HMAC_SECRET: LEGACY,
      INTERNAL_HMAC_SECRET_TEMPORAL_WORKER: '',
    });
    await expect(
      fallback.canActivate(ctx(headers(LEGACY, 'karen-temporal-worker'), WORKER_ONLY)),
    ).resolves.toBe(true);
  });

  it('legacy shared secret is honoured when deployed only with the migration flag', async () => {
    const deployed = (flag: string) =>
      new InternalAuthGuard(
        {
          ...env({ INTERNAL_SERVICE_HMAC_SECRET: LEGACY }),
          APP_ENV: 'staging',
          INTERNAL_HMAC_ALLOW_LEGACY_SHARED: flag === 'true',
        },
        fakeRedis(),
        new Reflector(),
      );
    await expect(
      deployed('false').canActivate(ctx(headers(LEGACY, 'karen-temporal-worker'), WORKER_ONLY)),
    ).rejects.toThrow();
    await expect(
      deployed('true').canActivate(ctx(headers(LEGACY, 'karen-temporal-worker'), WORKER_ONLY)),
    ).resolves.toBe(true);
  });
});

describe('ClientIpThrottlerGuard — only web/admin keys vouch for a forwarded IP', () => {
  const tracker = (secret: string) => {
    const g = Object.create(ClientIpThrottlerGuard.prototype) as ClientIpThrottlerGuard;
    Object.assign(g, { env: env() });
    const ip = '203.0.113.9';
    const req = {
      ip: '10.0.0.1',
      headers: {
        [CLIENT_IP_HEADER]: ip,
        [CLIENT_IP_SIGNATURE_HEADER]: signClientIp(secret, ip, Math.floor(Date.now() / 1000)),
      },
    };
    return (g as unknown as { getTracker(r: unknown): Promise<string> }).getTracker(req);
  };

  it('uses the signed IP for web and admin signatures', async () => {
    await expect(tracker(WEB)).resolves.toBe('203.0.113.9');
    await expect(tracker(ADMIN)).resolves.toBe('203.0.113.9');
  });

  it('ignores signatures made with worker/api keys (falls back to the socket address)', async () => {
    await expect(tracker(WORKER)).resolves.toBe('10.0.0.1');
    await expect(tracker(API)).resolves.toBe('10.0.0.1');
  });
});
