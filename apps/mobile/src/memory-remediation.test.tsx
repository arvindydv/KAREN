import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Conversation, MemoryItem, MemoryStatusResponse } from '@karen/api-contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type * as ReactNative from 'react-native';
import { Alert } from 'react-native';
import MemoryDetailScreen from '../app/(app)/settings/memory/[id]';
import MemoryScreen from '../app/(app)/settings/memory/index';
import { createAppServices, ServicesProvider, type AppServices } from './auth/services';
import { ConsentToggles } from './features/consent-toggles';
import { ChatMemoryChips } from './features/memory/chat-memory';
import { MEMORY_COPY } from './features/memory/copy';
import { memoryKeys } from './lib/memory-queries';
import { createInMemoryCredentialStore } from './lib/secure-storage';

/**
 * Phase 03 / M6 review remediation (PR #61): revoke-and-delete ordering, flag gating of the revoke
 * dialog, honest "delete all" copy on the restore card, restore gating on the detail screen and
 * multi-item Undo.
 */
const MID = '3f2b6f6e-6d4c-4b7a-9a52-2a8b1c7d9e10';
const MID2 = '4a3c7e7f-7e5d-4c8b-8b63-3b9c2d8e0f21';
const MID3 = '5b4d8f80-8f6e-4d9c-9c74-4cad3e9f1032';
const CID = '9b2f0c1e-1d6a-4c2b-8f0e-3a5b6c7d8e9f';

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual<typeof ReactNative>('react-native');
  return {
    useRouter: () => ({
      push: jest.fn(),
      replace: jest.fn(),
      back: jest.fn(),
      canGoBack: () => true,
    }),
    useLocalSearchParams: () => ({ id: '3f2b6f6e-6d4c-4b7a-9a52-2a8b1c7d9e10' }),
    Redirect: ({ href }: { href: string }) => <Text>{`redirect:${href}`}</Text>,
  };
});

type Route = (req: Request, body: unknown) => Response | undefined;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const apiError = (status: number, code: string, message: string) =>
  json(status, { error: { code, message, correlation_id: 'c', retryable: false } });

const memStatus = (over: Partial<MemoryStatusResponse> = {}): MemoryStatusResponse => ({
  feature_enabled: true,
  consent: 'eligible',
  ask_before_saving: false,
  counts: { active: 1, suspended: 0, pending_suggestions: 0 },
  limits: { max_active_items: 500, max_pending_suggestions: 50 },
  ...over,
});
const item = (over: Partial<MemoryItem> = {}): MemoryItem => ({
  id: MID,
  kind: 'preference',
  slot: 'diet',
  subject: 'self',
  subject_label: null,
  text: "I'm vegetarian",
  status: 'active',
  pinned: false,
  origin: 'explicit_request',
  provenance: {
    source_conversation_id: CID,
    source_message_id: null,
    source_excerpt: "Remember that I'm vegetarian",
    said_at: '2026-11-20T10:00:00.000Z',
    confirmed_at: '2026-11-20T10:00:05.000Z',
    edited_at: null,
  },
  expires_at: null,
  last_used_at: null,
  revision_count: 0,
  created_at: '2026-11-20T10:00:05.000Z',
  updated_at: '2026-11-20T10:00:05.000Z',
  version: 0,
  ...over,
});
const conversation = (over: Partial<Conversation> = {}): Conversation => ({
  id: CID,
  title: 'Dinner',
  locale: 'en-IN',
  mode: 'standard',
  pinned: false,
  archived: false,
  archived_at: null,
  last_message_at: null,
  expires_at: null,
  created_at: '2026-11-21T09:00:00.000Z',
  updated_at: '2026-11-21T09:00:00.000Z',
  version: 3,
  memory_enabled: true,
  memory_status: 'on',
  ...over,
});

