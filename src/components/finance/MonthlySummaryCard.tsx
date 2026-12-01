import React from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { Text } from '../common/Text';
import { Card } from '../common/Card';
import { LoadingState } from '../common/LoadingState';
import { formatMinorUnits } from '../../schemas/financeSchemas';
import { formatMonthLabel } from '../../utils/dates';
import type { MonthlyFinancialSummary } from '../../features/finance/types';

export interface MonthlySummaryCardProps {
  /** Selected month in YYYY-MM form. */
  month: string;
  summary: MonthlyFinancialSummary | null;
  loading: boolean;
  error: string | null;
  onPreviousMonth: () => void;
  onNextMonth: () => void;
}

const currencyLabel = (currency: string | null): string => currency ?? '???';

/**
 * Monthly income / expenses / net cash flow, grouped by currency.
 * Net cash flow is recorded monthly flow — explicitly NOT an account
 * balance (no opening-balance model exists yet).
 */
export const MonthlySummaryCard: React.FC<MonthlySummaryCardProps> = ({
  month,
  summary,
  loading,
  error,
  onPreviousMonth,
  onNextMonth,
}) => {
  const { colors, spacing, borderRadius } = useTheme();

  const navButton = (
    label: string,
    icon: React.ReactNode,
    onPress: () => void
  ) => (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      disabled={loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[
        styles.navButton,
        {
          backgroundColor: colors.surfaceSubtle,
          borderRadius: borderRadius.full,
        },
      ]}
    >
      {icon}
    </TouchableOpacity>
  );

  return (
    <Card variant="default" style={{ marginBottom: spacing.md }}>
      <View style={styles.headerRow}>
        {navButton(
          'Previous month',
          <ChevronLeft size={18} color={colors.textSecondary} />,
          onPreviousMonth
        )}
        <Text variant="body" weight="semiBold" style={styles.monthLabel}>
          {formatMonthLabel(month)}
        </Text>
        {navButton(
          'Next month',
          <ChevronRight size={18} color={colors.textSecondary} />,
          onNextMonth
        )}
      </View>

      {loading ? (
        <LoadingState message="Loading summary..." />
      ) : error ? (
        <Text variant="bodySm" color="danger">
          {error}
        </Text>
      ) : !summary || summary.currencies.length === 0 ? (
        <Text variant="bodySm" color="secondary">
          No transactions recorded for this month.
        </Text>
      ) : (
        <View>
          {summary.currencies.map((group) => {
            const label = currencyLabel(group.currency);
            const netColor =
              group.netCashFlowMinor > 0
                ? 'success'
                : group.netCashFlowMinor < 0
                  ? 'danger'
                  : 'secondary';
            return (
              <View
                key={label}
                style={[
                  styles.currencyBlock,
                  { borderTopColor: colors.border },
                ]}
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
                </View>
                <Text variant="bodySm" color="secondary">
                  Income: {formatMinorUnits(group.incomeMinor, label)}
                </Text>
                <Text variant="bodySm" color="secondary">
                  Expenses: {formatMinorUnits(group.expenseMinor, label)}
                </Text>
                <Text variant="bodySm" weight="semiBold" color={netColor}>
                  Net cash flow:{' '}
                  {formatMinorUnits(group.netCashFlowMinor, label)}
                </Text>
              </View>
            );
          })}
        </View>
      )}
    </Card>
  );
};

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  monthLabel: {
    flex: 1,
    textAlign: 'center',
  },
  navButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  currencyBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    marginBottom: 8,
    gap: 2,
  },
  currencyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
