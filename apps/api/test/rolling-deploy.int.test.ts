import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NONSUPER_OWNER_DATABASE,
  NONSUPER_OWNER_PASSWORD,
  NONSUPER_OWNER_ROLE,
  TEST_SUPERUSER_ADMIN_URL,
} from './env.nonsuper-owner.js';

/**
 * 54-3 / T-02 (PHASE_03_EXECUTION_TRACKER.md) — rolling-deploy safety, staged for real:
 *   1. a disposable database owned by the NOSUPERUSER NOCREATEROLE migration role, migrated up to
 *      the LAST migration of the previous release, with the grants that release relied on;
 *   2. the Phase 03 migrations then applied by the migration role, and NO grants script re-run
 *      (the moment of a rolling deploy when old and new pods share the database);
 *   3. the runtime role must still call the previous build's signatures AND the new ones.
 * Runs only in the non-superuser-owner project (the AWS ownership model); it builds its own DB.
 */
const PREVIOUS_RELEASE_LAST_MIGRATION = '20261123120000_memory_phase03';
const MIGRATIONS = fileURLToPath(new URL('../prisma/migrations', import.meta.url));
const DB = `${NONSUPER_OWNER_DATABASE}_rolling`;
const HOST = new URL(TEST_SUPERUSER_ADMIN_URL).host;
const OWNER_URL = `postgresql://${NONSUPER_OWNER_ROLE}:${NONSUPER_OWNER_PASSWORD}@${HOST}/${DB}`;
const RUNTIME_URL = `postgresql://karen_api_local:karen_api_local_only@${HOST}/${DB}`;

const migrations = readdirSync(MIGRATIONS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

const withClient = async <T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
};

const applyMigrations = (names: string[]) =>
  withClient(OWNER_URL, async (c) => {
    for (const name of names) {
      await c.query(readFileSync(join(MIGRATIONS, name, 'migration.sql'), 'utf8'));
    }
  });

const dropDb = () =>
  withClient(TEST_SUPERUSER_ADMIN_URL, async (c) => {
    await c.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB}' AND pid <> pg_backend_pid()`,
    );
    await c.query(`DROP DATABASE IF EXISTS ${DB}`);
  });

describe.skipIf(process.env.KAREN_TEST_OWNER_MODEL !== 'nonsuper')(
  'rolling deploy: previous build and Phase 03 build share one database (54-3, T-02)',
  () => {
    beforeAll(async () => {
      expect(migrations).toContain(PREVIOUS_RELEASE_LAST_MIGRATION);
      await dropDb();
      await withClient(TEST_SUPERUSER_ADMIN_URL, (c) =>
        c.query(`CREATE DATABASE ${DB} OWNER ${NONSUPER_OWNER_ROLE}`),
      );
      const adminDb = new URL(TEST_SUPERUSER_ADMIN_URL);
      adminDb.pathname = `/${DB}`;
      await withClient(adminDb.toString(), (c) => c.query('CREATE EXTENSION IF NOT EXISTS vector'));

      // Previous release: its migrations, then the grants its build called (granted by the owner).
      await applyMigrations(migrations.filter((m) => m <= PREVIOUS_RELEASE_LAST_MIGRATION));
      await withClient(OWNER_URL, (c) =>
        c.query(`
          GRANT USAGE ON SCHEMA conversation, memory TO karen_api_runtime;
          GRANT EXECUTE ON FUNCTION conversation.reap_stale_generations(timestamptz) TO karen_api_runtime;
          GRANT EXECUTE ON FUNCTION conversation.purge_expired(timestamptz, interval) TO karen_api_runtime;`),
      );

      // The deploy: Phase 03 migrations only. Deliberately NO grants.sql run afterwards.
      await applyMigrations(migrations.filter((m) => m > PREVIOUS_RELEASE_LAST_MIGRATION));
    }, 120_000);

    afterAll(dropDb);

    it('the previous build still calls its clock-taking signatures', async () => {
      await withClient(RUNTIME_URL, async (c) => {
        await c.query('SELECT * FROM conversation.reap_stale_generations(now())');
        const r = await c.query(
          'SELECT * FROM conversation.purge_expired(now(), make_interval(hours => 24))',
        );
        expect(r.rowCount).toBe(1);
      });
    });

    it('the new build calls every function the Phase 03 migrations introduced', async () => {
      await withClient(RUNTIME_URL, async (c) => {
        await c.query('SELECT * FROM conversation.reap_stale_generations()');
        await c.query('SELECT * FROM conversation.purge_expired(make_interval(hours => 24))');
        await c.query(
          "SELECT * FROM memory.lookup_extraction_job('00000000-0000-0000-0000-000000000000'::uuid)",
        );
        await c.query('SELECT * FROM memory.due_extraction_jobs(1)');
        await c.query('SELECT * FROM memory.terminate_stale_jobs(1)');
        await c.query(
          "SELECT * FROM memory.purge_expired('00000000-0000-0000-0000-000000000000'::uuid, 1)",
        );
      });
    });
  },
);
