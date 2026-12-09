/**
 * Per-caller internal signing secrets (ADR-0038, extends ADR-0007).
 *
 * Every internal caller signs with ITS OWN secret; every verifier holds a map caller → keys and
 * picks the keys by the caller (the `x-karen-caller` header, or — for the BFF-forwarded client
 * IP, which carries no caller header — the fixed set {web, admin}). A route accepts only the
 * callers on its allow-list; an unknown caller has no keys and is rejected (deny by default).
 *
 * The legacy shared secret (`INTERNAL_SERVICE_HMAC_SECRET`) is honoured only:
 *  - in APP_ENV local/test, as a FALLBACK for a caller that has no per-caller secret; or
 *  - anywhere, when `INTERNAL_HMAC_ALLOW_LEGACY_SHARED=true` (migration window; deployed boots
 *    log a warning). Then it is accepted IN ADDITION to the per-caller keys, so verifiers can be
 *    deployed before callers switch.
 *
 * Pure (no crypto, no I/O): signing and constant-time verification live in `@karen/domain/node`.
 * Messages returned here never contain secret values.
 */

export const INTERNAL_CALLERS = {
  api: 'karen-api',
  temporalWorker: 'karen-temporal-worker',
  web: 'karen-web',
  admin: 'karen-admin',
} as const;

export type InternalCallerId = (typeof INTERNAL_CALLERS)[keyof typeof INTERNAL_CALLERS];

/** Env var holding each caller's current secret. Caller and verifier read the same name. */
export const INTERNAL_CALLER_SECRET_ENV = {
  'karen-api': 'INTERNAL_HMAC_SECRET_API',
  'karen-temporal-worker': 'INTERNAL_HMAC_SECRET_TEMPORAL_WORKER',
  'karen-web': 'INTERNAL_HMAC_SECRET_WEB',
  'karen-admin': 'INTERNAL_HMAC_SECRET_ADMIN',
} as const satisfies Record<InternalCallerId, string>;

export const LEGACY_SHARED_SECRET_ENV = 'INTERNAL_SERVICE_HMAC_SECRET';
export const ALLOW_LEGACY_SHARED_ENV = 'INTERNAL_HMAC_ALLOW_LEGACY_SHARED';
export const MIN_INTERNAL_SECRET_LENGTH = 32;

const ALL_CALLERS = Object.values(INTERNAL_CALLERS) as InternalCallerId[];

export const isInternalCallerId = (value: unknown): value is InternalCallerId =>
  typeof value === 'string' && (ALL_CALLERS as string[]).includes(value);

export interface CallerSecrets {
  current: string | undefined;
  /** Verifier-side only, during a rotation window. */
  previous: string | undefined;
}

export interface InternalAuthConfig {
  appEnv: string;
  legacyShared: string | undefined;
  allowLegacyShared: boolean;
  callers: Record<InternalCallerId, CallerSecrets>;
}

/** Raw values as read from the environment (empty strings are treated as unset). */
export type InternalAuthEnvValues = { readonly APP_ENV: string } & Readonly<
  Record<string, unknown>
>;

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const isLocalOrTest = (appEnv: string): boolean => appEnv === 'local' || appEnv === 'test';

export function internalAuthConfigFrom(env: InternalAuthEnvValues): InternalAuthConfig {
  const flag = env[ALLOW_LEGACY_SHARED_ENV];
  const callers = {} as Record<InternalCallerId, CallerSecrets>;
  for (const caller of ALL_CALLERS) {
    const name = INTERNAL_CALLER_SECRET_ENV[caller];
    callers[caller] = { current: str(env[name]), previous: str(env[`${name}_PREVIOUS`]) };
  }
  return {
    appEnv: env.APP_ENV,
    legacyShared: str(env[LEGACY_SHARED_SECRET_ENV]),
    allowLegacyShared: flag === true || flag === 'true' || flag === '1',
    callers,
  };
}

/** Whether the legacy shared secret may be used at all in this configuration. */
export const legacySharedPermitted = (config: InternalAuthConfig): boolean =>
  config.allowLegacyShared || isLocalOrTest(config.appEnv);

