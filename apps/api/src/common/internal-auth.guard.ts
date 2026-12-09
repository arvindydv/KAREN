import { createHash } from 'node:crypto';
import { INTERNAL_CALLER_HEADER, INTERNAL_SIGNATURE_HEADER } from '@karen/ai-model-contracts';
import {
  type InternalAuthConfig,
  type InternalCallerId,
  internalAuthConfigFrom,
  isInternalCallerId,
  verificationKeys,
} from '@karen/domain';
import { internalRequestSigningString, verifyTimestampedWithAnyKey } from '@karen/domain/node';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { API_ENV } from '../config/config.module.js';
import type { ApiEnv } from '../config/env.js';
import { RedisService } from '../infrastructure/redis/redis.service.js';
import { ApiError } from './api-error.js';

const TOLERANCE_SECONDS = 300;
export const ALLOWED_CALLERS = 'karen:internal-allowed-callers';

/**
 * Per-route caller allow-list for InternalAuthGuard (ADR-0038). Apply to the controller or the
 * handler; a route without it is refused (deny by default).
 */
export const InternalCallers = (...callers: [InternalCallerId, ...InternalCallerId[]]) =>
  SetMetadata(ALLOWED_CALLERS, callers);

/**
 * Authenticates service-to-service calls to /internal/* (ADR-0007, ADR-0038): the caller named in
 * `x-karen-caller` must be on the route's @InternalCallers allow-list, and the timestamped HMAC
 * over `METHOD\npath?query\nsha256(body)` must verify with THAT caller's key (current or
 * previous; the legacy shared key only under the rules in @karen/domain internal-auth). ±5 min
 * tolerance and replay rejection inside the window (Redis SET NX; Redis down ⇒ deny). Internal
 * routes are also blocked at the edge (ALB path rules); this guard is the authoritative check.
 */
@Injectable()
export class InternalAuthGuard implements CanActivate {
  private readonly logger = new Logger(InternalAuthGuard.name);

  private readonly keys: InternalAuthConfig;

  constructor(
    @Inject(API_ENV) env: ApiEnv,
    private readonly redis: RedisService,
    private readonly reflector: Reflector,
  ) {
    this.keys = internalAuthConfigFrom(env);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const rawCaller = request.headers[INTERNAL_CALLER_HEADER];
    const caller = Array.isArray(rawCaller) ? rawCaller[0] : rawCaller;
    const deny = (reason: string) => {
      // The caller id is a public service name (not a secret); unknown values are not echoed.
      this.logger.warn(
        { reason, caller: isInternalCallerId(caller) ? caller : 'unknown' },
        'Rejected internal request',
      );
      return new ApiError('UNAUTHENTICATED', 'Authentication is required.');
    };
    const allowed =
      this.reflector.getAllAndOverride<InternalCallerId[] | undefined>(ALLOWED_CALLERS, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    if (!isInternalCallerId(caller) || !allowed.includes(caller)) throw deny('caller_not_allowed');
    const secrets = verificationKeys(this.keys, caller);
    if (secrets.length === 0) throw deny('not_configured');
    const header = request.headers[INTERNAL_SIGNATURE_HEADER];
    const body =
      typeof request.body === 'string'
        ? request.body
        : request.body
          ? JSON.stringify(request.body)
          : '';
    const result = verifyTimestampedWithAnyKey({
      secrets,
      payload: internalRequestSigningString(request.method, request.url, body),
      header: Array.isArray(header) ? header[0] : header,
      nowUnixSeconds: Math.floor(Date.now() / 1000),
      toleranceSeconds: TOLERANCE_SECONDS,
    });
    if (!result.ok) throw deny(result.reason);
    const key = `karen:internal-replay:${createHash('sha256').update(String(header)).digest('hex').slice(0, 40)}`;
    let fresh: string | null;
    try {
      fresh = await this.redis.client.set(key, '1', 'EX', TOLERANCE_SECONDS * 2, 'NX');
    } catch (error) {
      this.logger.warn({ err: error }, 'Replay store unavailable; denying internal request');
      throw new ApiError('DEPENDENCY_UNAVAILABLE', 'Temporarily unavailable.', { retryable: true });
    }
    if (fresh !== 'OK') throw deny('replayed');
    return true;
  }
}
