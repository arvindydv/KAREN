import { useState } from 'react';
import { View } from 'react-native';
import { useApi } from '../auth/services';
import { MEMORY_COPY } from './memory/copy';
import { confirmMemoryRevoke } from './memory/dialogs';
import {
  Banner,
  Body,
  Caption,
  DeniedState,
  ErrorState,
  ListCard,
  LoadingState,
  Pill,
  ToggleRow,
} from '../components/primitives';
import { ApiRequestError, describeError, isDenied, unwrap } from '../lib/api-error';
import { reportError } from '../lib/error-reporting';
import { useMemoryStatus } from '../lib/memory-queries';
import {
  idempotencyKey,
  ifMatch,
  pickNotice,
  qk,
  useInvalidate,
  useMyConsents,
  useNotices,
  usePurposes,
} from '../lib/queries';

type Source = 'onboarding' | 'settings' | 'in_context';

/**
 * Purpose-specific consent toggles. Everything defaults OFF (`not_asked` = off). Purposes the
 * catalog marks `not_yet_available` are shown as "Coming later" and are NOT toggleable. Each
 * decision is sent with the privacy-notice version shown, `If-Match` of the purpose version and
 * a fresh Idempotency-Key.
 */
export function ConsentToggles({
  source,
  purposes: only,
}: {
  source: Source;
  /** Restrict to these purposes (onboarding shows only memory & proactivity). */
  purposes?: readonly string[];
}) {
  const api = useApi();
  const invalidate = useInvalidate();
  const catalog = usePurposes();
  const mine = useMyConsents();
  const notices = useNotices();
  // Phase 03: only used to decide whether the memory revoke dialog applies. Deliberately NOT part
  // of the loading/error gate below — consent choices must work even if memory status is down; an
  // unknown flag is treated as OFF (the pre-Phase 03 revoke, no memory dialog).
  const memoryStatus = useMemoryStatus();
  const memoryFeature = memoryStatus.data?.feature_enabled === true;
  const [busy, setBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ purpose: string; message: string } | null>(null);

  const queries = [catalog, mine, notices];
  if (queries.some((q) => q.isPending)) return <LoadingState label="Loading privacy choices" />;
  const failed = queries.find((q) => q.isError);
  if (failed?.error) {
    if (isDenied(failed.error)) return <DeniedState />;
    return (
      <ErrorState
        message={describeError(failed.error)}
        onRetry={() => queries.forEach((q) => void q.refetch())}
      />
    );
  }
  if (!catalog.data || !mine.data || !notices.data) return null;

  const notice = pickNotice(notices.data.items, 'privacy_notice');
  const states = new Map(mine.data.items.map((s) => [s.purpose, s]));
  const granted = (p: string) => states.get(p as never)?.decision === 'granted';
  const items = catalog.data.items.filter((p) => !only || only.includes(p.purpose));
  const titleOf = (p: string) => catalog.data.items.find((i) => i.purpose === p)?.title ?? p;

  /** Sends one decision. Resolves `true` only when the server accepted it. */
  const decide = async (purpose: string, next: boolean): Promise<boolean> => {
    if (!notice) return false;
    const current = states.get(purpose as never);
    const decision = next ? 'grant' : current?.decision === 'granted' ? 'revoke' : 'deny';
    setBusy(purpose);
    setRowError(null);
    let ok = false;
    try {
      await unwrap(
        api.PUT('/v1/me/consents/{purpose}', {
          params: {
            path: { purpose },
            header: {
              'If-Match': ifMatch(current?.version ?? 0),
              'Idempotency-Key': idempotencyKey(),
            },
          },
          body: { decision, notice_version: notice.version, source },
        }),
      );
      ok = true;
    } catch (err) {
      // Content-free context only (purpose codes are not personal data).
      reportError(err, { op: 'consent_decision', purpose, decision });
      setRowError({ purpose, message: describeError(err) });
      if (!(err instanceof ApiRequestError && err.code === 'PRECONDITION_FAILED')) return false;
    } finally {
      setBusy(null);
    }
    // Success (or stale version): reload, because revocations can cascade to dependants.
    await invalidate(qk.consents, qk.consentHistory);
    return ok;
  };

  /**
   * Phase 03 (D6): turning off "Remember things about me" — directly, or via the AI_PROCESSING
   * cascade — offers "also delete my memories now" (default: keep them paused). The delete is a
   * second call that needs no consent, made ONLY after the revoke succeeded (a failed revoke never
   * deletes anything); if it fails the memories stay suspended (safe) and the user is told where to
   * delete them. With the server memory flag off this is the pre-Phase 03 revoke (no dialog).
   */
  const requestDecision = (purpose: string, next: boolean) => {
    const revokesMemory =
      memoryFeature &&
      !next &&
      (purpose === 'MEMORY_STORAGE' || (purpose === 'AI_PROCESSING' && granted('MEMORY_STORAGE')));
    if (!revokesMemory) {
      void decide(purpose, next);
      return;
    }
    confirmMemoryRevoke((deleteNow) => {
      void (async () => {
        const revoked = await decide(purpose, next);
        if (!revoked || !deleteNow) return;
        try {
          await unwrap(
            api.POST('/v1/memory/clear', {
              params: { header: { 'Idempotency-Key': idempotencyKey() } },
              body: { scope: 'all' },
            }),
          );
        } catch (err) {
          reportError(err, { op: 'memory_clear_after_revoke', purpose });
          setRowError({ purpose, message: MEMORY_COPY.revokeDeleteFailed });
        }
      })();
    });
  };

  return (
    <View style={{ gap: 12 }}>
      {!notice ? (
        <Banner tone="warning">
          The privacy notice isn’t available right now, so choices can’t be changed. Try again
          later.
        </Banner>
      ) : notice.state === 'draft' ? (
        <Banner tone="warning">Draft — not legally reviewed. Shown for testing only.</Banner>
      ) : null}
      <ListCard>
        {items.map((p) => {
          if (p.availability === 'not_yet_available') {
            return (
              <View
                key={p.purpose}
                accessible
                accessibilityLabel={`${p.title}. Coming later.`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Body>{p.title}</Body>
                  <Caption>{p.description}</Caption>
                </View>
                <Pill label="Coming later" />
              </View>
            );
          }
          const on = granted(p.purpose);
          const missing = p.depends_on.filter((d) => !granted(d));
          const blocked = !on && missing.length > 0;
          return (
            <View key={p.purpose} style={{ gap: 4 }}>
              <ToggleRow
                label={p.title}
                description={p.description}
                value={on}
                disabled={!notice || busy !== null || blocked}
                {...(blocked
                  ? { disabledReason: `Turn on ${missing.map(titleOf).join(', ')} first.` }
                  : {})}
                onChange={(next) => requestDecision(p.purpose, next)}
              />
              {rowError?.purpose === p.purpose ? <ErrorState message={rowError.message} /> : null}
            </View>
          );
        })}
      </ListCard>
    </View>
  );
}
