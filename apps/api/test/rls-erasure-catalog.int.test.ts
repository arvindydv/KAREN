import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL, TEST_OWNER_DATABASE_URL } from './env.js';

/**
 * T-12 (PHASE_03_EXECUTION_TRACKER.md) — catalog-driven RLS and account-erasure regression guard.
 *
 * The hand-written suites (rls.int.test.ts, memory-rls.int.test.ts, data-rights.int.test.ts) prove
 * behaviour table by table. This file closes the gap they cannot: a table ADDED LATER. Every table
 * with a `user_id` column is discovered from pg_catalog, so a new user-owned table that ships
 * without RLS, without an owner policy, or without being erased fails here until it is reviewed.
 * Runs in both owner models (superuser and the AWS-like non-superuser owner).
 */
const SYSTEM_SCHEMAS = ['pg_catalog', 'information_schema'];

/**
 * Tables whose RLS is FORCEd (binds the owner, i.e. SECURITY DEFINER code). Pinned so a change is a
 * reviewed diff. Phase 01/02 identity/conversation tables are ENABLE-only by design: their
 * pre-authentication definer lookups read before any scope exists (ADR-0037); the runtime role is
 * never the owner, so RLS binds it either way (asserted below).
 */
const FORCED = [
  'consent.consent_grants',
  'consent.consent_receipts',
  'consent.data_rights_requests',
  'consent.legal_acceptances',
  'conversation.feedback',
  'identity.onboarding_progress',
  'identity.saved_places',
  'identity.user_preferences',
  'memory.access_events',
  'memory.extraction_jobs',
  'memory.item_revisions',
  'memory.items',
  'memory.suggestions',
  'memory.user_settings',
  'platform.ai_invocations',
  'platform.idempotency_records',
  'platform.usage_ledger',
];

/** Owner-only lookup policies (ADR-0037 / M2b), reviewed; never applicable to the runtime role. */
const OWNER_LOOKUP_POLICIES = [
  'consent.data_rights_requests.data_rights_requests_definer_lookup',
  'memory.extraction_jobs.extraction_jobs_owner_lookup',
];

/**
 * Kept after erasure as proof (retention exceptions recorded on the request; pending legal review,
 * LEG-4). Everything else with a user_id must be deleted by erase_user, directly or by cascade.
 */
const ERASURE_RETAINED = [
  'consent.consent_receipts',
  'consent.data_rights_requests', // export payloads are nulled (asserted below)
  'consent.legal_acceptances',
];

const OWNER_POLICY = '(user_id = identity.current_user_id())';