function fakeApi(routes: Record<string, Route>) {
  const calls: { method: string; path: string; headers: Headers; body: unknown }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const path = new URL(req.url).pathname;
    const text = await req.text();
    const body: unknown = text ? JSON.parse(text) : undefined;
    calls.push({ method: req.method, path, headers: req.headers, body });
    return routes[`${req.method} ${path}`]?.(req, body) ?? apiError(404, 'NOT_FOUND', 'Not found');
  };
  return { fetch: fetchImpl, calls };
}

let services: AppServices;
let client: QueryClient | undefined;
async function renderWith(ui: ReactNode, routes: Record<string, Route>) {
  const api = fakeApi(routes);
  services = createAppServices({
    store: createInMemoryCredentialStore(),
    fetch: api.fetch,
    baseUrl: 'http://api.test',
    platform: 'android',
  });
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { gcTime: Infinity },
    },
  });
  const utils = await render(
    <QueryClientProvider client={client}>
      <ServicesProvider services={services} restoreOnMount={false}>
        {ui}
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return { ...utils, calls: api.calls };
}

let logSpies: jest.SpiedFunction<typeof console.log>[] = [];
beforeEach(() => {
  jest.clearAllMocks();
  logSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    jest.spyOn(console, m).mockImplementation(() => undefined),
  ) as jest.SpiedFunction<typeof console.log>[];
});
afterEach(() => {
  // Memory text never reaches device logs, including the new error-reporting paths.
  for (const spy of logSpies) {
    expect(JSON.stringify(spy.mock.calls)).not.toContain('vegetarian');
    spy.mockRestore();
  }
  jest.restoreAllMocks();
  services?.session.dispose();
  client?.clear();
});

describe('Revoking memory consent (consent toggles)', () => {
  const consentRoutes = (
    memoryFlag: boolean,
    put: Route = () =>
      json(200, {
        state: {
          purpose: 'MEMORY_STORAGE',
          decision: 'revoked',
          version: 2,
          decided_at: '2026-11-22T10:00:00.000Z',
          notice_version: '0.1.0',
        },
        receipts: [],
      }),
  ): Record<string, Route> => ({
    'GET /v1/consent/purposes': () =>
      json(200, {
        items: [
          {
            purpose: 'MEMORY_STORAGE',
            title: 'Memory',
            description: 'Remember what you share.',
            availability: 'available',
            depends_on: [],
            legal_basis_status: 'pending_legal_review',
          },
        ],
      }),
    'GET /v1/me/consents': () =>
      json(200, {
        items: [
          {
            purpose: 'MEMORY_STORAGE',
            decision: 'granted',
            version: 1,
            decided_at: '2026-11-20T10:00:00.000Z',
            notice_version: '0.1.0',
          },
        ],
      }),
    'GET /v1/consent/notices': () =>
      json(200, {
        items: [
          {
            kind: 'privacy_notice',
            locale: 'en-IN',
            version: '0.1.0',
            state: 'draft',
            effective_from: null,
            content_sha256: 'abc',
          },
        ],
      }),
    'GET /v1/memory/status': () => json(200, memStatus({ feature_enabled: memoryFlag })),
    'PUT /v1/me/consents/MEMORY_STORAGE': put,
    'POST /v1/memory/clear': () =>
      json(200, { items_deleted: 1, suggestions_deleted: 0, pending_saves_canceled: 0 }),
  });

  /** Picks "Turn off and delete my memories" in the revoke dialog. */
  const chooseDelete = () =>
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === MEMORY_COPY.revokeDelete)?.onPress?.();
    });

  async function turnOff() {
    const toggle = await screen.findByRole('switch', { name: 'Memory' });
    await waitFor(() => expect(client!.getQueryState(memoryKeys.status)?.status).toBe('success'));
    await fireEvent(toggle, 'valueChange', false);
  }

  it('revoke succeeds → then clears scope=all (revoke strictly first)', async () => {
    const alert = chooseDelete();
    const { calls } = await renderWith(<ConsentToggles source="settings" />, consentRoutes(true));
    await turnOff();
    expect(alert).toHaveBeenCalledWith(
      MEMORY_COPY.revokeTitle,
      MEMORY_COPY.revokeBody,
      expect.anything(),
    );
    await waitFor(() => expect(calls.some((c) => c.path === '/v1/memory/clear')).toBe(true));
    const put = calls.findIndex((c) => c.method === 'PUT');
    const clear = calls.findIndex((c) => c.path === '/v1/memory/clear');
    expect(calls[put]!.body).toMatchObject({ decision: 'revoke' });
    expect(put).toBeLessThan(clear);
    expect(calls[clear]!.body).toEqual({ scope: 'all' });
  });

  it('revoke FAILS → memories are NOT cleared and the error is shown', async () => {
    chooseDelete();
    const { calls } = await renderWith(
      <ConsentToggles source="settings" />,
      consentRoutes(true, () => apiError(503, 'DEPENDENCY_UNAVAILABLE', 'Down')),
    );
    await turnOff();
    expect(await screen.findByText(/temporarily unavailable/)).toBeTruthy();
    expect(calls.some((c) => c.method === 'PUT')).toBe(true);
    expect(calls.some((c) => c.path === '/v1/memory/clear')).toBe(false);
  });

  it('stale version (412) also does not clear', async () => {
    chooseDelete();
    const { calls } = await renderWith(
      <ConsentToggles source="settings" />,
      consentRoutes(true, () => apiError(412, 'PRECONDITION_FAILED', 'Stale')),
    );
    await turnOff();
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/v1/me/consents').length).toBeGreaterThan(1),
    );
    expect(calls.some((c) => c.path === '/v1/memory/clear')).toBe(false);
  });

  it('memory flag OFF → no memory dialog; plain revoke as before Phase 03', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { calls } = await renderWith(<ConsentToggles source="settings" />, consentRoutes(false));
    await turnOff();
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(alert).not.toHaveBeenCalled();
    expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ decision: 'revoke' });
    expect(calls.some((c) => c.path === '/v1/memory/clear')).toBe(false);
  });
});

