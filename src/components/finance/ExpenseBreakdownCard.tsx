import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';
import { Text } from '../common/Text';
import { Card } from '../common/Card';
import { LoadingState } from '../common/LoadingState';
import { formatMinorUnits } from '../../schemas/financeSchemas';
import { categoryLabel } from '../../features/finance/transactionForm';
import { formatMonthLabel } from '../../utils/dates';
import type { CurrencyExpenseBreakdown } from '../../features/finance/types';

export interface ExpenseBreakdownCardProps {
  /** Selected month in YYYY-MM form. */
  month: string;
  breakdown: CurrencyExpenseBreakdown[] | null;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
}

const currencyLabel = (currency: string | null): string => currency ?? '???';

/**
 * Monthly expense totals grouped by category and currency. Percentages
 * are presentation-only values derived from persisted SQLite totals —
 * currencies are never combined or converted.
 */
export const ExpenseBreakdownCard: React.FC<ExpenseBreakdownCardProps> = ({
  month,
  breakdown,
  loading,
  error,
  onRetry,
}) => {
  const { colors, spacing, borderRadius } = useTheme();

  return (
    <Card variant="default" style={{ marginBottom: spacing.md }}>
      <Text variant="label" color="secondary" style={{ marginBottom: 8 }}>
        Spending by category — {formatMonthLabel(month)}
      </Text>

      {loading ? (
        <LoadingState message="Loading breakdown..." />
      ) : error ? (
        <View>
          <Text variant="bodySm" color="danger">
            {error}
          </Text>
          {onRetry && (
            <Text
              variant="bodySm"
              weight="semiBold"
              color="primary"
              onPress={onRetry}
              accessibilityRole="button"
              accessibilityLabel="Retry loading breakdown"
              style={{ marginTop: 8 }}
            >
              Retry
            </Text>
          )}
        </View>
      ) : !breakdown || breakdown.length === 0 ? (
        <Text variant="bodySm" color="secondary">
          No expenses recorded for this month.
        </Text>
      ) : (
        breakdown.map((group) => {
          const label = currencyLabel(group.currency);
          return (
            <View
              key={label}
              style={[styles.currencyBlock, { borderTopColor: colors.border }]}
            >
              <View style={styles.currencyHeaderRow}>
                <Text variant="bodySm" weight="bold">
                  {label}
                </Text>
                {group.currency === null && (
                  <Text variant="caption" color="warning" weight="semiBold">
                    unknown currency
                  </Text>
                )}
                <Text variant="bodySm" color="secondary" style={{ flex: 1 }}>
                  {formatMinorUnits(group.totalMinor, label)}
                </Text>
              </View>
              {group.categories.map((cat) => (
                <View key={cat.category} style={styles.categoryRow}>
                  <View style={styles.categoryLabelRow}>
                    <Text
                      variant="bodySm"
                      color="secondary"
                      style={{ flex: 1 }}
                    >
                      {categoryLabel(cat.category)}
                    </Text>
                    <Text variant="bodySm" color="secondary">
                      {formatMinorUnits(cat.totalMinor, label)} ·{' '}
                      {cat.sharePercent}%
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.barTrack,
                      {
                        backgroundColor: colors.surfaceSubtle,
                        borderRadius: borderRadius.full,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.barFill,
                        {
                          backgroundColor: colors.primary,
                          borderRadius: borderRadius.full,
                          // Share is a presentation percentage of this
                          // currency's own expenses — clamped to the bar.
                          width: `${Math.min(Math.max(cat.sharePercent, 0), 100)}%`,
                        },
                      ]}
                    />
                  </View>
                </View>
              ))}
            </View>
          );
        })
      )}
    </Card>
  );
};

const styles = StyleSheet.create({
  currencyBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    marginBottom: 8,
    gap: 6,
  },
  currencyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  categoryRow: {
    gap: 4,
  },
  categoryLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  barTrack: {
    height: 6,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
  },
});