describe('catalog-driven RLS and erasure guard (T-12)', () => {
  const owner = new pg.Client({ connectionString: TEST_OWNER_DATABASE_URL });
  const runtime = new pg.Client({ connectionString: TEST_DATABASE_URL });
  let tables: string[] = [];

  beforeAll(async () => {
    await Promise.all([owner.connect(), runtime.connect()]);
    const r = await owner.query<{ t: string }>(
      `SELECT n.nspname || '.' || c.relname AS t
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND n.nspname <> ALL($1)
          AND EXISTS (SELECT 1 FROM pg_attribute a
                       WHERE a.attrelid = c.oid AND a.attname = 'user_id' AND NOT a.attisdropped)
        ORDER BY 1`,
      [SYSTEM_SCHEMAS],
    );
    tables = r.rows.map((x) => x.t);
    // Own fixture rows so the behavioural sweep never depends on other files having run first.
    const u = randomUUID();
    await owner.query(
      `INSERT INTO identity.users (id, display_name, updated_at) VALUES ($1, 't12', now())`,
      [u],
    );
    await owner.query(
      `INSERT INTO identity.external_identities (user_id, issuer, subject) VALUES ($1::uuid, 'urn:t12', $1::text)`,
      [u],
    );
    await owner.query(
      `INSERT INTO consent.consent_grants (user_id, purpose, policy_version, receipt_hash)
       VALUES ($1, 'MEMORY_STORAGE', 'v1', 'sha256:t12')`,
      [u],
    );
    await owner.query(
      `INSERT INTO identity.saved_places (user_id, kind, label, line1, city, country, updated_at)
       VALUES ($1, 'home', 'Home', '1 Street', 'Pune', 'IN', now())`,
      [u],
    );
    await owner.query(
      `INSERT INTO conversation.threads (user_id, title, locale, updated_at)
       VALUES ($1, 't12', 'en-IN', now())`,
      [u],
    );
    await owner.query(
      `INSERT INTO platform.idempotency_records (user_id, scope, key, request_fingerprint, expires_at)
       VALUES ($1::uuid, 't12', $1::text, 'sha256:x', now() + interval '1 hour')`,
      [u],
    );
  });

  afterAll(async () => {
    await Promise.all([owner.end(), runtime.end()]);
  });

  it('discovers the user-owned tables (sanity: the memory and conversation tables are there)', () => {
    expect(tables).toEqual(
      expect.arrayContaining(['memory.items', 'conversation.messages', 'identity.sessions']),
    );
    expect(tables.length).toBeGreaterThanOrEqual(28);
  });

  it('every user-owned table has RLS enabled; the FORCEd set is exactly the reviewed list', async () => {
    const r = await owner.query<{ t: string; enabled: boolean; forced: boolean }>(
      `SELECT n.nspname || '.' || c.relname AS t, c.relrowsecurity AS enabled,
              c.relforcerowsecurity AS forced
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname || '.' || c.relname = ANY($1) ORDER BY 1`,
      [tables],
    );
    for (const row of r.rows) expect(row.enabled, row.t).toBe(true);
    expect(r.rows.filter((x) => x.forced).map((x) => x.t)).toEqual([...FORCED].sort());
  });

  it('every policy the runtime role can use is the owner predicate (USING and WITH CHECK)', async () => {
    const r = await owner.query<{
      p: string;
      cmd: string;
      runtimeApplies: boolean;
      qual: string | null;
      check: string | null;
    }>(
      `SELECT n.nspname || '.' || c.relname || '.' || p.polname AS p, p.polcmd AS cmd,
              (0 = ANY(p.polroles) OR EXISTS (
                 SELECT 1 FROM unnest(p.polroles) r WHERE pg_has_role('karen_api_runtime', r, 'MEMBER')
              )) AS "runtimeApplies",
              pg_get_expr(p.polqual, p.polrelid) AS qual,
              pg_get_expr(p.polwithcheck, p.polrelid) AS check
         FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname || '.' || c.relname = ANY($1) ORDER BY 1`,
      [tables],
    );
    const ownerOnly = r.rows.filter((x) => !x.runtimeApplies).map((x) => x.p);
    expect(ownerOnly).toEqual([...OWNER_LOOKUP_POLICIES].sort());
    const covered = new Set<string>();
    for (const pol of r.rows.filter((x) => x.runtimeApplies)) {
      expect(pol.qual, pol.p).toBe(OWNER_POLICY);
      // Read-only policies have no WITH CHECK; every writable policy checks the owner too.
      if (pol.cmd === 'r') expect(pol.check, pol.p).toBeNull();
      else expect(pol.check, pol.p).toBe(OWNER_POLICY);
      covered.add(pol.p.split('.').slice(0, 2).join('.'));
    }
    // No user-owned table relies on "RLS on, no policy" (which would hide it from its owner too).
    expect([...covered].sort()).toEqual(tables);
  });

  it('the runtime role is bound: no scope and a foreign scope see and change 0 rows', async () => {
    const exercised: string[] = [];
    for (const t of tables) {
      const [s, rel] = t.split('.') as [string, string];
      const ident = `"${s}"."${rel}"`;
      const total = await owner.query<{ n: string }>(`SELECT count(*) AS n FROM ${ident}`);
      if (Number(total.rows[0]!.n) === 0) continue;
      exercised.push(t);
      const can = await owner.query<{ sel: boolean; upd: boolean; del: boolean }>(
        `SELECT has_table_privilege('karen_api_runtime', $1, 'SELECT') AS sel,
                has_table_privilege('karen_api_runtime', $1, 'UPDATE') AS upd,
                has_table_privilege('karen_api_runtime', $1, 'DELETE') AS del`,
        [t],
      );
      const priv = can.rows[0]!;
      for (const scope of [null, randomUUID()]) {
        await runtime.query('BEGIN');
        try {
          if (scope) await runtime.query(`SELECT set_config('karen.user_id', $1, true)`, [scope]);
          if (priv.sel) {
            const seen = await runtime.query<{ n: string }>(`SELECT count(*) AS n FROM ${ident}`);
            expect(Number(seen.rows[0]!.n), `${t} visible with scope ${scope}`).toBe(0);
          }
          if (priv.upd) {
            const u = await runtime.query(`UPDATE ${ident} SET user_id = user_id`);
            expect(u.rowCount, `${t} updatable with scope ${scope}`).toBe(0);
          }
          if (priv.del) {
            const d = await runtime.query(`DELETE FROM ${ident}`);
            expect(d.rowCount, `${t} deletable with scope ${scope}`).toBe(0);
          }
        } finally {
          await runtime.query('ROLLBACK');
        }
      }
    }
    // Guard against a vacuous pass: at least the tables seeded in beforeAll were exercised.
    expect(exercised.length).toBeGreaterThanOrEqual(5);
  });

  it('erase_user deletes every user-owned table (directly or by cascade) except the reviewed proofs', async () => {
    const def = (
      await owner.query<{ d: string }>(
        `SELECT pg_get_functiondef('identity.erase_user(uuid)'::regprocedure) AS d`,
      )
    ).rows[0]!.d;
    const direct = new Set(
      [...def.matchAll(/DELETE FROM "([a-z_]+)"\."([a-z_]+)" WHERE "user_id" = r\.user_id;/g)].map(
        (m) => `${m[1]}.${m[2]}`,
      ),
    );
    const fks = await owner.query<{ child: string; parent: string }>(
      `SELECT cn.nspname || '.' || cc.relname AS child, pn.nspname || '.' || pc.relname AS parent
         FROM pg_constraint k
         JOIN pg_class cc ON cc.oid = k.conrelid JOIN pg_namespace cn ON cn.oid = cc.relnamespace
         JOIN pg_class pc ON pc.oid = k.confrelid JOIN pg_namespace pn ON pn.oid = pc.relnamespace
        WHERE k.contype = 'f' AND k.confdeltype = 'c'`,
    );
    // Cascade closure from the directly deleted tables (identity.users is scrubbed, not deleted, so
    // its cascades do not count).
    const erased = new Set(direct);
    for (let grew = true; grew;) {
      grew = false;
      for (const { child, parent } of fks.rows) {
        if (erased.has(parent) && !erased.has(child)) {
          erased.add(child);
          grew = true;
        }
      }
    }
    const missing = tables.filter((t) => !erased.has(t) && !ERASURE_RETAINED.includes(t));
    expect(missing, 'user-owned tables erase_user does not erase').toEqual([]);
    // Retained proofs keep no exported personal data.
    expect(def).toMatch(
      /UPDATE "consent"\."data_rights_requests" SET "export_payload" = NULL, "export_sha256" = NULL/,
    );
    for (const t of ERASURE_RETAINED) expect(tables, t).toContain(t);
  });
});
