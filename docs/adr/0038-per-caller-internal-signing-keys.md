# 0038 — Per-caller internal signing keys

- Status: **Proposed** (engineering, 2026-11-24). Needs owner acceptance before merge.
- Extends: ADR-0007 (internal service auth), ADR-0013 (replay cache, rotation window), ADR-0016
  (BFF-signed client IP). Closes residual L-06 / SR-AUTH-07 (`docs/phase-03/…`).

## Context

`INTERNAL_SERVICE_HMAC_SECRET` is one key shared by api, ai-service, temporal-worker, web, admin
(and the archived voice-agent, ADR-0035). `x-karen-caller` is not authenticated, so every holder of
the key can sign **any** internal call: a compromise of the internet-facing web or admin BFF could
forge worker-only steps (data-rights export/erasure, memory extraction run/abandon) and
api → ai-service calls (billable completions, memory extraction).

## Decision

1. **Each caller has its own key**, `INTERNAL_HMAC_SECRET_<CALLER>` for `API`, `TEMPORAL_WORKER`,
   `WEB`, `ADMIN` (≥ 32 chars, pairwise distinct and distinct from the legacy key — enforced at
   boot). The caller and the verifier read the same variable name; Terraform stores each key under
   the caller (`api/…`, `temporal-worker/…`, `web/…`, `admin/…`) and injects it only into that caller
   and the verifiers that accept it.
2. **Verifiers select the key by caller and enforce a per-route caller allow-list; deny by
   default.**
   - API `/internal/v1/data-rights/*` and `/internal/v1/memory/extraction-jobs/*`:
     `@InternalCallers('karen-temporal-worker')`. A route guarded by `InternalAuthGuard` without the
     decorator refuses every caller.
   - API forwarded client IP (`x-karen-client-ip`, no caller header): only the web and admin keys
     are tried; a worker/api key cannot vouch for an IP.
   - ai-service `/internal/*`: `karen-api` only (the archived voice-agent is refused).
   - Unknown or missing caller ⇒ no keys ⇒ 401.
3. **Rotation:** verifiers also accept `INTERNAL_HMAC_SECRET_<CALLER>_PREVIOUS`. All candidate keys
   are compared in constant time with no early exit.
4. **Unchanged:** signing string and header format (`t=<unix>,v1=<hex>` over
   `<t>.<METHOD>\n<path?query>\n<sha256(body)>`), ±300 s tolerance, cross-language vectors, and the
   one-time-use signature cache (fail closed).
5. **Legacy shared key, transitional only:**
   - `APP_ENV=local|test`: used as a _fallback_ for a caller that has no key of its own.
   - Deployed: honoured only with `INTERNAL_HMAC_ALLOW_LEGACY_SHARED=true`, which makes verifiers
     accept it in addition to the per-caller keys (and callers without their own key sign with it).
     Every deployed boot with the flag logs a warning. Without the flag, deployed services refuse to
     start unless their required per-caller keys are set.
   - No existing environment guard is relaxed (`KAREN_DEPLOYED_ARTIFACT`, local-dev auth, ai-service
     signature requirement in dev/staging/production).

## Migration (zero downtime)

1. Create the four per-caller secrets and set values out of band (distinct, ≥ 32 chars).
2. Deploy **ai-service** (verifier of the api) with `INTERNAL_HMAC_SECRET_API` and
   `INTERNAL_HMAC_ALLOW_LEGACY_SHARED=true` (Terraform default during the migration). The old api
   still signs with the legacy key and is accepted.
3. Deploy the **api** (verifier of worker/BFFs, caller of ai-service) with all four keys and the
   flag. It now signs to ai-service with its own key and accepts both legacy and per-caller
   signatures.
4. Deploy the **callers** temporal-worker, web, admin. They now sign with their own keys. Watch
   `internal_auth_rejected` (ai-service) and "Rejected internal request" (api) logs.
5. Set `internal_hmac_allow_legacy_shared = false`, remove `INTERNAL_SERVICE_HMAC_SECRET` from
   every task definition, redeploy, then delete `shared/INTERNAL_SERVICE_HMAC_SECRET`.

Order matters: the worker treats a 401 as non-retryable, so a caller must never switch keys before
its verifier accepts them.

## Consequences

- A compromised BFF can no longer forge worker or api calls; a compromised worker can no longer
  call ai-service; each key can be rotated or revoked on its own.
- The caller header is now effectively authenticated (the key is chosen by it, so a mismatch
  fails), but a caller can still claim any route on its own allow-list.
- More secrets to manage (4 + rotation partners). Admin's key is required by the api's Terraform
  wiring even when the admin app is disabled (same as `api/STAFF_DATABASE_URL`).
- Residual: the API itself holds the worker and BFF verification keys, so an API compromise can
  still forge worker calls to itself (no new exposure); mTLS / IAM-signed requests remain the
  longer-term option (ADR-0007).
- Reversal: set the flag back to `true` with the legacy key present; no data migration involved.