describe('Restore card (suspended memories)', () => {
  const routes = (consent: MemoryStatusResponse['consent'] = 'eligible') => ({
    'GET /v1/memory/status': () =>
      json(
        200,
        memStatus({ consent, counts: { active: 1, suspended: 2, pending_suggestions: 0 } }),
      ),
    'GET /v1/memory': () =>
      json(200, { items: [item({ status: 'suspended' })], next_cursor: null }),
    'GET /v1/memory/settings': () => json(200, { ask_before_saving: false, version: 0 }),
    'POST /v1/memory/clear': () =>
      json(200, { items_deleted: 3, suggestions_deleted: 0, pending_saves_canceled: 0 }),
  });

  it('the delete action deletes ONLY paused memories (T-06), and the buttons are reachable', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.style === 'destructive')?.onPress?.();
    });
    const { calls } = await renderWith(<MemoryScreen />, routes());
    const header = await screen.findByRole('header', { name: MEMORY_COPY.suspendedTitle(2) });
    expect(header).toBeTruthy();
    // Not hidden behind a grouped (accessible) container.
    expect(screen.getByRole('button', { name: MEMORY_COPY.restore })).toBeTruthy();
    const del = screen.getByRole('button', { name: MEMORY_COPY.deleteNow });
    expect(MEMORY_COPY.deleteNow).toMatch(/paused/i);
    await fireEvent.press(del);
    expect(alert).toHaveBeenCalledWith(
      MEMORY_COPY.deleteSuspendedTitle,
      MEMORY_COPY.deleteSuspendedBody,
      expect.anything(),
    );
    expect(MEMORY_COPY.deleteSuspendedBody).toMatch(/only the memories from before/i);
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/v1/memory/clear')?.body).toEqual({
        scope: 'suspended',
      }),
    );
  });

  it('detail screen: Restore is disabled unless consent is eligible (same as the list)', async () => {
    const { calls } = await renderWith(<MemoryDetailScreen />, {
      ...routes('not_granted'),
      [`GET /v1/memory/${MID}`]: () => json(200, item({ status: 'suspended' })),
    });
    const restore = await screen.findByRole('button', { name: MEMORY_COPY.restore });
    await waitFor(() => expect(client!.getQueryState(memoryKeys.status)?.status).toBe('success'));
    await waitFor(() => expect(restore.props.accessibilityState?.disabled).toBe(true));
    await fireEvent.press(restore);
    expect(calls.some((c) => c.path === '/v1/memory/restore')).toBe(false);
  });
});

