import {
  runMigrations,
  getAppliedMigrations,
} from '../../src/database/migrationRunner';
import { migration001 } from '../../src/database/migrations/001_initial_schema';
import { migration002 } from '../../src/database/migrations/002_convert_transaction_amounts_to_minor_units';
import { migration003 } from '../../src/database/migrations/003_transaction_currency_integrity';
import { migration004 } from '../../src/database/migrations/004_task_completion_metadata';
import { migration005 } from '../../src/database/migrations/005_budget_envelopes';
import { migration006 } from '../../src/database/migrations/006_savings_targets';
import { Migration } from '../../src/types/database';
import type { SQLiteDatabase } from 'expo-sqlite';
import { createRealSQLiteAdapter } from '../helpers/sqliteAdapter';

describe('Database Migration Runner & Real SQLite Integration Tests', () => {
  describe('Migration Runner Safeguards', () => {
    it('rejects duplicate migration versions with a clear safeguard error', async () => {
      const { expoDb } = createRealSQLiteAdapter();
      const m1: Migration = { version: 1, name: 'first', up: jest.fn() };
      const m2: Migration = { version: 1, name: 'duplicate', up: jest.fn() };

      await expect(runMigrations(expoDb, [m1, m2])).rejects.toThrow(
        'Duplicate migration version detected'
      );
    });

    it('rejects a migration with version 0 or negative version', async () => {
      const { expoDb } = createRealSQLiteAdapter();
      const invalid: Migration = { version: 0, name: 'bad', up: jest.fn() };
      await expect(runMigrations(expoDb, [invalid])).rejects.toThrow(
        'version must be a positive integer'
      );
    });

    it('rejects a migration with a missing name', async () => {
      const { expoDb } = createRealSQLiteAdapter();
      const invalid: Migration = { version: 1, name: '', up: jest.fn() };
      await expect(runMigrations(expoDb, [invalid])).rejects.toThrow(
        'missing a valid name'
      );
    });

    it('rejects a migration missing an up function', async () => {
      const { expoDb } = createRealSQLiteAdapter();
      const invalid = { version: 1, name: 'no_up' } as unknown as Migration;
      await expect(runMigrations(expoDb, [invalid])).rejects.toThrow(
        'missing an up function'
      );
    });
  });

  describe('Real SQLite Database Integration — Fresh Installation', () => {
    it('executes migrations 001 and 002 sequentially on a fresh SQLite DB', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      const latestVersion = await runMigrations(expoDb, [
        migration001,
        migration002,
      ]);

      expect(latestVersion).toBe(2);

      // Verify schema_migrations table contents
      const applied = await getAppliedMigrations(expoDb);
      expect(applied).toHaveLength(2);
      expect(applied[0]?.version).toBe(1);
      expect(applied[0]?.name).toBe('initial_schema');
      expect(applied[1]?.version).toBe(2);
      expect(applied[1]?.name).toBe(
        'convert_transaction_amounts_to_minor_units'
      );

      // Verify transactions table structure in real SQLite engine
      const tableInfo = nativeDb
        .prepare("PRAGMA table_info('transactions')")
        .all() as { name: string; type: string }[];

      const colMap = new Map(tableInfo.map((c) => [c.name, c.type]));
      expect(colMap.get('amount_minor')).toBe('INTEGER');
      expect(colMap.has('amount')).toBe(false);

      // Verify indexes in sqlite_master
      const indexes = nativeDb
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='transactions'"
        )
        .all() as { name: string }[];

      const indexNames = indexes.map((i) => i.name);
      expect(indexNames).toContain('idx_transactions_date');
      expect(indexNames).toContain('idx_transactions_type');
    });
  });

  describe('Real SQLite Database Integration — Existing Installation Upgrade & Currency Preservation', () => {
    it('upgrades a populated migration 001 database preserving all currencies and converting amounts to minor units', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      // Step 1: Simulate existing DB with migration 001 applied
      await migration001.up(expoDb);
      await expoDb.execAsync(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      await expoDb.runAsync(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        [1, 'initial_schema', new Date().toISOString()]
      );

      // Step 2: Insert representative populated transaction records
      nativeDb
        .prepare(
          `
        INSERT INTO transactions (id, amount, type, category, description, date, currency, synced, created_at, updated_at, deleted_at)
        VALUES
          ('tx_usd', 1250.50, 'expense', 'Groceries', 'Supermarket', '2026-11-17', 'USD', 0, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL),
          ('tx_kes', 5000.00, 'income', 'Salary', 'Monthly Pay', '2026-11-17', 'KES', 1, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL),
          ('tx_eur', 99.99, 'expense', 'Travel', 'Flight', '2026-11-17', 'EUR', 0, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL),
          ('tx_null', 10.00, 'expense', 'Snacks', NULL, '2026-11-17', NULL, 0, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL)
      `
        )
        .run();

      // Step 3: Run migration runner with migrations 001 and 002
      const latestVersion = await runMigrations(expoDb, [
        migration001,
        migration002,
      ]);

      expect(latestVersion).toBe(2);

      // Step 4: Verify migration version history
      const applied = await getAppliedMigrations(expoDb);
      expect(applied).toHaveLength(2);
      expect(applied[1]?.version).toBe(2);

      // Step 5: Verify real data preservation and conversion in SQLite
      const rows = nativeDb
        .prepare(
          'SELECT id, amount_minor, currency, category, description, synced FROM transactions ORDER BY id'
        )
        .all() as {
        id: string;
        amount_minor: number;
        currency: string;
        category: string;
        description: string | null;
        synced: number;
      }[];

      expect(rows).toHaveLength(4);

      const rowEur = rows.find((r) => r.id === 'tx_eur');
      expect(rowEur?.amount_minor).toBe(9999);
      expect(rowEur?.currency).toBe('EUR'); // EUR currency preserved

      const rowKes = rows.find((r) => r.id === 'tx_kes');
      expect(rowKes?.amount_minor).toBe(500000);
      expect(rowKes?.currency).toBe('KES'); // KES currency preserved
      expect(rowKes?.synced).toBe(1);

      const rowNull = rows.find((r) => r.id === 'tx_null');
      expect(rowNull?.amount_minor).toBe(1000);
      expect(rowNull?.currency).toBeNull(); // NULL currency preserved as explicitly unknown (Phase 0.1)

      const rowUsd = rows.find((r) => r.id === 'tx_usd');
      expect(rowUsd?.amount_minor).toBe(125050);
      expect(rowUsd?.currency).toBe('USD'); // Explicit USD currency PRESERVED (NOT converted to KES)
      expect(rowUsd?.category).toBe('Groceries');
      expect(rowUsd?.description).toBe('Supermarket');
    });
  });

  describe('Real SQLite Transactional Rollback & Interrupted Migration Recovery', () => {
    it('rolls back database transaction completely when a migration throws an error', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      // Apply migration 001
      await migration001.up(expoDb);
      await expoDb.execAsync(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      await expoDb.runAsync(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        [1, 'initial_schema', new Date().toISOString()]
      );

      nativeDb
        .prepare(
          "INSERT INTO transactions (id, amount, type, category, date, created_at, updated_at) VALUES ('tx_1', 100.0, 'expense', 'Food', '2026-11-17', '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z')"
        )
        .run();

      const failingMigration: Migration = {
        version: 2,
        name: 'failing_migration',
        up: async (db: SQLiteDatabase) => {
          await db.execAsync('ALTER TABLE transactions ADD COLUMN dummy TEXT;');
          throw new Error('Simulated disk I/O failure during migration');
        },
      };

      await expect(
        runMigrations(expoDb, [migration001, failingMigration])
      ).rejects.toThrow('Simulated disk I/O failure during migration');

      // Verify schema_migrations does NOT record version 2
      const applied = await getAppliedMigrations(expoDb);
      expect(applied).toHaveLength(1);
      expect(applied[0]?.version).toBe(1);

      // Verify database rollback: transactions table structure remains uncorrupted
      const tableInfo = nativeDb
        .prepare("PRAGMA table_info('transactions')")
        .all() as { name: string }[];

      const colNames = tableInfo.map((c) => c.name);
      expect(colNames).toContain('amount');
      expect(colNames).not.toContain('dummy');

      // Verify record is preserved intact
      const count = nativeDb
        .prepare('SELECT COUNT(*) as cnt FROM transactions')
        .get() as { cnt: number };
      expect(count.cnt).toBe(1);
    });

    it('allows retry and completes migration successfully after an interrupted attempt', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      let attempts = 0;
      const retryableMigration: Migration = {
        version: 1,
        name: 'retryable',
        up: async (db: SQLiteDatabase) => {
          attempts++;
          if (attempts === 1) {
            throw new Error('Transient lock error');
          }
          await db.execAsync('CREATE TABLE items (id TEXT PRIMARY KEY);');
        },
      };

      // First attempt fails
      await expect(runMigrations(expoDb, [retryableMigration])).rejects.toThrow(
        'Transient lock error'
      );

      const appliedFirst = await getAppliedMigrations(expoDb);
      expect(appliedFirst).toHaveLength(0);

      // Second attempt succeeds
      const latestVersion = await runMigrations(expoDb, [retryableMigration]);
      expect(latestVersion).toBe(1);

      const appliedSecond = await getAppliedMigrations(expoDb);
      expect(appliedSecond).toHaveLength(1);

      const tableExists = nativeDb
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='items'"
        )
        .get();
      expect(tableExists).toBeTruthy();
    });
  });

  describe('Migration Down Verification', () => {
    it('migration 001 down drops created tables', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();
      await migration001.up(expoDb);

      if (migration001.down) {
        await migration001.down(expoDb);
      }

      const tables = nativeDb
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('transactions', 'tasks', 'sync_outbox', 'sync_cursor')"
        )
        .all();

      expect(tables).toHaveLength(0);
    });

    it('migration 002 down reverts amount_minor back to amount REAL', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();
      await migration001.up(expoDb);
      await migration002.up(expoDb);

      if (migration002.down) {
        await migration002.down(expoDb);
      }

      const tableInfo = nativeDb
        .prepare("PRAGMA table_info('transactions')")
        .all() as { name: string; type: string }[];

      const colMap = new Map(tableInfo.map((c) => [c.name, c.type]));
      expect(colMap.get('amount')).toBe('REAL');
      expect(colMap.has('amount_minor')).toBe(false);
    });
  });

  describe('Migration 003 — Transaction Currency Integrity (Phase 0.1)', () => {
    const ALL_MIGRATIONS = [migration001, migration002, migration003];

    it('applies all three migrations on a fresh database and defaults new rows to KES', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(3);

      const applied = await getAppliedMigrations(expoDb);
      expect(applied).toHaveLength(3);
      expect(applied[2]?.version).toBe(3);
      expect(applied[2]?.name).toBe('transaction_currency_integrity');

      // New record without explicit currency must default to KES
      nativeDb
        .prepare(
          `INSERT INTO transactions (id, amount_minor, type, category, date, created_at, updated_at)
           VALUES ('tx_new', 5000, 'expense', 'Food', '2026-11-30', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z')`
        )
        .run();

      const row = nativeDb
        .prepare('SELECT currency FROM transactions WHERE id = ?')
        .get('tx_new') as { currency: string };
      expect(row.currency).toBe('KES');

      // NULL currency remains allowed (explicitly unknown historical values)
      nativeDb
        .prepare(
          `INSERT INTO transactions (id, amount_minor, type, category, date, currency, created_at, updated_at)
           VALUES ('tx_unknown', 100, 'expense', 'Misc', '2026-11-30', NULL, '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z')`
        )
        .run();
      const nullRow = nativeDb
        .prepare('SELECT currency FROM transactions WHERE id = ?')
        .get('tx_unknown') as { currency: string | null };
      expect(nullRow.currency).toBeNull();
    });

    it('upgrades a populated v1 database to v3 preserving USD, KES, EUR, NULL and edge-case amounts', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      // Simulate existing installation: only migration 001 applied
      await migration001.up(expoDb);
      await expoDb.execAsync(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      await expoDb.runAsync(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        [1, 'initial_schema', new Date().toISOString()]
      );

      nativeDb
        .prepare(
          `
        INSERT INTO transactions (id, amount, type, category, description, date, currency, synced, created_at, updated_at, deleted_at)
        VALUES
          ('tx_usd', 1250.50, 'expense', 'Groceries', NULL, '2026-11-17', 'USD', 0, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL),
          ('tx_kes', 5000.00, 'income', 'Salary', NULL, '2026-11-17', 'KES', 1, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL),
          ('tx_eur', 99.99, 'expense', 'Travel', NULL, '2026-11-17', 'EUR', 0, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL),
          ('tx_null', 10.00, 'expense', 'Snacks', NULL, '2026-11-17', NULL, 0, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL),
          ('tx_zero', 0.00, 'expense', 'Free', NULL, '2026-11-17', 'KES', 0, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL),
          ('tx_neg', -50.25, 'expense', 'Refund', NULL, '2026-11-17', 'USD', 0, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL),
          ('tx_penny', 0.01, 'expense', 'Candy', NULL, '2026-11-17', 'KES', 0, '2026-11-17T10:00:00Z', '2026-11-17T10:00:00Z', NULL)
      `
        )
        .run();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(3);

      const rows = nativeDb
        .prepare(
          'SELECT id, amount_minor, currency, synced FROM transactions ORDER BY id'
        )
        .all() as {
        id: string;
        amount_minor: number;
        currency: string | null;
        synced: number;
      }[];

      expect(rows).toHaveLength(7);

      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get('tx_usd')).toMatchObject({
        amount_minor: 125050,
        currency: 'USD',
      });
      expect(byId.get('tx_kes')).toMatchObject({
        amount_minor: 500000,
        currency: 'KES',
        synced: 1,
      });
      expect(byId.get('tx_eur')).toMatchObject({
        amount_minor: 9999,
        currency: 'EUR',
      });
      expect(byId.get('tx_null')).toMatchObject({
        amount_minor: 1000,
        currency: null,
      });
      expect(byId.get('tx_zero')?.amount_minor).toBe(0);
      expect(byId.get('tx_neg')).toMatchObject({
        amount_minor: -5025,
        currency: 'USD',
      });
      expect(byId.get('tx_penny')?.amount_minor).toBe(1);
    });

    it('upgrades a database already at v2 applying only migration 003', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      // Bring DB to v2 state through the runner
      await runMigrations(expoDb, [migration001, migration002]);

      // Insert post-v2 rows, including a lowercase currency to verify normalization
      nativeDb
        .prepare(
          `INSERT INTO transactions (id, amount_minor, type, category, date, currency, created_at, updated_at)
           VALUES
             ('tx_a', 12345, 'expense', 'Food', '2026-11-20', 'USD', '2026-11-20T00:00:00Z', '2026-11-20T00:00:00Z'),
             ('tx_b', 678, 'income', 'Gift', '2026-11-20', ' kes ', '2026-11-20T00:00:00Z', '2026-11-20T00:00:00Z'),
             ('tx_c', 42, 'expense', 'Misc', '2026-11-20', NULL, '2026-11-20T00:00:00Z', '2026-11-20T00:00:00Z')`
        )
        .run();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(3);

      const applied = await getAppliedMigrations(expoDb);
      expect(applied).toHaveLength(3);

      const rows = nativeDb
        .prepare(
          'SELECT id, amount_minor, currency FROM transactions ORDER BY id'
        )
        .all() as {
        id: string;
        amount_minor: number;
        currency: string | null;
      }[];

      expect(rows).toEqual([
        { id: 'tx_a', amount_minor: 12345, currency: 'USD' },
        { id: 'tx_b', amount_minor: 678, currency: 'KES' },
        { id: 'tx_c', amount_minor: 42, currency: null },
      ]);
    });

    it('is idempotent: re-running migrations after v3 is a no-op', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      await runMigrations(expoDb, ALL_MIGRATIONS);
      nativeDb
        .prepare(
          `INSERT INTO transactions (id, amount_minor, type, category, date, currency, created_at, updated_at)
           VALUES ('tx_keep', 999, 'expense', 'Keep', '2026-11-30', 'USD', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z')`
        )
        .run();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(3);

      const applied = await getAppliedMigrations(expoDb);
      expect(applied).toHaveLength(3);

      const row = nativeDb
        .prepare('SELECT currency, amount_minor FROM transactions WHERE id = ?')
        .get('tx_keep') as { currency: string; amount_minor: number };
      expect(row).toEqual({ currency: 'USD', amount_minor: 999 });
    });

    it('migration 003 down preserves transaction rows and currency values', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      await runMigrations(expoDb, ALL_MIGRATIONS);
      nativeDb
        .prepare(
          `INSERT INTO transactions (id, amount_minor, type, category, date, currency, created_at, updated_at)
           VALUES ('tx_down', 2500, 'expense', 'Test', '2026-11-30', 'EUR', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z')`
        )
        .run();

      if (migration003.down) {
        await migration003.down(expoDb);
      }

      const row = nativeDb
        .prepare('SELECT amount_minor, currency FROM transactions WHERE id = ?')
        .get('tx_down') as { amount_minor: number; currency: string };
      expect(row).toEqual({ amount_minor: 2500, currency: 'EUR' });
    });
  });

  describe('Migration 004 — Task Completion Metadata (Phase 1.1)', () => {
    const ALL_MIGRATIONS = [
      migration001,
      migration002,
      migration003,
      migration004,
    ];

    it('applies migrations 001-004 on a fresh database and adds completed_at', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(4);

      const applied = await getAppliedMigrations(expoDb);
      expect(applied).toHaveLength(4);
      expect(applied[3]?.version).toBe(4);
      expect(applied[3]?.name).toBe('task_completion_metadata');

      const tableInfo = nativeDb
        .prepare("PRAGMA table_info('tasks')")
        .all() as { name: string; type: string }[];
      const completedAtCol = tableInfo.find((c) => c.name === 'completed_at');
      expect(completedAtCol?.type).toBe('TEXT');
    });

    it('upgrades a v3 database preserving existing tasks with completed_at NULL', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      // Bring DB to v3 state
      await runMigrations(expoDb, [migration001, migration002, migration003]);

      // Insert pre-existing tasks (completed_at column does not exist yet)
      nativeDb
        .prepare(
          `INSERT INTO tasks (id, title, description, status, priority, due_date, synced, created_at, updated_at, deleted_at)
           VALUES
             ('task_1', 'Write report', 'Q4 report', 'pending', 'high', '2026-12-05', 0, '2026-11-01T08:00:00Z', '2026-11-01T08:00:00Z', NULL),
             ('task_2', 'Pay rent', NULL, 'completed', 'urgent', '2026-11-01', 1, '2026-10-01T08:00:00Z', '2026-11-01T09:00:00Z', NULL)`
        )
        .run();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(4);

      const rows = nativeDb
        .prepare(
          'SELECT id, title, status, priority, due_date, synced, completed_at, deleted_at FROM tasks ORDER BY id'
        )
        .all() as {
        id: string;
        title: string;
        status: string;
        priority: string;
        due_date: string;
        synced: number;
        completed_at: string | null;
        deleted_at: string | null;
      }[];

      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        id: 'task_1',
        title: 'Write report',
        status: 'pending',
        priority: 'high',
        due_date: '2026-12-05',
        synced: 0,
        completed_at: null,
        deleted_at: null,
      });
      expect(rows[1]).toMatchObject({
        id: 'task_2',
        status: 'completed',
        synced: 1,
        completed_at: null,
      });
    });

    it('is idempotent: re-running all migrations after v4 changes nothing', async () => {
      const { expoDb } = createRealSQLiteAdapter();

      await runMigrations(expoDb, ALL_MIGRATIONS);
      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(4);

      const applied = await getAppliedMigrations(expoDb);
      expect(applied).toHaveLength(4);
    });

    it('migration 004 down drops the completed_at column', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      await runMigrations(expoDb, ALL_MIGRATIONS);

      if (migration004.down) {
        await migration004.down(expoDb);
      }

      const tableInfo = nativeDb
        .prepare("PRAGMA table_info('tasks')")
        .all() as { name: string }[];
      expect(tableInfo.map((c) => c.name)).not.toContain('completed_at');
    });
  });

  describe('Migrations 005–006 — Finance engine upgrade safety (Phase 2.8)', () => {
    const ALL_MIGRATIONS = [
      migration001,
      migration002,
      migration003,
      migration004,
      migration005,
      migration006,
    ];
    const PRE_005 = ALL_MIGRATIONS.slice(0, 4);
    const PRE_006 = ALL_MIGRATIONS.slice(0, 5);

    it('fresh install applies all six migrations in order', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(6);

      const applied = await getAppliedMigrations(expoDb);
      expect(applied.map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6]);

      const tables = nativeDb
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
        )
        .all() as { name: string }[];
      const names = tables.map((t) => t.name);
      for (const expected of [
        'budgets',
        'savings_contributions',
        'savings_targets',
        'sync_cursor',
        'sync_outbox',
        'tasks',
        'transactions',
      ]) {
        expect(names).toContain(expected);
      }
    });

    it('upgrades a populated Phase 2.1–2.4 database (v4) to v6 preserving all data', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      // Simulate a real pre-2.5 install: migrations 001–004 applied with data.
      await runMigrations(expoDb, PRE_005);
      nativeDb
        .prepare(
          `INSERT INTO tasks (id, title, status, priority, synced, created_at, updated_at, completed_at)
           VALUES ('task_keep', 'Existing task', 'completed', 'high', 1, '2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z', '2026-10-02T00:00:00Z')`
        )
        .run();
      nativeDb
        .prepare(
          `INSERT INTO transactions (id, amount_minor, type, category, description, date, currency, synced, created_at, updated_at, deleted_at)
           VALUES ('tx_keep', 123450, 'expense', 'food', 'Lunch', '2026-11-15', 'KES', 0, '2026-11-15T10:00:00Z', '2026-11-15T10:00:00Z', NULL)`
        )
        .run();
      nativeDb
        .prepare(
          `INSERT INTO sync_outbox (id, entity_type, entity_id, operation, payload, client_timestamp, attempts, status, created_at, updated_at)
           VALUES ('ob_keep', 'task', 'task_keep', 'CREATE', '{}', '2026-10-01T00:00:00Z', 0, 'pending', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`
        )
        .run();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(6);

      // Every pre-existing row survives untouched.
      expect(
        nativeDb.prepare('SELECT COUNT(*) AS c FROM tasks').get() as {
          c: number;
        }
      ).toMatchObject({ c: 1 });
      expect(
        nativeDb
          .prepare(
            'SELECT amount_minor, currency FROM transactions WHERE id = ?'
          )
          .get('tx_keep')
      ).toEqual({ amount_minor: 123450, currency: 'KES' });
      expect(
        nativeDb
          .prepare('SELECT entity_id FROM sync_outbox WHERE id = ?')
          .get('ob_keep')
      ).toEqual({ entity_id: 'task_keep' });

      // New tables are usable after upgrade.
      nativeDb
        .prepare(
          `INSERT INTO budgets (id, month, category, amount_minor, currency, synced, created_at, updated_at)
           VALUES ('b1', '2026-12', 'food', 50000, 'KES', 0, 'x', 'x')`
        )
        .run();
      nativeDb
        .prepare(
          `INSERT INTO savings_targets (id, name, target_amount_minor, currency, status, synced, created_at, updated_at)
           VALUES ('st1', 'Goal', 100000, 'KES', 'active', 0, 'x', 'x')`
        )
        .run();
      expect(
        nativeDb.prepare('SELECT COUNT(*) AS c FROM budgets').get() as {
          c: number;
        }
      ).toMatchObject({ c: 1 });
    });

    it('upgrades a Phase 2.5 database (v5 with budgets) to v6 preserving budgets', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      await runMigrations(expoDb, PRE_006);
      // A soft-deleted budget must survive the upgrade and keep its
      // deleted_at marker so the partial unique index stays correct.
      nativeDb
        .prepare(
          `INSERT INTO budgets (id, month, category, amount_minor, currency, synced, created_at, updated_at, deleted_at)
           VALUES ('b_old', '2026-11', 'transport', 20000, 'USD', 0, 'x', 'x', '2026-11-20T00:00:00Z'),
                  ('b_live', '2026-11', 'food', 30000, 'KES', 0, 'x', 'x', NULL)`
        )
        .run();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(6);

      const rows = nativeDb
        .prepare('SELECT id, deleted_at FROM budgets ORDER BY id')
        .all() as { id: string; deleted_at: string | null }[];
      expect(rows).toEqual([
        { id: 'b_live', deleted_at: null },
        { id: 'b_old', deleted_at: '2026-11-20T00:00:00Z' },
      ]);

      // Partial unique index still enforced after upgrade: recreating the
      // soft-deleted identity is allowed, duplicating the live one is not.
      nativeDb
        .prepare(
          `INSERT INTO budgets (id, month, category, amount_minor, currency, synced, created_at, updated_at, deleted_at)
           VALUES ('b_recreate', '2026-11', 'transport', 25000, 'USD', 0, 'x', 'x', NULL)`
        )
        .run();
      expect(() =>
        nativeDb
          .prepare(
            `INSERT INTO budgets (id, month, category, amount_minor, currency, synced, created_at, updated_at)
             VALUES ('b_dup', '2026-11', 'food', 1, 'KES', 0, 'x', 'x')`
          )
          .run()
      ).toThrow();
    });

    it('is idempotent: re-running all six migrations changes nothing', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      await runMigrations(expoDb, ALL_MIGRATIONS);
      nativeDb
        .prepare(
          `INSERT INTO savings_targets (id, name, target_amount_minor, currency, status, synced, created_at, updated_at)
           VALUES ('st_keep', 'Keep', 5000, 'KES', 'active', 0, 'x', 'x')`
        )
        .run();

      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(6);
      expect(await getAppliedMigrations(expoDb)).toHaveLength(6);
      expect(
        nativeDb
          .prepare('SELECT name FROM savings_targets WHERE id = ?')
          .get('st_keep')
      ).toEqual({ name: 'Keep' });
    });

    it('rolls back migration 006 cleanly on failure and can be retried', async () => {
      const { expoDb, nativeDb } = createRealSQLiteAdapter();

      await runMigrations(expoDb, PRE_006);
      nativeDb
        .prepare(
          `INSERT INTO budgets (id, month, category, amount_minor, currency, synced, created_at, updated_at)
           VALUES ('b_safe', '2026-12', 'food', 1000, 'KES', 0, 'x', 'x')`
        )
        .run();

      // A failing v6 must not leave half-created savings tables behind.
      const failingV6: Migration = {
        version: 6,
        name: 'savings_targets',
        up: async (db: SQLiteDatabase) => {
          await db.execAsync(`
            CREATE TABLE savings_targets (id TEXT PRIMARY KEY);
            CREATE TABLE savings_contributions (id TEXT PRIMARY KEY);
            INSERT INTO savings_targets VALUES ('partial');
            INSERT INTO table_that_does_not_exist VALUES (1);
          `);
        },
      };

      await expect(
        runMigrations(expoDb, [...PRE_006, failingV6])
      ).rejects.toThrow();

      // schema_migrations stops at 5 and no partial v6 objects remain.
      const applied = await getAppliedMigrations(expoDb);
      expect(applied.map((m) => m.version)).toEqual([1, 2, 3, 4, 5]);
      const leftovers = nativeDb
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('savings_targets','savings_contributions')"
        )
        .all();
      expect(leftovers).toHaveLength(0);
      expect(
        nativeDb.prepare('SELECT COUNT(*) AS c FROM budgets').get() as {
          c: number;
        }
      ).toMatchObject({ c: 1 });

      // Retry with the real migration succeeds.
      const latestVersion = await runMigrations(expoDb, ALL_MIGRATIONS);
      expect(latestVersion).toBe(6);
    });
  });
});
