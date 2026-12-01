import { runMigrations } from '../../../src/database/migrationRunner';
import { migration001 } from '../../../src/database/migrations/001_initial_schema';
import { migration002 } from '../../../src/database/migrations/002_convert_transaction_amounts_to_minor_units';
import { migration003 } from '../../../src/database/migrations/003_transaction_currency_integrity';
import { migration004 } from '../../../src/database/migrations/004_task_completion_metadata';
import { migration005 } from '../../../src/database/migrations/005_budget_envelopes';
import { migration006 } from '../../../src/database/migrations/006_savings_targets';
import { SavingsTargetRepository } from '../../../src/features/finance/savingsTargetRepository';
import { SavingsContributionRepository } from '../../../src/features/finance/savingsContributionRepository';
import {
  SavingsService,
  formatSavingsError,
} from '../../../src/features/finance/savingsService';
import {
  savingsTargetCreateSchema,
  savingsTargetUpdateSchema,
  savingsContributionCreateSchema,
  savingsContributionUpdateSchema,
} from '../../../src/schemas/financeSchemas';
import { createRealSQLiteAdapter } from '../../helpers/sqliteAdapter';
import type { SQLiteDatabase } from 'expo-sqlite';
import type {
  SavingsContributionOutboxPayload,
  SavingsTargetOutboxPayload,
} from '../../../src/features/finance/types';

const ALL_MIGRATIONS = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration005,
  migration006,
];

const validTarget = {
  name: 'Emergency fund',
  targetAmountMinor: 1000000,
  currency: 'KES',
};

const validContribution = {
  targetId: '',
  amountMinor: 50000,
  contributionDate: '2026-12-01',
};

interface OutboxRow {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  payload: string;
  status: string;
}

