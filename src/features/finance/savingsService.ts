import { ZodError } from 'zod';
import {
  savingsTargetCreateSchema,
  savingsTargetUpdateSchema,
  savingsContributionCreateSchema,
  savingsContributionUpdateSchema,
  savingsTargetListSchema,
  savingsContributionListSchema,
  type SavingsTargetCreateInput,
  type SavingsTargetUpdateInput,
  type SavingsContributionCreateInput,
  type SavingsContributionUpdateInput,
  type SavingsTargetListOptionsInput,
  type SavingsContributionListOptionsInput,
  type SavingsTargetStatus,
} from '../../schemas/financeSchemas';
import { SavingsTargetRepository } from './savingsTargetRepository';
import { SavingsContributionRepository } from './savingsContributionRepository';
import type {
  SavingsContribution,
  SavingsTarget,
  SavingsTargetProgress,
} from './types';

/**
 * Domain orchestration for savings targets. Progress is derived ONLY
 * from explicitly recorded contributions — never from transactions,
 * budgets, net cash flow or assumed balances.
 *
 * Lifecycle is explicit: completing, reactivating and archiving are
 * user actions. Reaching the target amount never auto-completes;
 * adding contributions requires an 'active' target.
 */
export class SavingsService {
  constructor(
    private readonly targets: SavingsTargetRepository,
    private readonly contributions: SavingsContributionRepository
  ) {}

  // ---- Targets ----

  async createTarget(rawInput: unknown): Promise<SavingsTarget> {
    const input: SavingsTargetCreateInput =
      savingsTargetCreateSchema.parse(rawInput);
    return this.targets.create(input);
  }

  async getTarget(id: string): Promise<SavingsTarget | null> {
    return this.targets.getById(id);
  }

  async listTargets(
    rawOptions?: SavingsTargetListOptionsInput
  ): Promise<SavingsTarget[]> {
    const options = savingsTargetListSchema.parse(rawOptions ?? {});
    return this.targets.list(options);
  }

  async updateTarget(id: string, rawInput: unknown): Promise<SavingsTarget> {
    const input: SavingsTargetUpdateInput =
      savingsTargetUpdateSchema.parse(rawInput);

    // Currency is inherited by every contribution — changing it while
    // active contributions exist would silently reinterpret recorded
    // money in another currency. Reject; allow only contribution-free
    // targets to change currency.
    if (input.currency !== undefined) {
      const existing = await this.targets.getById(id);
      if (!existing) {
        throw new Error(`Savings target not found: ${id}`);
      }
      const normalized = input.currency.toUpperCase();
      if (normalized !== existing.currency) {
        const hasContributions =
          await this.contributions.hasActiveContributions(id);
        if (hasContributions) {
          throw new Error(
            'Cannot change currency: this target has recorded contributions'
          );
        }
      }
    }

    return this.targets.update(id, input);
  }

  async completeTarget(id: string): Promise<SavingsTarget> {
    return this.targets.setStatus(id, 'completed');
  }

  async reactivateTarget(id: string): Promise<SavingsTarget> {
    return this.targets.setStatus(id, 'active');
  }

  async archiveTarget(id: string): Promise<SavingsTarget> {
    return this.targets.setStatus(id, 'archived');
  }

  async deleteTarget(id: string): Promise<SavingsTarget> {
    return this.targets.delete(id);
  }

  // ---- Contributions ----

  async addContribution(rawInput: unknown): Promise<SavingsContribution> {
    const input: SavingsContributionCreateInput =
      savingsContributionCreateSchema.parse(rawInput);
    return this.contributions.create(input);
  }

  async updateContribution(
    id: string,
    rawInput: unknown
  ): Promise<SavingsContribution> {
    const input: SavingsContributionUpdateInput =
      savingsContributionUpdateSchema.parse(rawInput);
    return this.contributions.update(id, input);
  }

  async deleteContribution(id: string): Promise<SavingsContribution> {
    return this.contributions.delete(id);
  }

  async listContributions(
    targetId: string,
    rawOptions?: SavingsContributionListOptionsInput
  ): Promise<SavingsContribution[]> {
    const options = savingsContributionListSchema.parse(rawOptions ?? {});
    return this.contributions.listByTarget(targetId, options);
  }

  // ---- Progress ----

  private toProgress(
    target: SavingsTarget,
    totalSavedMinor: number,
    contributionCount: number
  ): SavingsTargetProgress {
    const remainingMinor = target.targetAmountMinor - totalSavedMinor;
    const oversavedMinor = Math.max(
      totalSavedMinor - target.targetAmountMinor,
      0
    );
    return {
      target,
      totalSavedMinor,
      remainingMinor,
      oversavedMinor,
      progressPercent: Math.round(
        (totalSavedMinor / target.targetAmountMinor) * 100
      ),
      contributionCount,
      isTargetReached: totalSavedMinor >= target.targetAmountMinor,
    };
  }

  /** Progress for one target (zero saved when it has no contributions). */
  async getTargetProgress(targetId: string): Promise<SavingsTargetProgress> {
    const [target, agg] = await Promise.all([
      this.targets.getById(targetId),
      this.contributions.getProgress(targetId),
    ]);
    if (!target) {
      throw new Error(`Savings target not found: ${targetId}`);
    }
    return this.toProgress(target, agg.totalSavedMinor, agg.contributionCount);
  }

  /**
   * Active (and completed, unless filtered) targets with derived
   * progress — one grouped aggregate query for all visible targets,
   * no N+1.
   */
  async getSavingsOverview(
    rawOptions?: SavingsTargetListOptionsInput
  ): Promise<SavingsTargetProgress[]> {
    const options = savingsTargetListSchema.parse(rawOptions ?? {});
    const targets = await this.targets.list(options);
    const aggregates = await this.contributions.getProgressForTargets(
      targets.map((t) => t.id)
    );
    return targets.map((target) => {
      const agg = aggregates.get(target.id);
      return this.toProgress(
        target,
        agg?.totalSavedMinor ?? 0,
        agg?.contributionCount ?? 0
      );
    });
  }
}

/** Converts a ZodError into a single readable message for UI display. */
export const formatSavingsError = (error: unknown): string => {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => issue.message).join('; ');
  }
  return error instanceof Error ? error.message : 'Invalid savings input';
};

export type { SavingsTargetStatus };
