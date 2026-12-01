import React from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Pencil, Trash2 } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { Text } from '../common/Text';
import { Card } from '../common/Card';
import { formatMinorUnits } from '../../schemas/financeSchemas';
import { categoryLabel } from '../../features/finance/transactionForm';
import type { BudgetEnvelope } from '../../features/finance/types';

export interface BudgetEnvelopeCardProps {
  envelope: BudgetEnvelope;
  onEdit?: (envelope: BudgetEnvelope) => void;
  onDelete?: (envelope: BudgetEnvelope) => void;
  /** Disables all interactions while a mutation is in flight. */
  disabled?: boolean;
}

/**
 * One budget envelope: limit vs actual spending for a single
 * (month, expense category, currency) combination. Overspending is
 * shown honestly — remaining can be negative and utilization can
 * exceed 100%. A budget is a spending plan, never a balance.
 */
export const BudgetEnvelopeCard: React.FC<BudgetEnvelopeCardProps> = ({
  envelope,
  onEdit,
  onDelete,
  disabled = false,
}) => {
  const { colors, spacing, borderRadius } = useTheme();
  const { budget, spentMinor, remainingMinor, overspentMinor } = envelope;

  const overBudget = envelope.isOverBudget;
  // Progress bar fill caps at 100% visually; the percentage label and
  // overspent amount stay accurate beyond it.
  const fillFraction = Math.min(envelope.utilizationPercent / 100, 1);
  const barColor = overBudget ? colors.danger : colors.primary;

  const money = (minor: number) => formatMinorUnits(minor, budget.currency);

  const actionButton = (
    label: string,
    icon: React.ReactNode,
    onPress: () => void
  ) => (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.actionButton}
    >
      {icon}
    </TouchableOpacity>
  );

  return (
    <Card variant="default" style={{ marginBottom: spacing.sm }}>
      <View style={styles.headerRow}>
        <View style={styles.titleWrap}>
          <Text variant="body" weight="semiBold">
            {categoryLabel(budget.category)}
          </Text>
          <Text variant="caption" color="secondary">
            {budget.currency} · {budget.month}
          </Text>
        </View>
        <View style={styles.actions}>
          {onEdit &&
            actionButton(
              `Edit budget: ${categoryLabel(budget.category)}`,
              <Pencil size={16} color={colors.textSecondary} />,
              () => onEdit(envelope)
            )}
          {onDelete &&
            actionButton(
              `Delete budget: ${categoryLabel(budget.category)}`,
              <Trash2 size={16} color={colors.textMuted} />,
              () => onDelete(envelope)
            )}
        </View>
      </View>

      {/* Utilization bar */}
      <View
        style={[
          styles.track,
          {
            backgroundColor: colors.surfaceSubtle,
            borderRadius: borderRadius.full,
          },
        ]}
      >
        <View
          style={[
            styles.fill,
            {
              backgroundColor: barColor,
              borderRadius: borderRadius.full,
              width: `${Math.max(fillFraction * 100, spentMinor > 0 ? 2 : 0)}%`,
            },
          ]}
        />
      </View>

      <View style={styles.amountsRow}>
        <View style={styles.amountCell}>
          <Text variant="caption" color="secondary">
            Budget
          </Text>
          <Text variant="bodySm" weight="medium">
            {money(budget.amountMinor)}
          </Text>
        </View>
        <View style={styles.amountCell}>
          <Text variant="caption" color="secondary">
            Spent
          </Text>
          <Text variant="bodySm" weight="medium">
            {money(spentMinor)}
          </Text>
        </View>
        <View style={styles.amountCell}>
          <Text variant="caption" color="secondary">
            {overBudget ? 'Overspent' : 'Remaining'}
          </Text>
          <Text
            variant="bodySm"
            weight="semiBold"
            color={overBudget ? 'danger' : 'success'}
          >
            {money(overBudget ? overspentMinor : remainingMinor)}
          </Text>
        </View>
      </View>

      <Text
        variant="caption"
        weight={overBudget ? 'semiBold' : 'regular'}
        color={overBudget ? 'danger' : 'secondary'}
      >
        {envelope.utilizationPercent}% used
        {overBudget ? ' — over budget' : ''}
      </Text>
    </Card>
  );
};

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  titleWrap: {
    flex: 1,
  },
  actions: {
    flexDirection: 'row',
    gap: 4,
  },
  actionButton: {
    padding: 6,
  },
  track: {
    height: 6,
    width: '100%',
    marginBottom: 10,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
  },
  amountsRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  amountCell: {
    flex: 1,
    gap: 2,
  },
});
