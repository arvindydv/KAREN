import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GenerationService } from '../src/conversation/generation.service.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { startAiStub, type AiStub } from './ai-stub.js';
import { TEST_OWNER_DATABASE_URL, testEnv } from './env.js';
import { TEST_NOTICE_VERSION, ensureDraftNotices } from './notices.js';
import { harness, startApp } from './support.js';

/**
 * Phase 03 / M4a — the generation runner re-checks AI_PROCESSING itself (S2, D11; T-STR-01) and,
 * per the owner instruction of 2026-11-24 (amends OD-03), stops an answer that is already
 * streaming when AI_PROCESSING is revoked: no further AI processing after revocation.
 */
describe('generation consent re-check (M4a, integration)', () => {
  let app: NestFastifyApplication;
  let stub: AiStub;
  const owner = new PrismaService(testEnv({ DATABASE_URL: TEST_OWNER_DATABASE_URL }));
  const h = harness(() => app);

  beforeAll(async () => {
    await ensureDraftNotices(owner);
    stub = await startAiStub();
    app = await startApp({
      AI_SERVICE_URL: stub.url,
      CHAT_MAINTENANCE_INTERVAL_SECONDS: '0',
      CHAT_GENERATION_TIMEOUT_SECONDS: '60',
      CHAT_CONSENT_RECHECK_SECONDS: '1',
      CHAT_MESSAGES_PER_MINUTE: '500',
      CHAT_DAILY_LIMIT_USD: '100',
      CHAT_MONTHLY_LIMIT_USD: '1000',
    });
  });
  afterAll(async () => {
    await app.close();
    await stub.close();
    await owner.$disconnect();
  });

  type S = Awaited<ReturnType<typeof h.signIn>>;
  const consent = async (s: S, purpose: string, decision: 'grant' | 'revoke') => {
    const g = await owner.consentGrant.findFirst({
      where: { userId: s.userId, purpose: purpose as never },
    });
    await h
      .http()
      .put(`/v1/me/consents/${purpose}`)
      .set('authorization', s.auth)
      .set('if-match', `"${g?.version ?? 0}"`)
      .send({ decision, notice_version: TEST_NOTICE_VERSION, source: 'settings' })
      .expect(200);
  };
  const account = async (tag: string) => {
    const s = await h.signIn(await h.activeAccount(tag));
    await consent(s, 'AI_PROCESSING', 'grant');
    return s;
  };
  const message = (s: S, threadId: string, id: string) =>
    h
      .http()
      .get(`/v1/conversations/${threadId}/messages/${id}`)
      .set('authorization', s.auth)
      .expect(200);
  const waitFor = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 10_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (ok(v)) return v;
      if (Date.now() > end) throw new Error('timed out waiting');
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const terminal = (b: { status: string }) =>
    ['completed', 'incomplete', 'failed', 'canceled'].includes(b.status);

  it('T-STR-01 consent revoked before the runner loads → CONSENT_REQUIRED and zero AI calls', async () => {
    const s = await account('m4a-before');
    const thread = await owner.conversationThread.create({
      data: { userId: s.userId, title: 's2', locale: 'en-IN', mode: 'standard', nextSeq: 3 },
    });
    const user = await owner.conversationMessage.create({
      data: {
        userId: s.userId,
        threadId: thread.id,
        seq: 1,
        role: 'user',
        status: 'completed',
        content: 'hello',
      },
    });
    const requestId = `req_${randomUUID()}`;
    const assistant = await owner.conversationMessage.create({
      data: {
        userId: s.userId,
        threadId: thread.id,
        seq: 2,
        role: 'assistant',
        status: 'accepted',
        content: '',
        replyToMessageId: user.id,
        requestId,
        leaseExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    // The send path checked consent; the user revokes before the runner starts.
    await consent(s, 'AI_PROCESSING', 'revoke');
    app.get(GenerationService, { strict: false }).start({
      userId: s.userId,
      userRef: `u_${s.userId.slice(0, 8)}`,
      messageId: assistant.id,
      reservationKey: `test:${randomUUID()}`,
    });
    const done = await waitFor(
      async () => (await message(s, thread.id, assistant.id)).body as { status: string },
      terminal,
    );
    expect(done).toMatchObject({
      status: 'failed',
      error: { code: 'CONSENT_REQUIRED', retryable: false },
    });
    expect(stub.requests.some((r) => r.request_id === requestId)).toBe(false);
  });

  it('revoked while the answer streams → stream stops, CONSENT_REQUIRED, no further AI processing', async () => {
    const s = await account('m4a-during');
    const t = await h.http().post('/v1/conversations').set('authorization', s.auth).send({});
    const threadId = t.body.id as string;
    const sent = await h
      .http()
      .post(`/v1/conversations/${threadId}/messages`)
      .set('authorization', s.auth)
      .set('idempotency-key', `k-${randomUUID()}`)
      .send({ content: 'tell me a long story [[stub:hang]]' })
      .expect(202);
    const aid = sent.body.assistant_message.id as string;
    await waitFor(
      async () => (await message(s, threadId, aid)).body as { status: string; content: string },
      (b) => b.status === 'streaming' && b.content.length > 0,
    );
    const callsBefore = stub.requests.length;
    const revokedAt = Date.now();
    await consent(s, 'AI_PROCESSING', 'revoke');
    const done = await waitFor(
      async () => (await message(s, threadId, aid)).body as { status: string },
      terminal,
    );
    // Residual window is bounded by CHAT_CONSENT_RECHECK_SECONDS (1 s here) + write latency.
    expect(Date.now() - revokedAt).toBeLessThan(5_000);
    // OD-03 b (T-04): every generated character is disposed — no text on the message, no token
    // events left to replay, nothing charged, and `failed` (so no memory extraction, Q10).
    expect(done).toMatchObject({
      status: 'failed',
      content: '',
      error: { code: 'CONSENT_REQUIRED', retryable: false },
    });
    expect(await owner.messageEvent.count({ where: { messageId: aid, type: 'token_delta' } })).toBe(
      0,
    );
    const inv = await owner.aiInvocation.findFirstOrThrow({ where: { messageId: aid } });
    expect(inv).toMatchObject({ status: 'failed', errorCode: 'CONSENT_REQUIRED' });
    expect(Number(inv.costMicroUsd)).toBe(0);
    // Retries and regeneration are refused; nothing else reached the AI service.
    await h
      .http()
      .post(`/v1/conversations/${threadId}/messages`)
      .set('authorization', s.auth)
      .set('idempotency-key', `k-${randomUUID()}`)
      .send({ content: 'again' })
      .expect(403);
    await h
      .http()
      .post(`/v1/conversations/${threadId}/messages/${aid}/regenerate`)
      .set('authorization', s.auth)
      .set('idempotency-key', `k-${randomUUID()}`)
      .expect(403);
    expect(stub.requests.length).toBe(callsBefore);
  });

  type Internals = {
    persist: (state: unknown, events: { type: string }[], ...rest: unknown[]) => Promise<unknown>;
    recheckConsent: (state: { controller: AbortController }) => Promise<void>;
    hasAiConsent: (...args: unknown[]) => Promise<boolean>;
  };
  const startHanging = async (s: S) => {
    const t = await h.http().post('/v1/conversations').set('authorization', s.auth).send({});
    const threadId = t.body.id as string;
    const sent = await h
      .http()
      .post(`/v1/conversations/${threadId}/messages`)
      .set('authorization', s.auth)
      .set('idempotency-key', `k-${randomUUID()}`)
      .send({ content: 'tell me a long story [[stub:hang]]' })
      .expect(202);
    return { threadId, aid: sent.body.assistant_message.id as string };
  };

  it('T-04 AC1: the re-check is not delayed by a stream-write backlog (57-1)', async () => {
    const gen = app.get<unknown, Internals>(GenerationService);
    let slow = true;
    const persist = gen.persist.bind(gen);
    const persistSpy = vi
      .spyOn(gen, 'persist')
      .mockImplementation(async (state, events, ...rest) => {
        // Every token write takes 2.5 s while `slow`: the queue backs up for tens of seconds.
        if (slow && events.some((e) => e.type === 'token_delta')) {
          await new Promise((r) => setTimeout(r, 2_500));
        }
        return persist(state, events, ...rest);
      });
    let abortedAt: number | null = null;
    const recheck = gen.recheckConsent.bind(gen);
    const recheckSpy = vi.spyOn(gen, 'recheckConsent').mockImplementation(async (state) => {
      await recheck(state);
      if (abortedAt === null && state.controller.signal.aborted) abortedAt = Date.now();
    });
    try {
      const s = await account('t04-backlog');
      const { threadId, aid } = await startHanging(s);
      await waitFor(
        async () => (await message(s, threadId, aid)).body as { status: string },
        (b) => b.status === 'streaming',
      );
      await new Promise((r) => setTimeout(r, 1_000)); // let the backlog build
      const revokedAt = Date.now();
      await consent(s, 'AI_PROCESSING', 'revoke');
      await waitFor(
        async () => abortedAt,
        (v) => v !== null,
        8_000,
      );
      // Interval 1 s + one query; a queued re-check would wait behind >= 2.5 s of writes.
      expect(abortedAt! - revokedAt).toBeLessThan(2_000);
      slow = false;
      const done = await waitFor(
        async () => (await message(s, threadId, aid)).body as { status: string },
        terminal,
        20_000,
      );
      expect(done).toMatchObject({ status: 'failed', content: '' });
    } finally {
      slow = false;
      persistSpy.mockRestore();
      recheckSpy.mockRestore();
    }
  }, 40_000);

  it('T-04 AC3: a re-check that cannot run fails closed with its own label (57-2)', async () => {
    const gen = app.get<unknown, Internals>(GenerationService);
    const original = gen.hasAiConsent.bind(gen);
    let calls = 0;
    const spy = vi.spyOn(gen, 'hasAiConsent').mockImplementation(async (...args) => {
      calls += 1;
      if (calls === 1) return original(...args); // the load-time check passes
      throw new Error('simulated database outage');
    });
    try {
      const s = await account('t04-dberr');
      const { threadId, aid } = await startHanging(s);
      const done = await waitFor(
        async () => (await message(s, threadId, aid)).body as { status: string; error: unknown },
        terminal,
      );
      expect(done.error).toMatchObject({ code: 'GENERATION_INTERRUPTED', retryable: true });
      const inv = await owner.aiInvocation.findFirstOrThrow({ where: { messageId: aid } });
      expect(inv.errorCode).toBe('CONSENT_CHECK_FAILED');
    } finally {
      spy.mockRestore();
    }
  });

  it('revoking only MEMORY_STORAGE does not stop chat (purpose boundary, D5)', async () => {
    const s = await account('m4a-memory-only');
    await consent(s, 'MEMORY_STORAGE', 'grant');
    const t = await h.http().post('/v1/conversations').set('authorization', s.auth).send({});
    const sent = await h
      .http()
      .post(`/v1/conversations/${t.body.id as string}/messages`)
      .set('authorization', s.auth)
      .set('idempotency-key', `k-${randomUUID()}`)
      .send({ content: 'hi [[stub:slow]]' })
      .expect(202);
    await consent(s, 'MEMORY_STORAGE', 'revoke');
    const done = await waitFor(
      async () =>
        (await message(s, t.body.id as string, sent.body.assistant_message.id as string)).body as {
          status: string;
        },
      terminal,
    );
    expect(done.status).toBe('completed');
  });
});
