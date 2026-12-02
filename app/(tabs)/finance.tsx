import { useCallback } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Wallet, Plus } from 'lucide-react-native';
import { ScreenLayout } from '../../src/components/layout/ScreenLayout';
import { Header } from '../../src/components/layout/Header';
import { Card } from '../../src/components/common/Card';
import { Text } from '../../src/components/common/Text';
import { EmptyState } from '../../src/components/common/EmptyState';
import { LoadingState } from '../../src/components/common/LoadingState';
import { ErrorState } from '../../src/components/common/ErrorState';
import { TransactionRow } from '../../src/components/finance/TransactionRow';
import { MonthlySummaryCard } from '../../src/components/finance/MonthlySummaryCard';
import { ExpenseBreakdownCard } from '../../src/components/finance/ExpenseBreakdownCard';
import { BudgetEnvelopeCard } from '../../src/components/finance/BudgetEnvelopeCard';
import { SavingsTargetCard } from '../../src/components/finance/SavingsTargetCard';
import { useTheme } from '../../src/hooks/useTheme';
import { useFinanceStore } from '../../src/stores/financeStore';
import type { SavingsFilter } from '../../src/stores/financeStore';
import { shiftMonth } from '../../src/utils/dates';
import type {
  BudgetEnvelope,
  SavingsTargetProgress,
  Transaction,
} from '../../src/features/finance/types';

const EMPTY_COPY = {
  title: 'No transactions yet',
  description:
    'Record your first income or expense to start tracking your money.',
};

