import type { SQLiteDatabase } from 'expo-sqlite';
import { SyncOutboxRepository } from '../../database/repositories/syncOutboxRepository';
import { withTransaction } from '../../database/sqlite';
import { generateUUID } from '../../utils/uuid';
import {
  savingsContributionCreateSchema,
  savingsContributionUpdateSchema,
  savingsContributionListSchema,
  type SavingsContributionCreateInput,
  type SavingsContributionUpdateInput,
  type SavingsContributionListOptionsInput,
} from '../../schemas/financeSchemas';
import { SavingsTargetRepository } from './savingsTargetRepository';
import {
  savingsContributionRowToDomain,
  type SavingsContribution,
  type SavingsContributionOutboxPayload,
  type SavingsContributionRow,
} from './types';

const ENTITY_TYPE = 'savings_contribution';

const nowIso = (): string => new Date().toISOString();

/** Aggregate row shape for progress queries. */
export interface ContributionAggregate {
  targetId: string;
  totalSavedMinor: number;
  contributionCount: number;
}

/**
 * Local-first savings-contribution persistence. Every mutation writes
 * the entity change and its sync_outbox record inside a single SQLite
 * transaction — atomic or nothing. Never performs network I/O and
 * never deletes rows physically.
 *
 * Guards: a contribution may only be CREATED against an existing,
 * non-deleted, ACTIVE target (completed/archived targets require an
 * explicit reactivation first). Corrections and soft-deletes of
 * existing contributions remain possible on any non-deleted target —
 * fixing history must never be blocked by lifecycle state.
 *
 * Currency is inherited from the target and never stored here, so a
 * contribution can never disagree with its target's currency.
 */
export class SavingsContributionRepository {
  private readonly outbox: SyncOutboxRepository;
  private readonly targets: SavingsTargetRepository;

  constructor(private readonly db: SQLiteDatabase) {
    this.outbox = new SyncOutboxRepository(db);
    this.targets = new SavingsTargetRepository(db);
  }

  private async enqueueEvent(
    operation: 'CREATE' | 'UPDATE' | 'DELETE',
    contribution: SavingsContribution
  ): Promise<void> {
    const payload: SavingsContributionOutboxPayload = {
      version: 1,
      entity: ENTITY_TYPE,
      contribution,
    };
    await this.outbox.enqueue({
      entityType: ENTITY_TYPE,
      entityId: contribution.id,
      operation,
      payload: { ...payload },
    });
  }

  /** True when the target has at least one non-deleted contribution. */
  async hasActiveContributions(targetId: string): Promise<boolean> {
    const row = await this.db.getFirstAsync<{ c: number }>(
      `SELECT COUNT(*) AS c FROM savings_contributions
       WHERE target_id = ? AND deleted_at IS NULL;`,
      [targetId]
    );
    return (row?.c ?? 0) > 0;
  }

