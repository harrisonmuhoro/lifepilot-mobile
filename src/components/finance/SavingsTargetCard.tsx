import React from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Pencil, Trash2, Target } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { Text } from '../common/Text';
import { Card } from '../common/Card';
import { formatMinorUnits } from '../../schemas/financeSchemas';
import { SavingsProgressBar } from './SavingsProgressBar';
import type { SavingsTargetProgress } from '../../features/finance/types';

export interface SavingsTargetCardProps {
  progress: SavingsTargetProgress;
  onPress?: (progress: SavingsTargetProgress) => void;
  onEdit?: (progress: SavingsTargetProgress) => void;
  onDelete?: (progress: SavingsTargetProgress) => void;
  /** Disables all interactions while a mutation is in flight. */
  disabled?: boolean;
}

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  completed: 'Completed',
  archived: 'Archived',
};

/**
 * One savings target: goal amount vs explicitly recorded contributions.
 * Oversaving is shown honestly — remaining can be negative and the
 * percentage can exceed 100%. Saved amounts are contributions toward
 * a goal, never an account balance.
 */
export const SavingsTargetCard: React.FC<SavingsTargetCardProps> = ({
  progress,
  onPress,
  onEdit,
  onDelete,
  disabled = false,
}) => {
  const { colors, spacing } = useTheme();
  const { target } = progress;

  const money = (minor: number) => formatMinorUnits(minor, target.currency);
  const overSaved = progress.remainingMinor < 0;

  const actionButton = (
    label: string,
    icon: React.ReactNode,
    onPressFn: () => void
  ) => (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPressFn}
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
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => onPress?.(progress)}
        disabled={disabled || !onPress}
        accessibilityRole="button"
        accessibilityLabel={`Savings target: ${target.name}`}
      >
        <View style={styles.headerRow}>
          <View style={styles.titleWrap}>
            <View style={styles.nameRow}>
              <Target size={16} color={colors.primary} />
              <Text variant="body" weight="semiBold">
                {target.name}
              </Text>
            </View>
            <Text variant="caption" color="secondary">
              {target.currency}
              {target.targetDate ? ` · due ${target.targetDate}` : ''} ·{' '}
              {STATUS_LABELS[target.status] ?? target.status}
            </Text>
          </View>
          <View style={styles.actions}>
            {onEdit &&
              actionButton(
                `Edit savings target: ${target.name}`,
                <Pencil size={16} color={colors.textSecondary} />,
                () => onEdit(progress)
              )}
            {onDelete &&
              actionButton(
                `Delete savings target: ${target.name}`,
                <Trash2 size={16} color={colors.textMuted} />,
                () => onDelete(progress)
              )}
          </View>
        </View>

        <SavingsProgressBar
          percent={progress.progressPercent}
          reached={progress.isTargetReached}
        />

        <View style={styles.amountsRow}>
          <View style={styles.amountCell}>
            <Text variant="caption" color="secondary">
              Target
            </Text>
            <Text variant="bodySm" weight="medium">
              {money(target.targetAmountMinor)}
            </Text>
          </View>
          <View style={styles.amountCell}>
            <Text variant="caption" color="secondary">
              Saved
            </Text>
            <Text variant="bodySm" weight="medium">
              {money(progress.totalSavedMinor)}
            </Text>
          </View>
          <View style={styles.amountCell}>
            <Text variant="caption" color="secondary">
              {overSaved ? 'Oversaved' : 'Remaining'}
            </Text>
            <Text
              variant="bodySm"
              weight="semiBold"
              color={overSaved ? 'warning' : 'success'}
            >
              {money(
                overSaved ? progress.oversavedMinor : progress.remainingMinor
              )}
            </Text>
          </View>
        </View>

        <Text
          variant="caption"
          weight={progress.isTargetReached ? 'semiBold' : 'regular'}
          color={progress.isTargetReached ? 'success' : 'secondary'}
        >
          {progress.progressPercent}% complete
          {progress.isTargetReached ? ' — target reached' : ''}
        </Text>
      </TouchableOpacity>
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
    gap: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actions: {
    flexDirection: 'row',
    gap: 4,
  },
  actionButton: {
    padding: 6,
  },
  amountsRow: {
    flexDirection: 'row',
    marginTop: 8,
    marginBottom: 6,
  },
  amountCell: {
    flex: 1,
    gap: 2,
  },
});
