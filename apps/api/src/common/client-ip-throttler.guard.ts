import { INTERNAL_CALLERS, internalAuthConfigFrom, verificationKeys } from '@karen/domain';
import { CLIENT_IP_HEADER, CLIENT_IP_SIGNATURE_HEADER, verifyClientIp } from '@karen/domain/node';
import { Inject, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { API_ENV } from '../config/config.module.js';
import type { ApiEnv } from '../config/env.js';

type TrackerRequest = { ip?: string; headers?: Record<string, string | string[] | undefined> };

const first = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

/**
 * Rate-limit key = the END-USER IP. Requests relayed by the web/admin BFF carry the user's IP
 * signed with that BFF's own key (INTERNAL_HMAC_SECRET_WEB / _ADMIN, ADR-0038; see
 * @karen/domain/node client-ip.ts). Only the web and admin keys are accepted — a worker or API
 * key cannot vouch for a client IP. The forwarded IP is used only
 * when the signature verifies within 60 s. Anything unsigned, forged or stale falls back to the
 * socket address resolved through API_TRUSTED_PROXY_HOPS — so the header cannot be abused to
 * dodge limits, and BFF users do not all share the BFF's single bucket.
 */
@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  // Property injection: ThrottlerGuard owns the constructor signature.
  @Inject(API_ENV) private readonly env!: ApiEnv;
  private bffKeys: string[] | undefined;

  /** Web + admin keys (current, previous, legacy when permitted). Computed once, lazily. */
  private clientIpKeys(): string[] {
    if (this.bffKeys === undefined) {
      const config = internalAuthConfigFrom(this.env);
      this.bffKeys = [
        ...new Set([
          ...verificationKeys(config, INTERNAL_CALLERS.web),
          ...verificationKeys(config, INTERNAL_CALLERS.admin),
        ]),
      ];
    }
    return this.bffKeys;
  }

  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const request = req as TrackerRequest;
    const secrets = this.clientIpKeys();
    if (secrets.length > 0 && request.headers) {
      const ip = verifyClientIp({
        secret: secrets,
        ip: first(request.headers[CLIENT_IP_HEADER]),
        signature: first(request.headers[CLIENT_IP_SIGNATURE_HEADER]),
        nowUnixSeconds: Math.floor(Date.now() / 1000),
      });
      if (ip) return Promise.resolve(ip);
    }
    return Promise.resolve(request.ip ?? 'unknown');
  }
}