describe('Phase 2.6 — Savings targets & contributions', () => {
  let expoDb: SQLiteDatabase;
  let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];
  let targets: SavingsTargetRepository;
  let contributions: SavingsContributionRepository;
  let service: SavingsService;

  const outboxRows = (): OutboxRow[] =>
    nativeDb
      .prepare('SELECT * FROM sync_outbox ORDER BY rowid')
      .all() as OutboxRow[];

  const targetPayload = (row: OutboxRow): SavingsTargetOutboxPayload =>
    JSON.parse(row.payload) as SavingsTargetOutboxPayload;
  const contributionPayload = (
    row: OutboxRow
  ): SavingsContributionOutboxPayload =>
    JSON.parse(row.payload) as SavingsContributionOutboxPayload;

  const seedTarget = async (over: Record<string, unknown> = {}) =>
    targets.create({ ...validTarget, ...over });

  const seedContribution = async (
    targetId: string,
    over: Record<string, unknown> = {}
  ) => contributions.create({ ...validContribution, targetId, ...over });

  beforeEach(async () => {
    const adapter = createRealSQLiteAdapter();
    expoDb = adapter.expoDb;
    nativeDb = adapter.nativeDb;
    await runMigrations(expoDb, ALL_MIGRATIONS);
    targets = new SavingsTargetRepository(expoDb);
    contributions = new SavingsContributionRepository(expoDb);
    service = new SavingsService(targets, contributions);
  });

  afterEach(() => {
    nativeDb.close();
  });

  describe('Migration 006', () => {
    it('creates both tables with required columns and FK', async () => {
      const tCols = nativeDb
        .prepare("PRAGMA table_info('savings_targets')")
        .all() as { name: string; type: string; notnull: number }[];
      const tMap = new Map(tCols.map((c) => [c.name, c]));
      expect(tMap.get('target_amount_minor')?.type).toBe('INTEGER');
      expect(tMap.get('currency')?.notnull).toBe(1);
      expect(tMap.get('status')?.notnull).toBe(1);

      const cCols = nativeDb
        .prepare("PRAGMA table_info('savings_contributions')")
        .all() as { name: string; type: string; notnull: number }[];
      const cMap = new Map(cCols.map((c) => [c.name, c]));
      // Currency deliberately absent — inherited from the target.
      expect(cMap.has('currency')).toBe(false);
      expect(cMap.get('target_id')?.notnull).toBe(1);
      expect(cMap.get('amount_minor')?.type).toBe('INTEGER');

      const fk = nativeDb
        .prepare("PRAGMA foreign_key_list('savings_contributions')")
        .all() as { table: string; from: string; to: string }[];
      expect(fk).toEqual([
        expect.objectContaining({
          table: 'savings_targets',
          from: 'target_id',
          to: 'id',
        }),
      ]);
    });

    it('creates the three expected indexes', async () => {
      const indexes = nativeDb
        .prepare(
          `SELECT name FROM sqlite_master
           WHERE type='index' AND name LIKE 'idx_savings%'`
        )
        .all() as { name: string }[];
      expect(indexes.map((i) => i.name).sort()).toEqual([
        'idx_savings_contributions_target',
        'idx_savings_contributions_target_active',
        'idx_savings_targets_status',
      ]);
    });

    it('enforces the foreign key at the database level', async () => {
      expect(() =>
        nativeDb
          .prepare(
            `INSERT INTO savings_contributions
             (id, target_id, amount_minor, contribution_date, synced, created_at, updated_at)
             VALUES ('c1', 'missing-target', 100, '2026-01-01', 0, 'x', 'x')`
          )
          .run()
      ).toThrow();
    });

    it('preserves transactions, budgets and outbox data through the upgrade', async () => {
      const adapter2 = createRealSQLiteAdapter();
      const db2 = adapter2.expoDb;
      const nd2 = adapter2.nativeDb;
      await runMigrations(db2, ALL_MIGRATIONS.slice(0, 5));
      nd2
        .prepare(
          `INSERT INTO transactions
           (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
           VALUES ('keep-tx', 500, 'expense', 'food', '2026-12-01', 'USD', 1, 'x', 'x')`
        )
        .run();
      nd2
        .prepare(
          `INSERT INTO sync_outbox
           (id, entity_type, entity_id, operation, payload, client_timestamp, status, created_at, updated_at)
           VALUES ('keep-ev', 'transaction', 'keep-tx', 'CREATE', '{}', 'x', 'pending', 'x', 'x')`
        )
        .run();

      await runMigrations(db2, ALL_MIGRATIONS);

      const tx = nd2
        .prepare('SELECT currency FROM transactions WHERE id = ?')
        .get('keep-tx') as { currency: string };
      expect(tx.currency).toBe('USD');
      const ev = nd2
        .prepare('SELECT entity_type FROM sync_outbox WHERE id = ?')
        .get('keep-ev') as { entity_type: string };
      expect(ev.entity_type).toBe('transaction');
      nd2.close();
    });

    it('down migration drops both tables cleanly', async () => {
      await migration006.down?.(expoDb);
      const tables = nativeDb
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'savings%'`
        )
        .all() as { name: string }[];
      expect(tables).toHaveLength(0);
    });
  });

  describe('Validation schemas', () => {
    it('accepts a valid target and defaults currency to KES', () => {
      const parsed = savingsTargetCreateSchema.parse({
        name: 'Laptop',
        targetAmountMinor: 8000000,
      });
      expect(parsed.currency).toBe('KES');
      expect(parsed.targetDate).toBeUndefined();
    });

    it('rejects bad names, amounts, currencies, dates and unknown fields', () => {
      const base = { name: 'X', targetAmountMinor: 100, currency: 'KES' };
      expect(() =>
        savingsTargetCreateSchema.parse({ ...base, name: '  ' })
      ).toThrow();
      expect(() =>
        savingsTargetCreateSchema.parse({ ...base, name: 'a'.repeat(101) })
      ).toThrow();
      expect(() =>
        savingsTargetCreateSchema.parse({ ...base, targetAmountMinor: 0 })
      ).toThrow();
      expect(() =>
        savingsTargetCreateSchema.parse({ ...base, targetAmountMinor: -5 })
      ).toThrow();
      expect(() =>
        savingsTargetCreateSchema.parse({ ...base, targetAmountMinor: 1.5 })
      ).toThrow();
      expect(() =>
        savingsTargetCreateSchema.parse({
          ...base,
          targetAmountMinor: Number.MAX_SAFE_INTEGER + 1,
        })
      ).toThrow();
      expect(
        savingsTargetCreateSchema.parse({ ...base, currency: 'usd' }).currency
      ).toBe('USD');
      expect(() =>
        savingsTargetCreateSchema.parse({ ...base, currency: 'KE' })
      ).toThrow();
      expect(() =>
        savingsTargetCreateSchema.parse({ ...base, targetDate: '2026-02-30' })
      ).toThrow();
      expect(() =>
        savingsTargetCreateSchema.parse({ ...base, extra: 1 })
      ).toThrow();
    });

    it('update schema requires a field and rejects status/id/unknown fields', () => {
      expect(() => savingsTargetUpdateSchema.parse({})).toThrow();
      expect(() =>
        savingsTargetUpdateSchema.parse({ name: 'Y', status: 'archived' })
      ).toThrow();
      expect(() =>
        savingsTargetUpdateSchema.parse({ name: 'Y', id: 'x' })
      ).toThrow();
      expect(savingsTargetUpdateSchema.parse({ name: 'Y' })).toEqual({
        name: 'Y',
      });
      // targetDate: null clears the date.
      expect(savingsTargetUpdateSchema.parse({ targetDate: null })).toEqual({
        targetDate: null,
      });
    });

    it('contribution schemas enforce positive integer amounts and real dates', () => {
      const base = { ...validContribution, targetId: 't1' };
      expect(savingsContributionCreateSchema.parse(base).targetId).toBe('t1');
      expect(() =>
        savingsContributionCreateSchema.parse({ ...base, targetId: '' })
      ).toThrow();
      expect(() =>
        savingsContributionCreateSchema.parse({ ...base, amountMinor: 0 })
      ).toThrow();
      expect(() =>
        savingsContributionCreateSchema.parse({ ...base, amountMinor: -1 })
      ).toThrow();
      expect(() =>
        savingsContributionCreateSchema.parse({ ...base, amountMinor: 2.5 })
      ).toThrow();
      expect(() =>
        savingsContributionCreateSchema.parse({
          ...base,
          contributionDate: '2026-13-01',
        })
      ).toThrow();
      // currency can never be supplied — strict object.
      expect(() =>
        savingsContributionCreateSchema.parse({ ...base, currency: 'USD' })
      ).toThrow();

      expect(() => savingsContributionUpdateSchema.parse({})).toThrow();
      expect(() =>
        savingsContributionUpdateSchema.parse({ targetId: 'other' })
      ).toThrow();
      expect(() =>
        savingsContributionUpdateSchema.parse({ currency: 'USD' })
      ).toThrow();
      expect(
        savingsContributionUpdateSchema.parse({ amountMinor: 100 })
      ).toEqual({ amountMinor: 100 });
    });
  });

  describe('Target repository', () => {
    it('creates, reads and lists targets with defaults', async () => {
      const created = await seedTarget({ targetDate: '2027-06-30' });
      expect(created).toMatchObject({
        name: 'Emergency fund',
        targetAmountMinor: 1000000,
        currency: 'KES',
        status: 'active',
        targetDate: '2027-06-30',
        synced: false,
        deletedAt: null,
      });
      expect(await targets.getById(created.id)).toMatchObject({
        id: created.id,
      });
      expect(await targets.getById('nope')).toBeNull();

      // Default list hides archived but shows active + completed.
      await targets.setStatus(created.id, 'completed');
      const list = await targets.list();
      expect(list.map((t) => t.id)).toEqual([created.id]);
    });

    it('filters by status and includeArchived', async () => {
      const a = await seedTarget({ name: 'A' });
      const b = await seedTarget({ name: 'B' });
      const c = await seedTarget({ name: 'C' });
      await targets.setStatus(b.id, 'completed');
      await targets.setStatus(c.id, 'archived');

      expect(
        (await targets.list({ status: 'active' })).map((t) => t.id)
      ).toEqual([a.id]);
      expect(
        (await targets.list({ status: 'completed' })).map((t) => t.id)
      ).toEqual([b.id]);
      expect(
        (await targets.list({ status: 'archived' })).map((t) => t.id)
      ).toEqual([c.id]);
      expect((await targets.list({ includeArchived: true })).length).toBe(3);
      expect((await targets.list()).length).toBe(2); // archived hidden
    });

    it('updates fields, preserves id/created_at, synced=0', async () => {
      const created = await seedTarget();
      const updated = await targets.update(created.id, {
        name: 'Bigger fund',
        targetAmountMinor: 2000000,
        targetDate: null,
      });
      expect(updated.id).toBe(created.id);
      expect(updated.createdAt).toBe(created.createdAt);
      expect(updated.name).toBe('Bigger fund');
      expect(updated.targetAmountMinor).toBe(2000000);
      expect(updated.targetDate).toBeNull();
      expect(updated.synced).toBe(false);
    });

    it('rejects updates to unknown/deleted targets and empty patches', async () => {
      await expect(targets.update('missing', { name: 'X' })).rejects.toThrow(
        /not found/i
      );
      const created = await seedTarget();
      await targets.delete(created.id);
      await expect(targets.update(created.id, { name: 'X' })).rejects.toThrow(
        /not found/i
      );
    });

    it('setStatus transitions explicitly and is idempotent', async () => {
      const created = await seedTarget();
      const completed = await targets.setStatus(created.id, 'completed');
      expect(completed.status).toBe('completed');
      // Same status again — no new outbox event.
      const again = await targets.setStatus(created.id, 'completed');
      expect(again.status).toBe('completed');
      expect(outboxRows().filter((r) => r.operation === 'UPDATE')).toHaveLength(
        1
      );
      await targets.setStatus(created.id, 'archived');
      await targets.setStatus(created.id, 'active');
      expect((await targets.getById(created.id))?.status).toBe('active');
      await expect(
        targets.setStatus(created.id, 'bogus' as never)
      ).rejects.toThrow();
    });

    it('soft-deletes idempotently and never physically removes rows', async () => {
      const created = await seedTarget();
      const deleted = await targets.delete(created.id);
      expect(deleted.deletedAt).not.toBeNull();
      expect(await targets.getById(created.id)).toBeNull();
      expect(await targets.list()).toHaveLength(0);

      const row = nativeDb
        .prepare('SELECT deleted_at FROM savings_targets WHERE id = ?')
        .get(created.id) as { deleted_at: string };
      expect(row.deleted_at).not.toBeNull();

      const again = await targets.delete(created.id);
      expect(again.deletedAt).toBe(deleted.deletedAt);
      expect(outboxRows().filter((r) => r.operation === 'DELETE')).toHaveLength(
        1
      );
      await expect(targets.delete('missing')).rejects.toThrow(/not found/i);
    });
  });

  describe('Contribution repository', () => {
    it('creates, lists newest-first, updates and soft-deletes', async () => {
      const t = await seedTarget();
      const c1 = await seedContribution(t.id, {
        amountMinor: 100,
        contributionDate: '2026-01-01',
      });
      const c2 = await seedContribution(t.id, {
        amountMinor: 200,
        contributionDate: '2026-03-01',
      });

      const list = await contributions.listByTarget(t.id);
      expect(list.map((c) => c.id)).toEqual([c2.id, c1.id]);

      const updated = await contributions.update(c1.id, {
        amountMinor: 150,
        description: 'corrected',
      });
      expect(updated.id).toBe(c1.id);
      expect(updated.createdAt).toBe(c1.createdAt);
      expect(updated.amountMinor).toBe(150);
      expect(updated.targetId).toBe(t.id); // never reassignable
      expect(updated.synced).toBe(false);

      await contributions.delete(c2.id);
      const after = await contributions.listByTarget(t.id);
      expect(after.map((c) => c.id)).toEqual([c1.id]);
      const row = nativeDb
        .prepare('SELECT deleted_at FROM savings_contributions WHERE id = ?')
        .get(c2.id) as { deleted_at: string };
      expect(row.deleted_at).not.toBeNull();
    });

    it('rejects contributions for missing, deleted, completed or archived targets', async () => {
      await expect(
        contributions.create({ ...validContribution, targetId: 'ghost' })
      ).rejects.toThrow(/not found/i);

      const t = await seedTarget();
      await targets.setStatus(t.id, 'completed');
      await expect(seedContribution(t.id)).rejects.toThrow(/reactivate/i);
      await targets.setStatus(t.id, 'archived');
      await expect(seedContribution(t.id)).rejects.toThrow(/reactivate/i);

      const t2 = await seedTarget({ name: 'Two' });
      await targets.delete(t2.id);
      await expect(seedContribution(t2.id)).rejects.toThrow(/not found/i);
    });

    it('allows correcting/deleting contributions on non-active targets', async () => {
      const t = await seedTarget();
      const c = await seedContribution(t.id);
      await targets.setStatus(t.id, 'completed');
      // History correction must never be blocked by lifecycle.
      const updated = await contributions.update(c.id, { amountMinor: 1 });
      expect(updated.amountMinor).toBe(1);
      const deleted = await contributions.delete(c.id);
      expect(deleted.deletedAt).not.toBeNull();
    });

    it('update cannot reassign targetId and rejects unknown ids', async () => {
      const t1 = await seedTarget({ name: 'One' });
      const t2 = await seedTarget({ name: 'Two' });
      const c = await seedContribution(t1.id);
      await expect(
        contributions.update(c.id, { targetId: t2.id } as never)
      ).rejects.toThrow();
      await expect(
        contributions.update('missing', { amountMinor: 1 })
      ).rejects.toThrow(/not found/i);
      await contributions.delete(c.id);
      await expect(
        contributions.update(c.id, { amountMinor: 1 })
      ).rejects.toThrow(/not found/i);
      const again = await contributions.delete(c.id);
      expect(again.deletedAt).not.toBeNull();
    });
  });

  describe('Outbox atomicity', () => {
    it('create writes target + exactly one CREATE event atomically', async () => {
      const created = await seedTarget();
      const rows = outboxRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        entity_type: 'savings_target',
        entity_id: created.id,
        operation: 'CREATE',
      });
      const payload = targetPayload(rows[0]!);
      expect(payload.version).toBe(1);
      expect(payload.entity).toBe('savings_target');
      expect(payload.target.id).toBe(created.id);
      expect(payload.target.targetAmountMinor).toBe(1000000);
    });

    it('rolls back target insert when outbox enqueue fails', async () => {
      nativeDb.exec(`
        CREATE TRIGGER fail_st_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'savings_target'
        BEGIN SELECT RAISE(ABORT, 'forced outbox failure'); END;
      `);
      await expect(seedTarget()).rejects.toThrow();
      const count = nativeDb
        .prepare('SELECT COUNT(*) AS c FROM savings_targets')
        .get() as { c: number };
      expect(count.c).toBe(0);
      expect(outboxRows()).toHaveLength(0);
    });

    it('rolls back target update/status/delete when outbox fails', async () => {
      const created = await seedTarget();
      nativeDb.exec(`
        CREATE TRIGGER fail_st_update
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'savings_target' AND NEW.operation = 'UPDATE'
        BEGIN SELECT RAISE(ABORT, 'forced'); END;
      `);
      await expect(
        targets.update(created.id, { name: 'New' })
      ).rejects.toThrow();
      await expect(
        targets.setStatus(created.id, 'completed')
      ).rejects.toThrow();
      expect((await targets.getById(created.id))?.name).toBe('Emergency fund');
      expect((await targets.getById(created.id))?.status).toBe('active');

      nativeDb.exec('DROP TRIGGER fail_st_update');
      nativeDb.exec(`
        CREATE TRIGGER fail_st_delete
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'savings_target' AND NEW.operation = 'DELETE'
        BEGIN SELECT RAISE(ABORT, 'forced'); END;
      `);
      await expect(targets.delete(created.id)).rejects.toThrow();
      expect(await targets.getById(created.id)).not.toBeNull();
    });

    it('rolls back contribution mutations when outbox enqueue fails', async () => {
      const t = await seedTarget();
      nativeDb.exec(`
        CREATE TRIGGER fail_sc_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'savings_contribution'
        BEGIN SELECT RAISE(ABORT, 'forced'); END;
      `);
      await expect(seedContribution(t.id)).rejects.toThrow();
      const count = nativeDb
        .prepare('SELECT COUNT(*) AS c FROM savings_contributions')
        .get() as { c: number };
      expect(count.c).toBe(0);
    });

    it('contribution create/update/delete each produce one versioned event', async () => {
      const t = await seedTarget();
      const c = await seedContribution(t.id);
      await contributions.update(c.id, { amountMinor: 42 });
      await contributions.delete(c.id);

      const scRows = outboxRows().filter(
        (r) => r.entity_type === 'savings_contribution'
      );
      expect(scRows.map((r) => r.operation)).toEqual([
        'CREATE',
        'UPDATE',
        'DELETE',
      ]);
      const updatePayload = contributionPayload(scRows[1]!);
      expect(updatePayload.contribution.amountMinor).toBe(42);
      expect(updatePayload.version).toBe(1);
      const deletePayload = contributionPayload(scRows[2]!);
      expect(deletePayload.contribution.deletedAt).not.toBeNull();
    });

    it('a failed contribution create leaves no row and no event', async () => {
      const t = await seedTarget();
      nativeDb.exec(`
        CREATE TRIGGER fail_sc_create
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'savings_contribution' AND NEW.operation = 'CREATE'
        BEGIN SELECT RAISE(ABORT, 'forced'); END;
      `);
      await expect(seedContribution(t.id)).rejects.toThrow();
      expect(
        nativeDb
          .prepare('SELECT COUNT(*) AS c FROM savings_contributions')
          .get()
      ).toEqual({ c: 0 });
      expect(
        outboxRows().filter((r) => r.entity_type === 'savings_contribution')
      ).toHaveLength(0);
    });
  });

  describe('Progress calculation', () => {
    it('returns zero progress for a target with no contributions', async () => {
      const t = await seedTarget();
      const p = await service.getTargetProgress(t.id);
      expect(p).toMatchObject({
        totalSavedMinor: 0,
        remainingMinor: 1000000,
        oversavedMinor: 0,
        progressPercent: 0,
        contributionCount: 0,
        isTargetReached: false,
      });
    });

    it('aggregates multiple contributions exactly', async () => {
      const t = await seedTarget({ targetAmountMinor: 1000 });
      await seedContribution(t.id, { amountMinor: 400 });
      await seedContribution(t.id, { amountMinor: 250 });
      const p = await service.getTargetProgress(t.id);
      expect(p.totalSavedMinor).toBe(650);
      expect(p.remainingMinor).toBe(350);
      expect(p.progressPercent).toBe(65);
      expect(p.contributionCount).toBe(2);
    });

    it('reaching exactly the target sets isTargetReached without auto-completing', async () => {
      const t = await seedTarget({ targetAmountMinor: 1000 });
      await seedContribution(t.id, { amountMinor: 1000 });
      const p = await service.getTargetProgress(t.id);
      expect(p.isTargetReached).toBe(true);
      expect(p.remainingMinor).toBe(0);
      // The target stays active — completion is an explicit user action.
      expect(p.target.status).toBe('active');
    });

    it('oversaving reports negative remaining and positive oversaved', async () => {
      const t = await seedTarget({ targetAmountMinor: 1000 });
      await seedContribution(t.id, { amountMinor: 1300 });
      const p = await service.getTargetProgress(t.id);
      expect(p.remainingMinor).toBe(-300);
      expect(p.oversavedMinor).toBe(300);
      expect(p.progressPercent).toBe(130);
      expect(p.isTargetReached).toBe(true);
    });

    it('excludes soft-deleted contributions and reacts to edits', async () => {
      const t = await seedTarget({ targetAmountMinor: 1000 });
      const c1 = await seedContribution(t.id, { amountMinor: 600 });
      const c2 = await seedContribution(t.id, { amountMinor: 600 });
      let p = await service.getTargetProgress(t.id);
      expect(p.totalSavedMinor).toBe(1200);
      expect(p.oversavedMinor).toBe(200);

      await contributions.update(c1.id, { amountMinor: 100 });
      p = await service.getTargetProgress(t.id);
      expect(p.totalSavedMinor).toBe(700);
      expect(p.isTargetReached).toBe(false);

      await contributions.delete(c2.id);
      p = await service.getTargetProgress(t.id);
      expect(p.totalSavedMinor).toBe(100);
      expect(p.contributionCount).toBe(1);
    });

    it('keeps targets and currencies isolated', async () => {
      const kes = await seedTarget({
        name: 'KES goal',
        targetAmountMinor: 1000,
        currency: 'KES',
      });
      const usd = await seedTarget({
        name: 'USD goal',
        targetAmountMinor: 500,
        currency: 'USD',
      });
      await seedContribution(kes.id, { amountMinor: 700 });
      await seedContribution(usd.id, { amountMinor: 100 });

      const overview = await service.getSavingsOverview({
        includeArchived: true,
      });
      const kesP = overview.find((o) => o.target.id === kes.id);
      const usdP = overview.find((o) => o.target.id === usd.id);
      expect(kesP?.totalSavedMinor).toBe(700);
      expect(usdP?.totalSavedMinor).toBe(100);
      // Progress is per-target — no cross-target bleed.
      expect(kesP?.remainingMinor).toBe(300);
      expect(usdP?.remainingMinor).toBe(400);
    });

    it('never infers savings from transactions or budgets', async () => {
      const t = await seedTarget({ targetAmountMinor: 100000 });
      // Seed income/expense transactions directly — progress must stay 0.
      nativeDb
        .prepare(
          `INSERT INTO transactions
           (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
           VALUES ('tx1', 90000, 'income', 'salary', '2026-12-01', 'KES', 0, 'x', 'x')`
        )
        .run();
      const p = await service.getTargetProgress(t.id);
      expect(p.totalSavedMinor).toBe(0);
      expect(p.contributionCount).toBe(0);
    });

    it('supports large safe aggregates', async () => {
      const t = await seedTarget({
        name: 'Big',
        targetAmountMinor: Number.MAX_SAFE_INTEGER - 10,
      });
      await seedContribution(t.id, {
        amountMinor: Number.MAX_SAFE_INTEGER - 100,
      });
      await seedContribution(t.id, { amountMinor: 50 });
      const p = await service.getTargetProgress(t.id);
      expect(p.totalSavedMinor).toBe(Number.MAX_SAFE_INTEGER - 50);
    });
  });

  describe('Service lifecycle', () => {
    it('completes, reactivates and archives via explicit actions', async () => {
      const t = await service.createTarget(validTarget);
      expect((await service.completeTarget(t.id)).status).toBe('completed');
      expect((await service.reactivateTarget(t.id)).status).toBe('active');
      expect((await service.archiveTarget(t.id)).status).toBe('archived');
      expect((await service.getTarget(t.id))?.status).toBe('archived');
    });

    it('reactivated target accepts contributions again', async () => {
      const t = await service.createTarget(validTarget);
      await service.completeTarget(t.id);
      await expect(
        service.addContribution({
          targetId: t.id,
          amountMinor: 1,
          contributionDate: '2026-12-01',
        })
      ).rejects.toThrow(/reactivate/i);
      await service.reactivateTarget(t.id);
      const c = await service.addContribution({
        targetId: t.id,
        amountMinor: 1,
        contributionDate: '2026-12-01',
      });
      expect(c.targetId).toBe(t.id);
    });

    it('rejects currency change once active contributions exist', async () => {
      const t = await service.createTarget(validTarget);
      await service.addContribution({
        targetId: t.id,
        amountMinor: 100,
        contributionDate: '2026-12-01',
      });
      await expect(
        service.updateTarget(t.id, { currency: 'USD' })
      ).rejects.toThrow(/currency/i);
      // Same-currency "change" and non-currency edits still work.
      const updated = await service.updateTarget(t.id, {
        currency: 'kes',
        name: 'Renamed',
      });
      expect(updated.currency).toBe('KES');
      expect(updated.name).toBe('Renamed');
    });

    it('allows currency change before any contributions exist', async () => {
      const t = await service.createTarget(validTarget);
      const updated = await service.updateTarget(t.id, { currency: 'USD' });
      expect(updated.currency).toBe('USD');
    });

    it('updateTarget on missing target rejects clearly', async () => {
      await expect(
        service.updateTarget('missing', { name: 'X' })
      ).rejects.toThrow(/not found/i);
    });

    it('formatSavingsError renders zod and plain errors', () => {
      expect(formatSavingsError(new Error('boom'))).toBe('boom');
      expect(
        formatSavingsError(
          savingsTargetCreateSchema.safeParse({ name: '' }).error
        )
      ).toContain('required');
    });
  });
});
