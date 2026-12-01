import React from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { ArrowDownLeft, ArrowUpRight, Trash2 } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { Text } from '../common/Text';
import { Badge } from '../common/Badge';
import { formatMinorUnits } from '../../schemas/financeSchemas';
import { categoryLabel } from '../../features/finance/transactionForm';
import type { Transaction } from '../../features/finance/types';

export interface TransactionRowProps {
  transaction: Transaction;
  onPress?: (transaction: Transaction) => void;
  onDelete?: (transaction: Transaction) => void;
  /** Disables all interactions while a mutation is in flight. */
  disabled?: boolean;
}

export const TransactionRow: React.FC<TransactionRowProps> = ({
  transaction,
  onPress,
  onDelete,
  disabled = false,
}) => {
  const { colors, spacing, borderRadius } = useTheme();
  const isIncome = transaction.type === 'income';
  const amountColor = isIncome ? colors.success : colors.danger;
  const TypeIcon = isIncome ? ArrowDownLeft : ArrowUpRight;

  // NULL currency means explicitly UNKNOWN — never relabeled as KES.
  const currencyLabel = transaction.currency ?? '???';
  const amountText = `${isIncome ? '+' : '-'}${formatMinorUnits(
    transaction.amountMinor,
    currencyLabel
  )}`;

  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={() => onPress?.(transaction)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${transaction.type} transaction: ${categoryLabel(
        transaction.category
      )}, ${amountText}`}
      accessibilityState={{ disabled }}
      style={[
        styles.row,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderRadius: borderRadius.md,
          padding: spacing.md,
        },
      ]}
    >
      <View
        style={[
          styles.typeBadge,
          {
            backgroundColor: isIncome
              ? colors.successSubtle
              : colors.dangerSubtle,
          },
        ]}
      >
        <TypeIcon size={18} color={amountColor} />
      </View>

      <View style={styles.content}>
        <View style={styles.titleRow}>
          <Text variant="body" weight="medium" style={styles.title}>
            {categoryLabel(transaction.category)}
          </Text>
          <Badge
            label={transaction.type}
            variant={isIncome ? 'success' : 'danger'}
            size="sm"
          />
        </View>

        <View style={styles.metaRow}>
          <Text variant="caption" color="secondary">
            {transaction.date}
          </Text>
          {transaction.currency === null && (
            <Text variant="caption" color="warning" weight="semiBold">
              currency unknown
            </Text>
          )}
        </View>

        {transaction.description ? (
          <Text
            variant="bodySm"
            color="secondary"
            numberOfLines={2}
            style={{ marginTop: 4 }}
          >
            {transaction.description}
          </Text>
        ) : null}
      </View>

      <View style={styles.amountColumn}>
        <Text
          variant="body"
          weight="bold"
          color={isIncome ? 'success' : 'danger'}
        >
          {amountText}
        </Text>
        {onDelete && (
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => onDelete(transaction)}
            disabled={disabled}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Delete transaction: ${categoryLabel(
              transaction.category
            )}`}
            style={styles.deleteButton}
          >
            <Trash2 size={16} color={colors.textMuted} />
          </TouchableOpacity>
        )}
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    marginBottom: 8,
  },
  typeBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  content: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    flexShrink: 1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  amountColumn: {
    alignItems: 'flex-end',
    marginLeft: 8,
  },
  deleteButton: {
    padding: 6,
    marginTop: 4,
  },
});