  async create(
    rawInput: SavingsContributionCreateInput
  ): Promise<SavingsContribution> {
    const input = savingsContributionCreateSchema.parse(rawInput);
    const id = generateUUID();
    const timestamp = nowIso();

    const contribution: SavingsContribution = {
      id,
      targetId: input.targetId,
      amountMinor: input.amountMinor,
      contributionDate: input.contributionDate,
      description: input.description || null,
      synced: false,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };

    await withTransaction(this.db, async () => {
      // Guard inside the transaction: target must exist, be active.
      const target = await this.targets.getById(input.targetId);
      if (!target) {
        throw new Error(`Savings target not found: ${input.targetId}`);
      }
      if (target.status !== 'active') {
        throw new Error(
          `Cannot add contributions to a ${target.status} savings target — reactivate it first`
        );
      }

      await this.db.runAsync(
        `INSERT INTO savings_contributions (
          id, target_id, amount_minor, contribution_date, description,
          synced, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          contribution.id,
          contribution.targetId,
          contribution.amountMinor,
          contribution.contributionDate,
          contribution.description,
          0,
          contribution.createdAt,
          contribution.updatedAt,
          contribution.deletedAt,
        ]
      );
      await this.enqueueEvent('CREATE', contribution);
    });

    return contribution;
  }

  private async getRow(id: string): Promise<SavingsContributionRow | null> {
    return this.db.getFirstAsync<SavingsContributionRow>(
      'SELECT * FROM savings_contributions WHERE id = ? AND deleted_at IS NULL;',
      [id]
    );
  }

  private async getRowIncludingDeleted(
    id: string
  ): Promise<SavingsContributionRow | null> {
    return this.db.getFirstAsync<SavingsContributionRow>(
      'SELECT * FROM savings_contributions WHERE id = ?;',
      [id]
    );
  }

  async getById(id: string): Promise<SavingsContribution | null> {
    const row = await this.getRow(id);
    return row ? savingsContributionRowToDomain(row) : null;
  }

  /**
   * Contribution history for one target, newest contribution date
   * first (id as deterministic tiebreak), bounded by `limit`.
   */
  async listByTarget(
    targetId: string,
    rawOptions?: SavingsContributionListOptionsInput
  ): Promise<SavingsContribution[]> {
    const options = savingsContributionListSchema.parse(rawOptions ?? {});
    const rows = await this.db.getAllAsync<SavingsContributionRow>(
      `SELECT * FROM savings_contributions
       WHERE target_id = ? AND deleted_at IS NULL
       ORDER BY contribution_date DESC, id DESC
       LIMIT ?;`,
      [targetId, options.limit]
    );
    return rows.map(savingsContributionRowToDomain);
  }

  async update(
    id: string,
    rawInput: SavingsContributionUpdateInput
  ): Promise<SavingsContribution> {
    const input = savingsContributionUpdateSchema.parse(rawInput);

    return withTransaction(this.db, async () => {
      const row = await this.getRowIncludingDeleted(id);
      if (!row || row.deleted_at !== null) {
        throw new Error(`Savings contribution not found: ${id}`);
      }
      const existing = savingsContributionRowToDomain(row);

      const merged = savingsContributionCreateSchema.parse({
        targetId: existing.targetId,
        amountMinor: input.amountMinor ?? existing.amountMinor,
        contributionDate: input.contributionDate ?? existing.contributionDate,
        description:
          input.description !== undefined
            ? input.description || null
            : existing.description,
      });

      const timestamp = nowIso();
      const updated: SavingsContribution = {
        ...existing,
        amountMinor: merged.amountMinor,
        contributionDate: merged.contributionDate,
        description: merged.description ?? null,
        updatedAt: timestamp,
        synced: false,
      };

      // target_id is intentionally absent from the SET clause — a
      // contribution can never be reassigned through an update.
      await this.db.runAsync(
        `UPDATE savings_contributions
         SET amount_minor = ?, contribution_date = ?, description = ?,
             updated_at = ?, synced = 0
         WHERE id = ? AND deleted_at IS NULL;`,
        [
          updated.amountMinor,
          updated.contributionDate,
          updated.description,
          updated.updatedAt,
          id,
        ]
      );
      await this.enqueueEvent('UPDATE', updated);
      return updated;
    });
  }

  async delete(id: string): Promise<SavingsContribution> {
    return withTransaction(this.db, async () => {
      const row = await this.getRowIncludingDeleted(id);
      if (!row) {
        throw new Error(`Savings contribution not found: ${id}`);
      }
      if (row.deleted_at !== null) {
        return savingsContributionRowToDomain(row); // idempotent
      }

      const timestamp = nowIso();
      const deleted: SavingsContribution = {
        ...savingsContributionRowToDomain(row),
        deletedAt: timestamp,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE savings_contributions
         SET deleted_at = ?, updated_at = ?, synced = 0
         WHERE id = ?;`,
        [timestamp, timestamp, id]
      );
      await this.enqueueEvent('DELETE', deleted);
      return deleted;
    });
  }

  /**
   * Grouped progress aggregates (SUM + COUNT) for the given targets —
   * one query for the whole overview, no N+1. Integer SUM() only;
   * safe-integer validation throws, SQLite int64 overflow propagates.
   * Targets absent from the result have zero saved / zero count.
   */
  async getProgressForTargets(
    targetIds: string[]
  ): Promise<Map<string, ContributionAggregate>> {
    const result = new Map<string, ContributionAggregate>();
    if (targetIds.length === 0) return result;

    const placeholders = targetIds.map(() => '?').join(', ');
    interface AggRow {
      target_id: string;
      total_minor: number | null;
      cnt: number;
    }
    const rows = await this.db.getAllAsync<AggRow>(
      `SELECT target_id, SUM(amount_minor) AS total_minor, COUNT(*) AS cnt
       FROM savings_contributions
       WHERE deleted_at IS NULL AND target_id IN (${placeholders})
       GROUP BY target_id;`,
      targetIds
    );

    for (const row of rows) {
      const total = row.total_minor ?? 0;
      if (!Number.isSafeInteger(total)) {
        throw new Error(
          `Savings aggregate for target ${row.target_id} exceeds the safe integer range`
        );
      }
      result.set(row.target_id, {
        targetId: row.target_id,
        totalSavedMinor: total,
        contributionCount: row.cnt,
      });
    }
    return result;
  }

  /** Progress aggregate for a single target (zero when none). */
  async getProgress(targetId: string): Promise<ContributionAggregate> {
    const map = await this.getProgressForTargets([targetId]);
    return (
      map.get(targetId) ?? {
        targetId,
        totalSavedMinor: 0,
        contributionCount: 0,
      }
    );
  }
}