export default function FinanceScreen() {
  const { colors, spacing, borderRadius } = useTheme();
  const router = useRouter();

  const {
    isLoading,
    isMutating,
    summaryMonth,
    summary,
    summaryLoading,
    summaryError,
    loadTransactions,
    deleteTransaction,
    loadSummary,
    setSummaryMonth,
    expenseBreakdown,
    breakdownLoading,
    breakdownError,
    loadBreakdown,
    recentTransactions,
    recentLoading,
    recentError,
    loadRecent,
    refreshWarning,
    budgets,
    budgetsLoading,
    budgetsError,
    isBudgetMutating,
    budgetRefreshWarning,
    loadBudgets,
    deleteBudget,
    savingsTargets,
    savingsLoading,
    savingsError,
    isSavingsMutating,
    savingsRefreshWarning,
    savingsFilter,
    loadSavings,
    setSavingsFilter,
    exchangeRates,
    loadExchangeRates,
  } = useFinanceStore();

  // Reload whenever the tab regains focus (e.g. returning from a form).
  useFocusEffect(
    useCallback(() => {
      void loadTransactions();
      void loadSummary();
      void loadBudgets();
      void loadSavings();
      void loadRecent();
      void loadExchangeRates();
    }, [
      loadTransactions,
      loadSummary,
      loadBudgets,
      loadSavings,
      loadRecent,
      loadExchangeRates,
    ])
  );

  const openCreate = () => router.push('/transaction-form');
  const openHistory = () => router.push('/transaction-history');
  const openEdit = (txn: Transaction) =>
    router.push({ pathname: '/transaction-form', params: { id: txn.id } });

  const runMutation = (promise: Promise<unknown>) => {
    promise.catch((err) => {
      Alert.alert(
        'Transaction action failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    });
  };

  const handleDelete = (txn: Transaction) => {
    Alert.alert(
      'Delete transaction?',
      `This ${txn.type} will be removed from your history.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => runMutation(deleteTransaction(txn.id)),
        },
      ]
    );
  };

  const openBudgetCreate = () =>
    router.push({ pathname: '/budget-form', params: { month: summaryMonth } });
  const openBudgetEdit = (envelope: BudgetEnvelope) =>
    router.push({
      pathname: '/budget-form',
      params: { id: envelope.budget.id },
    });

  const handleBudgetDelete = (envelope: BudgetEnvelope) => {
    Alert.alert(
      'Delete budget?',
      `The ${envelope.budget.category} budget for ${envelope.budget.month} will be removed.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => runMutation(deleteBudget(envelope.budget.id)),
        },
      ]
    );
  };

  const openSavingsCreate = () =>
    router.push({ pathname: '/savings-target-form' });
  const openSavingsDetails = (progress: SavingsTargetProgress) =>
    router.push({
      pathname: '/savings-target-details',
      params: { id: progress.target.id },
    });

  const SAVINGS_FILTERS: { key: SavingsFilter; label: string }[] = [
    { key: 'active', label: 'Active' },
    { key: 'completed', label: 'Done' },
    { key: 'archived', label: 'Archived' },
    { key: 'all', label: 'All' },
  ];

  const renderRecent = () => {
    if (recentLoading) {
      return <LoadingState message="Loading recent transactions..." />;
    }
    if (recentError) {
      return (
        <ErrorState
          title="Could not load recent transactions"
          message={recentError}
          onRetry={() => void loadRecent()}
        />
      );
    }
    if (recentTransactions.length === 0) {
      return (
        <Card variant="default">
          <EmptyState
            icon={<Wallet size={32} color={colors.primary} />}
            title={EMPTY_COPY.title}
            description={EMPTY_COPY.description}
            actionTitle="Record Transaction"
            onAction={openCreate}
          />
        </Card>
      );
    }
    return (
      <View>
        {recentTransactions.map((txn) => (
          <TransactionRow
            key={txn.id}
            transaction={txn}
            onPress={openEdit}
            onDelete={(t) => handleDelete(t)}
            disabled={isMutating}
          />
        ))}
      </View>
    );
  };

  return (
    <ScreenLayout
      scrollable
      refreshing={isLoading}
      onRefresh={() => void loadTransactions()}
    >
      <Header
        title="Finance"
        subtitle="Income & expenses"
        rightAction={
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={openCreate}
            accessibilityRole="button"
            accessibilityLabel="Add transaction"
            style={[
              styles.actionButton,
              {
                backgroundColor: colors.primary,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <Plus size={20} color={colors.primaryContent} />
          </TouchableOpacity>
        }
      />

      {/* Monthly summary — per-currency income/expenses/net cash flow */}
      <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.sm }}>
        <MonthlySummaryCard
          month={summaryMonth}
          summary={summary}
          loading={summaryLoading}
          error={summaryError}
          onPreviousMonth={() =>
            void setSummaryMonth(shiftMonth(summaryMonth, -1))
          }
          onNextMonth={() => void setSummaryMonth(shiftMonth(summaryMonth, 1))}
          exchangeRates={exchangeRates?.rates ?? null}
        />
      </View>

      {/* Expense-category breakdown for the selected month */}
      <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.sm }}>
        <ExpenseBreakdownCard
          month={summaryMonth}
          breakdown={expenseBreakdown}
          loading={breakdownLoading}
          error={breakdownError}
          onRetry={() => void loadBreakdown()}
        />
      </View>

      {/* Budget envelopes for the selected month */}
      <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.sm }}>
        <View style={styles.budgetHeaderRow}>
          <Text variant="label" color="secondary">
            Budgets
          </Text>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={openBudgetCreate}
            accessibilityRole="button"
            accessibilityLabel="Add budget"
            disabled={isBudgetMutating}
            style={[
              styles.addBudgetButton,
              {
                backgroundColor: colors.primary,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <Plus size={16} color={colors.primaryContent} />
            <Text
              variant="bodySm"
              weight="semiBold"
              style={{ color: colors.primaryContent }}
            >
              Add
            </Text>
          </TouchableOpacity>
        </View>

        {budgetRefreshWarning && (
          <Text variant="caption" color="warning" style={{ marginBottom: 8 }}>
            {budgetRefreshWarning}
          </Text>
        )}

        {budgetsLoading ? (
          <Text variant="bodySm" color="secondary">
            Loading budgets...
          </Text>
        ) : budgetsError ? (
          <View>
            <Text variant="bodySm" color="danger">
              {budgetsError}
            </Text>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => void loadBudgets()}
              accessibilityRole="button"
              accessibilityLabel="Retry loading budgets"
              style={{ marginTop: 8 }}
            >
              <Text variant="bodySm" weight="semiBold" color="primary">
                Retry
              </Text>
            </TouchableOpacity>
          </View>
        ) : budgets.length === 0 ? (
          <Text variant="bodySm" color="secondary">
            No budgets for this month — set spending limits per category.
          </Text>
        ) : (
          budgets.map((envelope) => (
            <BudgetEnvelopeCard
              key={envelope.budget.id}
              envelope={envelope}
              onEdit={openBudgetEdit}
              onDelete={handleBudgetDelete}
              disabled={isBudgetMutating}
            />
          ))
        )}
      </View>

      {/* Savings targets — progress comes only from recorded contributions */}
      <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.sm }}>
        <View style={styles.budgetHeaderRow}>
          <Text variant="label" color="secondary">
            Savings
          </Text>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={openSavingsCreate}
            accessibilityRole="button"
            accessibilityLabel="Add savings target"
            disabled={isSavingsMutating}
            style={[
              styles.addBudgetButton,
              {
                backgroundColor: colors.primary,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <Plus size={16} color={colors.primaryContent} />
            <Text
              variant="bodySm"
              weight="semiBold"
              style={{ color: colors.primaryContent }}
            >
              Add
            </Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.filterRow, { marginBottom: spacing.sm }]}>
          {SAVINGS_FILTERS.map((f) => {
            const isActive = savingsFilter === f.key;
            return (
              <TouchableOpacity
                key={f.key}
                activeOpacity={0.7}
                onPress={() => void setSavingsFilter(f.key)}
                accessibilityRole="button"
                accessibilityLabel={`Savings filter: ${f.label}`}
                accessibilityState={{ selected: isActive }}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: isActive
                      ? colors.primary
                      : colors.surfaceSubtle,
                    borderRadius: borderRadius.full,
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs + 2,
                  },
                ]}
              >
                <Text
                  variant="bodySm"
                  weight={isActive ? 'semiBold' : 'regular'}
                  style={{
                    color: isActive
                      ? colors.primaryContent
                      : colors.textSecondary,
                  }}
                >
                  {f.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {savingsRefreshWarning && (
          <Text variant="caption" color="warning" style={{ marginBottom: 8 }}>
            {savingsRefreshWarning}
          </Text>
        )}

        {savingsLoading ? (
          <Text variant="bodySm" color="secondary">
            Loading savings...
          </Text>
        ) : savingsError ? (
          <View>
            <Text variant="bodySm" color="danger">
              {savingsError}
            </Text>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => void loadSavings()}
              accessibilityRole="button"
              accessibilityLabel="Retry loading savings"
              style={{ marginTop: 8 }}
            >
              <Text variant="bodySm" weight="semiBold" color="primary">
                Retry
              </Text>
            </TouchableOpacity>
          </View>
        ) : savingsTargets.length === 0 ? (
          <Text variant="bodySm" color="secondary">
            No savings targets — set a goal and record contributions toward it.
          </Text>
        ) : (
          savingsTargets.map((progress) => (
            <SavingsTargetCard
              key={progress.target.id}
              progress={progress}
              onPress={openSavingsDetails}
            />
          ))
        )}
      </View>

      {/* Recent transactions — bounded preview; full history lives on
          its own screen with search, filters and pagination. */}
      <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.sm }}>
        <View style={styles.budgetHeaderRow}>
          <Text variant="label" color="secondary">
            Recent transactions
          </Text>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={openHistory}
            accessibilityRole="button"
            accessibilityLabel="View all transactions"
            style={styles.viewAllButton}
          >
            <Text variant="bodySm" weight="semiBold" color="primary">
              View all
            </Text>
          </TouchableOpacity>
        </View>
        {refreshWarning && (
          <Text variant="caption" color="warning" style={{ marginBottom: 8 }}>
            {refreshWarning}
          </Text>
        )}
        {renderRecent()}
      </View>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  actionButton: {
    padding: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  budgetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  addBudgetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  viewAllButton: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  filterChip: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