describe('Chip Undo with several saved memories', () => {
  const activity = (items: { id: string; version: number }[]) => ({
    items: [
      {
        job_id: '11111111-1111-4111-8111-111111111111',
        source_message_id: CID,
        status: 'completed',
        outcome_code: 'stored',
        stored_count: items.length,
        suggested_count: 0,
        rejected_count: 0,
        rejected_class: null,
        items,
        suggestion_ids: [],
        updated_at: '2026-11-21T09:01:00.000Z',
      },
    ],
  });
  const three = [
    { id: MID, version: 0 },
    { id: MID2, version: 2 },
    { id: MID3, version: 1 },
  ];
  const ok = () => json(200, { outcome: 'deleted', item: null });

  it('Undo removes EVERY item in the save, each with its own If-Match', async () => {
    const { calls } = await renderWith(
      <ChatMemoryChips conversation={conversation()} since="2026-11-21T09:00:00.000Z" />,
      {
        'GET /v1/memory/activity': () => json(200, activity(three)),
        [`POST /v1/memory/${MID}/undo`]: ok,
        [`POST /v1/memory/${MID2}/undo`]: ok,
        [`POST /v1/memory/${MID3}/undo`]: ok,
      },
    );
    expect(await screen.findByText(MEMORY_COPY.chip.saved(3))).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: MEMORY_COPY.chip.undo }));
    expect(await screen.findByText(MEMORY_COPY.chip.undone)).toBeTruthy();
    const undos = calls.filter((c) => c.path.endsWith('/undo'));
    expect(undos.map((c) => c.path)).toEqual([
      `/v1/memory/${MID}/undo`,
      `/v1/memory/${MID2}/undo`,
      `/v1/memory/${MID3}/undo`,
    ]);
    expect(undos.map((c) => c.headers.get('if-match'))).toEqual(['"0"', '"2"', '"1"']);
  });

  it('a failure part-way keeps Undo available, reports it, and a retry skips items already undone', async () => {
    let failSecond = true;
    const { calls } = await renderWith(
      <ChatMemoryChips conversation={conversation()} since="2026-11-21T09:00:00.000Z" />,
      {
        'GET /v1/memory/activity': () => json(200, activity(three)),
        [`POST /v1/memory/${MID}/undo`]: ok,
        [`POST /v1/memory/${MID2}/undo`]: () =>
          failSecond ? apiError(503, 'DEPENDENCY_UNAVAILABLE', 'Down') : ok(),
        [`POST /v1/memory/${MID3}/undo`]: ok,
      },
    );
    await fireEvent.press(await screen.findByRole('button', { name: MEMORY_COPY.chip.undo }));
    expect(await screen.findByText(MEMORY_COPY.chip.undoPartial)).toBeTruthy();
    expect(calls.some((c) => c.path === `/v1/memory/${MID3}/undo`)).toBe(false);
    expect(screen.queryByText(MEMORY_COPY.chip.undone)).toBeNull();

    failSecond = false;
    await fireEvent.press(screen.getByRole('button', { name: MEMORY_COPY.chip.undo }));
    expect(await screen.findByText(MEMORY_COPY.chip.undone)).toBeTruthy();
    const paths = calls.filter((c) => c.path.endsWith('/undo')).map((c) => c.path);
    expect(paths.filter((p) => p === `/v1/memory/${MID}/undo`)).toHaveLength(1);
    expect(paths.filter((p) => p === `/v1/memory/${MID2}/undo`)).toHaveLength(2);
    expect(paths.filter((p) => p === `/v1/memory/${MID3}/undo`)).toHaveLength(1);
  });
});
