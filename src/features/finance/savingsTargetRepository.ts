import type { SQLiteDatabase } from 'expo-sqlite';
import { SyncOutboxRepository } from '../../database/repositories/syncOutboxRepository';
import { withTransaction } from '../../database/sqlite';
import { generateUUID } from '../../utils/uuid';
import {
  savingsTargetCreateSchema,
  savingsTargetUpdateSchema,
  savingsTargetStatusEnum,
  savingsTargetListSchema,
  type SavingsTargetCreateInput,
  type SavingsTargetUpdateInput,
  type SavingsTargetListOptionsInput,
  type SavingsTargetStatus,
} from '../../schemas/financeSchemas';
import {
  savingsTargetRowToDomain,
  type SavingsTarget,
  type SavingsTargetOutboxPayload,
  type SavingsTargetRow,
} from './types';

const ENTITY_TYPE = 'savings_target';

const nowIso = (): string => new Date().toISOString();

/**
 * Local-first savings-target persistence. Every mutation writes the
 * entity change and its sync_outbox record inside a single SQLite
 * transaction — if either fails, both roll back. Never performs
 * network I/O and never deletes rows physically.
 *
 * Lifecycle is explicit: 'active' | 'completed' | 'archived' via
 * setStatus (an UPDATE outbox event). A target is a goal, not an
 * account — it never holds a balance.
 */
export class SavingsTargetRepository {
  private readonly outbox: SyncOutboxRepository;

  constructor(private readonly db: SQLiteDatabase) {
    this.outbox = new SyncOutboxRepository(db);
  }

  private async enqueueTargetEvent(
    operation: 'CREATE' | 'UPDATE' | 'DELETE',
    target: SavingsTarget
  ): Promise<void> {
    const payload: SavingsTargetOutboxPayload = {
      version: 1,
      entity: ENTITY_TYPE,
      target,
    };
    await this.outbox.enqueue({
      entityType: ENTITY_TYPE,
      entityId: target.id,
      operation,
      payload: { ...payload },
    });
  }

