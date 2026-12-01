import type { SQLiteDatabase } from 'expo-sqlite';
import { SyncOutboxRepository } from '../../database/repositories/syncOutboxRepository';
import { withTransaction } from '../../database/sqlite';
import { generateUUID } from '../../utils/uuid';
import {
  budgetCreateSchema,
  budgetUpdateSchema,
  monthSchema,
  type BudgetCreateInput,
  type BudgetUpdateInput,
} from '../../schemas/financeSchemas';
import {
  budgetRowToDomain,
  type Budget,
  type BudgetOutboxPayload,
  type BudgetRow,
} from './types';

const ENTITY_TYPE = 'budget';

const nowIso = (): string => new Date().toISOString();

/**
 * Local-first budget persistence. Every mutation writes the entity
 * change and its sync_outbox record inside a single SQLite transaction —
 * if either fails, both roll back. The repository never performs network
 * I/O and never deletes rows physically.
 *
 * Active budget identity is (month, category, currency): at most one
 * non-deleted budget per combination, enforced both by a pre-check
 * (clear domain error) and by the partial unique index from migration
 * 005 (hard backstop). A budget is a spending plan — it never blocks or
 * modifies transactions.
 */
export class BudgetRepository {
  private readonly outbox: SyncOutboxRepository;

  constructor(private readonly db: SQLiteDatabase) {
    this.outbox = new SyncOutboxRepository(db);
  }

  private async enqueueBudgetEvent(
    operation: 'CREATE' | 'UPDATE' | 'DELETE',
    budget: Budget
  ): Promise<void> {
    const payload: BudgetOutboxPayload = {
      version: 1,
      entity: ENTITY_TYPE,
      budget,
    };
    await this.outbox.enqueue({
      entityType: ENTITY_TYPE,
      entityId: budget.id,
      operation,
      payload: { ...payload },
    });
  }

  /** Active budget with the same identity, optionally excluding one id. */
  private async findActiveByIdentity(
    month: string,
    category: string,
    currency: string,
    excludeId?: string
  ): Promise<BudgetRow | null> {
    return this.db.getFirstAsync<BudgetRow>(
      `SELECT * FROM budgets
       WHERE month = ? AND category = ? AND currency = ?
         AND deleted_at IS NULL
         ${excludeId ? 'AND id != ?' : ''}
       LIMIT 1;`,
      excludeId
        ? [month, category, currency, excludeId]
        : [month, category, currency]
    );
  }

  private async assertIdentityAvailable(
    month: string,
    category: string,
    currency: string,
    excludeId?: string
  ): Promise<void> {
    const existing = await this.findActiveByIdentity(
      month,
      category,
      currency,
      excludeId
    );
    if (existing) {
      throw new Error(
        `An active budget already exists for ${month} / ${category} / ${currency} — edit it instead`
      );
    }
  }

  async create(rawInput: BudgetCreateInput): Promise<Budget> {
    const input = budgetCreateSchema.parse(rawInput);
    const id = generateUUID();
    const timestamp = nowIso();

    const budget: Budget = {
      id,
      month: input.month,
      category: input.category,
      amountMinor: input.amountMinor,
      currency: input.currency,
      synced: false,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };

    await withTransaction(this.db, async () => {
      await this.assertIdentityAvailable(
        budget.month,
        budget.category,
        budget.currency
      );
      await this.db.runAsync(
        `INSERT INTO budgets (
          id, month, category, amount_minor, currency, synced,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          budget.id,
          budget.month,
          budget.category,
          budget.amountMinor,
          budget.currency,
          0,
          budget.createdAt,
          budget.updatedAt,
          budget.deletedAt,
        ]
      );
      await this.enqueueBudgetEvent('CREATE', budget);
    });

    return budget;
  }

  private async getRow(id: string): Promise<BudgetRow | null> {
    return this.db.getFirstAsync<BudgetRow>(
      'SELECT * FROM budgets WHERE id = ? AND deleted_at IS NULL;',
      [id]
    );
  }

  /** Includes soft-deleted rows; used for update guards and idempotent delete. */
  private async getRowIncludingDeleted(id: string): Promise<BudgetRow | null> {
    return this.db.getFirstAsync<BudgetRow>(
      'SELECT * FROM budgets WHERE id = ?;',
      [id]
    );
  }

  async getById(id: string): Promise<Budget | null> {
    const row = await this.getRow(id);
    return row ? budgetRowToDomain(row) : null;
  }

  /** Active budgets for a month, deterministically ordered. */
  async listByMonth(month: string): Promise<Budget[]> {
    const parsed = monthSchema.parse(month);
    const rows = await this.db.getAllAsync<BudgetRow>(
      `SELECT * FROM budgets
       WHERE month = ? AND deleted_at IS NULL
       ORDER BY category ASC, currency ASC, id ASC;`,
      [parsed]
    );
    return rows.map(budgetRowToDomain);
  }

  async update(id: string, rawInput: BudgetUpdateInput): Promise<Budget> {
    const input = budgetUpdateSchema.parse(rawInput);

    return withTransaction(this.db, async () => {
      const row = await this.getRowIncludingDeleted(id);
      if (!row || row.deleted_at !== null) {
        throw new Error(`Budget not found: ${id}`);
      }
      const existing = budgetRowToDomain(row);

      const merged: Budget = {
        ...existing,
        month: input.month ?? existing.month,
        category: input.category ?? existing.category,
        amountMinor: input.amountMinor ?? existing.amountMinor,
        currency: input.currency ?? existing.currency,
      };
      // Re-validate the full merged state — an update can never produce
      // an invalid budget even if the patch itself looked fine.
      budgetCreateSchema.parse({
        month: merged.month,
        category: merged.category,
        amountMinor: merged.amountMinor,
        currency: merged.currency,
      });
      await this.assertIdentityAvailable(
        merged.month,
        merged.category,
        merged.currency,
        id
      );

      const timestamp = nowIso();
      const updated: Budget = {
        ...merged,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE budgets
         SET month = ?, category = ?, amount_minor = ?, currency = ?,
             updated_at = ?, synced = 0
         WHERE id = ? AND deleted_at IS NULL;`,
        [
          updated.month,
          updated.category,
          updated.amountMinor,
          updated.currency,
          updated.updatedAt,
          id,
        ]
      );
      await this.enqueueBudgetEvent('UPDATE', updated);
      return updated;
    });
  }

  async delete(id: string): Promise<Budget> {
    return withTransaction(this.db, async () => {
      const row = await this.getRowIncludingDeleted(id);
      if (!row) {
        throw new Error(`Budget not found: ${id}`);
      }
      if (row.deleted_at !== null) {
        // Idempotent: already deleted — no duplicate outbox event.
        return budgetRowToDomain(row);
      }

      const timestamp = nowIso();
      const deleted: Budget = {
        ...budgetRowToDomain(row),
        deletedAt: timestamp,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE budgets
         SET deleted_at = ?, updated_at = ?, synced = 0
         WHERE id = ?;`,
        [timestamp, timestamp, id]
      );
      await this.enqueueBudgetEvent('DELETE', deleted);
      return deleted;
    });
  }
}
