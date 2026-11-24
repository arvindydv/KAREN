# Internal service authentication

See ADR-0007 for the decision and ADR-0038 (Proposed) for per-caller keys. Implementation:

- Key selection / legacy rules (TS): `@karen/domain` → `internal-auth.ts` (`verificationKeys`, `signingSecret`, `internalAuthConfigIssues`).
- Signers (TS): `@karen/domain/node` → `internalRequestSigningString`, `signTimestamped`; used by `apps/api/src/infrastructure/ai/ai-service.client.ts` (as `karen-api`) and `apps/temporal-worker/src/activities/*` (as `karen-temporal-worker`); web/admin sign the forwarded client IP (`signClientIp`).
- Verifiers: API `apps/api/src/common/internal-auth.guard.ts` (`@InternalCallers(...)` allow-list per route) and `client-ip-throttler.guard.ts` (web/admin keys only); Python `apps/ai-service/src/karen_ai/api/dependencies.py` + `core/internal_auth.py` (`karen-api` only), applied to every `/internal/*` route.
- Shared vectors: `packages/test-fixtures/fixtures/internal-auth/signature-vectors.json` (TEST-ONLY secret).

Headers: `x-karen-signature: t=<unix seconds>,v1=<hex>`, `x-karen-caller: <service>`, `x-request-id`.
Signed message: `<t>.<METHOD>\n<path?query>\n<sha256 hex of raw body bytes>`; tolerance 300 s.

Replay protection (ADR-0013): after a signature verifies, POST/PUT/PATCH/DELETE requests claim it in Redis (`SET NX EX 601`, key `karen:internal-auth:seen:<sig>`); a second use is rejected with 401. If Redis is unreachable the request is refused (503, retryable). Callers re-sign every attempt, so retries are unaffected.

Per-caller keys (ADR-0038): each caller signs with `INTERNAL_HMAC_SECRET_<CALLER>`; the verifier picks the keys of the caller named in `x-karen-caller` and rejects callers not on the route's allow-list, so a key only works as its own caller. The legacy shared `INTERNAL_SERVICE_HMAC_SECRET` is honoured only in local/test (fallback for a caller without its own key) or while `INTERNAL_HMAC_ALLOW_LEGACY_SHARED=true` (deployed boots warn). Residual: a caller may still call every route on its own allow-list; mTLS / IAM-signed requests remain the longer-term option.

## Migration from the shared secret (ADR-0038)

1. Create `api/INTERNAL_HMAC_SECRET_API`, `temporal-worker/INTERNAL_HMAC_SECRET_TEMPORAL_WORKER`, `web/INTERNAL_HMAC_SECRET_WEB`, `admin/INTERNAL_HMAC_SECRET_ADMIN` (distinct, `openssl rand -hex 32`) and set values out of band.
2. Open the legacy window: in Terraform, set `internal_hmac_allow_legacy_shared = true` **and** a future `internal_hmac_legacy_window_expires`. The default is `false`, and a plan without an expiry, or after it, fails. Deploy ai-service with `INTERNAL_HMAC_SECRET_API`. Only api, ai-service, temporal-worker, web and admin receive the legacy key; provider-worker and voice-agent never do.
3. Deploy the api (all four keys + flag): it now signs to ai-service with its own key and accepts legacy and per-caller signatures.
4. Gate: proceed only after the ai-service and api deploys from steps 2–3 are confirmed running and show no rejections for 15 minutes. A worker that receives a 401 fails its data-rights workflow permanently. Then deploy temporal-worker, web and admin: they now sign with their own keys. Confirm there are no rejection spikes.
5. Close the window with `internal_hmac_allow_legacy_shared = false` (the default). This removes `INTERNAL_SERVICE_HMAC_SECRET` from every task definition. Redeploy all, then delete `shared/INTERNAL_SERVICE_HMAC_SECRET`.

Never switch a caller before its verifier accepts the new key: the worker treats 401 as non-retryable.

## Rotation runbook (zero downtime, one caller at a time)

1. Generate a new ≥32-char random secret (e.g. `openssl rand -hex 32`). Never paste it into tickets or chat.
2. Verifier(s) of that caller (ai-service for `API`; api for `TEMPORAL_WORKER`/`WEB`/`ADMIN`): set `INTERNAL_HMAC_SECRET_<CALLER>_PREVIOUS` = old value and `INTERNAL_HMAC_SECRET_<CALLER>` = new value; deploy. They now accept both keys.
3. The caller: update its `INTERNAL_HMAC_SECRET_<CALLER>` to the new value; redeploy.
4. Confirm no rejection spikes; after ≥ 10 minutes remove `_PREVIOUS` and redeploy the verifier(s).
5. Record the rotation (date, operator, caller) in the audit/ops log. Rotate on staff departure, suspected exposure, or at least every 180 days.

Note: Terraform injects one Secrets Manager entry per caller into both the caller and its verifiers; during step 2 the verifier's task definition must take the new value from a temporary secret (and `_PREVIOUS` from the current one) so the caller keeps the old value until step 3.
