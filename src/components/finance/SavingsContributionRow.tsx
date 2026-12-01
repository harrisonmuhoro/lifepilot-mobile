import React from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Pencil, Trash2 } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { Text } from '../common/Text';
import { formatMinorUnits } from '../../schemas/financeSchemas';
import type { SavingsContribution } from '../../features/finance/types';

export interface SavingsContributionRowProps {
  contribution: SavingsContribution;
  currency: string;
  onEdit?: (contribution: SavingsContribution) => void;
  onDelete?: (contribution: SavingsContribution) => void;
  disabled?: boolean;
}

/** One recorded contribution toward a savings target. */
export const SavingsContributionRow: React.FC<SavingsContributionRowProps> = ({
  contribution,
  currency,
  onEdit,
  onDelete,
  disabled = false,
}) => {
  const { colors, spacing } = useTheme();

  return (
    <View
      style={[
        styles.row,
        {
          backgroundColor: colors.surfaceSubtle,
          borderRadius: 8,
          padding: spacing.sm,
        },
      ]}
    >
      <View style={styles.info}>
        <Text variant="bodySm" weight="medium">
          {formatMinorUnits(contribution.amountMinor, currency)}
        </Text>
        <Text variant="caption" color="secondary">
          {contribution.contributionDate}
          {contribution.description ? ` · ${contribution.description}` : ''}
        </Text>
      </View>
      <View style={styles.actions}>
        {onEdit && (
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => onEdit(contribution)}
            disabled={disabled}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Edit contribution ${contribution.contributionDate}`}
            style={styles.actionButton}
          >
            <Pencil size={15} color={colors.textSecondary} />
          </TouchableOpacity>
        )}
        {onDelete && (
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => onDelete(contribution)}
            disabled={disabled}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Delete contribution ${contribution.contributionDate}`}
            style={styles.actionButton}
          >
            <Trash2 size={15} color={colors.textMuted} />
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  info: {
    flex: 1,
    gap: 2,
  },
  actions: {
    flexDirection: 'row',
    gap: 4,
  },
  actionButton: {
    padding: 6,
  },
});