/**
 * Keys a verifier accepts for `caller` (current, previous, then legacy when permitted).
 * Empty ⇒ reject. An unrecognised caller always yields no keys.
 */
export function verificationKeys(config: InternalAuthConfig, caller: unknown): string[] {
  if (!isInternalCallerId(caller)) return [];
  const own = config.callers[caller];
  const keys = [own.current, own.previous].filter((k): k is string => k !== undefined);
  const legacyAllowed =
    config.allowLegacyShared || (isLocalOrTest(config.appEnv) && keys.length === 0);
  if (legacyAllowed && config.legacyShared !== undefined) keys.push(config.legacyShared);
  return [...new Set(keys)];
}

/** The secret `caller` signs with: its own, else the legacy shared one when permitted. */
export function signingSecret(
  config: InternalAuthConfig,
  caller: InternalCallerId,
): string | undefined {
  return (
    config.callers[caller].current ??
    (legacySharedPermitted(config) ? config.legacyShared : undefined)
  );
}

/**
 * Configuration problems. `required` lists the callers whose secret this service must hold when
 * deployed (to sign with, or to verify); a required caller is satisfied by its own secret, or by
 * the legacy shared secret only while INTERNAL_HMAC_ALLOW_LEGACY_SHARED=true.
 */
export function internalAuthConfigIssues(
  config: InternalAuthConfig,
  required: readonly InternalCallerId[],
): string[] {
  const issues: string[] = [];
  const deployed = !isLocalOrTest(config.appEnv);
  const tooShort = (v: string | undefined) =>
    v !== undefined && v.length < MIN_INTERNAL_SECRET_LENGTH;
  if (tooShort(config.legacyShared)) {
    issues.push(`${LEGACY_SHARED_SECRET_ENV} must be at least ${MIN_INTERNAL_SECRET_LENGTH} chars`);
  }
  for (const caller of ALL_CALLERS) {
    const name = INTERNAL_CALLER_SECRET_ENV[caller];
    const { current, previous } = config.callers[caller];
    if (tooShort(current))
      issues.push(`${name} must be at least ${MIN_INTERNAL_SECRET_LENGTH} chars`);
    if (tooShort(previous)) {
      issues.push(`${name}_PREVIOUS must be at least ${MIN_INTERNAL_SECRET_LENGTH} chars`);
    }
    if (previous !== undefined && current === undefined) {
      issues.push(`${name}_PREVIOUS requires ${name}`);
    }
  }
  if (deployed) {
    for (const caller of required) {
      const satisfied =
        config.callers[caller].current !== undefined ||
        (config.allowLegacyShared && config.legacyShared !== undefined);
      if (!satisfied) {
        issues.push(
          `${INTERNAL_CALLER_SECRET_ENV[caller]}: required (>= ${MIN_INTERNAL_SECRET_LENGTH} chars) when deployed` +
            ` (or ${LEGACY_SHARED_SECRET_ENV} with ${ALLOW_LEGACY_SHARED_ENV}=true during migration)`,
        );
      }
    }
  }
  // Isolation is void if two callers (or a caller and the legacy key) share a value.
  const owners = new Map<string, string>();
  const claim = (value: string | undefined, name: string) => {
    if (value === undefined) return;
    const other = owners.get(value);
    if (other !== undefined) issues.push(`${name} must differ from ${other}`);
    else owners.set(value, name);
  };
  claim(config.legacyShared, LEGACY_SHARED_SECRET_ENV);
  for (const caller of ALL_CALLERS) {
    const name = INTERNAL_CALLER_SECRET_ENV[caller];
    claim(config.callers[caller].current, name);
    claim(config.callers[caller].previous, `${name}_PREVIOUS`);
  }
  return issues;
}

/** Non-fatal boot warnings (values never included). */
export function internalAuthWarnings(config: InternalAuthConfig): string[] {
  if (isLocalOrTest(config.appEnv) || !config.allowLegacyShared) return [];
  return [
    `${ALLOW_LEGACY_SHARED_ENV}=true: the legacy shared internal secret is still accepted; ` +
      'any holder can sign as any caller. Finish the per-caller migration (ADR-0038).',
  ];
}