  async create(rawInput: SavingsTargetCreateInput): Promise<SavingsTarget> {
    const input = savingsTargetCreateSchema.parse(rawInput);
    const id = generateUUID();
    const timestamp = nowIso();

    const target: SavingsTarget = {
      id,
      name: input.name,
      description: input.description || null,
      targetAmountMinor: input.targetAmountMinor,
      currency: input.currency,
      targetDate: input.targetDate ?? null,
      status: 'active',
      synced: false,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };

    await withTransaction(this.db, async () => {
      await this.db.runAsync(
        `INSERT INTO savings_targets (
          id, name, description, target_amount_minor, currency,
          target_date, status, synced, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          target.id,
          target.name,
          target.description,
          target.targetAmountMinor,
          target.currency,
          target.targetDate,
          target.status,
          0,
          target.createdAt,
          target.updatedAt,
          target.deletedAt,
        ]
      );
      await this.enqueueTargetEvent('CREATE', target);
    });

    return target;
  }

  private async getRow(id: string): Promise<SavingsTargetRow | null> {
    return this.db.getFirstAsync<SavingsTargetRow>(
      'SELECT * FROM savings_targets WHERE id = ? AND deleted_at IS NULL;',
      [id]
    );
  }

  /** Includes soft-deleted rows; used for guards and idempotent delete. */
  private async getRowIncludingDeleted(
    id: string
  ): Promise<SavingsTargetRow | null> {
    return this.db.getFirstAsync<SavingsTargetRow>(
      'SELECT * FROM savings_targets WHERE id = ?;',
      [id]
    );
  }

  async getById(id: string): Promise<SavingsTarget | null> {
    const row = await this.getRow(id);
    return row ? savingsTargetRowToDomain(row) : null;
  }

  /**
   * Non-deleted targets, optionally filtered by lifecycle status.
   * Deterministic order: newest first, id as tiebreak.
   */
  async list(
    rawOptions?: SavingsTargetListOptionsInput
  ): Promise<SavingsTarget[]> {
    const options = savingsTargetListSchema.parse(rawOptions ?? {});
    const clauses: string[] = ['deleted_at IS NULL'];
    const params: (string | number)[] = [];
    if (options.status) {
      clauses.push('status = ?');
      params.push(options.status);
    } else if (!options.includeArchived) {
      // Default list hides archived targets.
      clauses.push("status != 'archived'");
    }
    const rows = await this.db.getAllAsync<SavingsTargetRow>(
      `SELECT * FROM savings_targets
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT ?;`,
      [...params, options.limit]
    );
    return rows.map(savingsTargetRowToDomain);
  }

  async update(
    id: string,
    rawInput: SavingsTargetUpdateInput
  ): Promise<SavingsTarget> {
    const input = savingsTargetUpdateSchema.parse(rawInput);

    return withTransaction(this.db, async () => {
      const row = await this.getRowIncludingDeleted(id);
      if (!row || row.deleted_at !== null) {
        throw new Error(`Savings target not found: ${id}`);
      }
      const existing = savingsTargetRowToDomain(row);

      // Re-validate the merged state — an update can never produce an
      // invalid target even if the patch itself looked fine.
      const merged = savingsTargetCreateSchema.parse({
        name: input.name ?? existing.name,
        description:
          input.description !== undefined
            ? input.description || null
            : existing.description,
        targetAmountMinor:
          input.targetAmountMinor ?? existing.targetAmountMinor,
        currency: input.currency ?? existing.currency,
        targetDate:
          input.targetDate !== undefined
            ? input.targetDate
            : existing.targetDate,
      });

      const timestamp = nowIso();
      const updated: SavingsTarget = {
        ...existing,
        name: merged.name,
        description: merged.description ?? null,
        targetAmountMinor: merged.targetAmountMinor,
        currency: merged.currency,
        targetDate: merged.targetDate ?? null,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE savings_targets
         SET name = ?, description = ?, target_amount_minor = ?,
             currency = ?, target_date = ?, updated_at = ?, synced = 0
         WHERE id = ? AND deleted_at IS NULL;`,
        [
          updated.name,
          updated.description,
          updated.targetAmountMinor,
          updated.currency,
          updated.targetDate,
          updated.updatedAt,
          id,
        ]
      );
      await this.enqueueTargetEvent('UPDATE', updated);
      return updated;
    });
  }

  /**
   * Explicit lifecycle transition (active/completed/archived).
   * Emits an UPDATE outbox event carrying the post-change snapshot.
   */
  async setStatus(
    id: string,
    status: SavingsTargetStatus
  ): Promise<SavingsTarget> {
    const parsedStatus = savingsTargetStatusEnum.parse(status);

    return withTransaction(this.db, async () => {
      const row = await this.getRowIncludingDeleted(id);
      if (!row || row.deleted_at !== null) {
        throw new Error(`Savings target not found: ${id}`);
      }
      const existing = savingsTargetRowToDomain(row);
      if (existing.status === parsedStatus) {
        return existing; // idempotent — no duplicate outbox event
      }

      const timestamp = nowIso();
      const updated: SavingsTarget = {
        ...existing,
        status: parsedStatus,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE savings_targets
         SET status = ?, updated_at = ?, synced = 0
         WHERE id = ? AND deleted_at IS NULL;`,
        [parsedStatus, timestamp, id]
      );
      await this.enqueueTargetEvent('UPDATE', updated);
      return updated;
    });
  }

  async delete(id: string): Promise<SavingsTarget> {
    return withTransaction(this.db, async () => {
      const row = await this.getRowIncludingDeleted(id);
      if (!row) {
        throw new Error(`Savings target not found: ${id}`);
      }
      if (row.deleted_at !== null) {
        // Idempotent: already deleted — no duplicate outbox event.
        return savingsTargetRowToDomain(row);
      }

      const timestamp = nowIso();
      const deleted: SavingsTarget = {
        ...savingsTargetRowToDomain(row),
        deletedAt: timestamp,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE savings_targets
         SET deleted_at = ?, updated_at = ?, synced = 0
         WHERE id = ?;`,
        [timestamp, timestamp, id]
      );
      await this.enqueueTargetEvent('DELETE', deleted);
      return deleted;
    });
  }
}
