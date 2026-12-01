import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { History, Search, Plus } from 'lucide-react-native';
import { ScreenLayout } from '../src/components/layout/ScreenLayout';
import { Header } from '../src/components/layout/Header';
import { Card } from '../src/components/common/Card';
import { Text } from '../src/components/common/Text';
import { EmptyState } from '../src/components/common/EmptyState';
import { LoadingState } from '../src/components/common/LoadingState';
import { ErrorState } from '../src/components/common/ErrorState';
import { FormInput } from '../src/components/forms/FormInput';
import { TransactionRow } from '../src/components/finance/TransactionRow';
import { useTheme } from '../src/hooks/useTheme';
import {
  useFinanceStore,
  type HistoryFilters,
} from '../src/stores/financeStore';
import { categoryLabel } from '../src/features/finance/transactionForm';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
} from '../src/schemas/financeSchemas';
import { isValidCalendarDate } from '../src/utils/dates';
import type { Transaction } from '../src/features/finance/types';

const TYPE_CHIPS: { key: 'all' | 'income' | 'expense'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'income', label: 'Income' },
  { key: 'expense', label: 'Expenses' },
];

const DATE_PRESETS: {
  key: HistoryFilters['datePreset'];
  label: string;
}[] = [
  { key: 'all', label: 'All dates' },
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'custom', label: 'Custom' },
];

const SEARCH_DEBOUNCE_MS = 350;

export default function TransactionHistoryScreen() {
  const { colors, spacing, borderRadius } = useTheme();
  const router = useRouter();

  const {
    historyFilters,
    historyItems,
    historyNextCursor,
    historyLoading,
    historyLoadingMore,
    historyError,
    historyLoaded,
    historyCurrencies,
    isMutating,
    deleteTransaction,
    setHistoryFilters,
    reloadHistory,
    loadMoreHistory,
    loadHistoryCurrencies,
  } = useFinanceStore();

  const [searchText, setSearchText] = useState(historyFilters.search);
  const [customFrom, setCustomFrom] = useState(historyFilters.from ?? '');
  const [customTo, setCustomTo] = useState(historyFilters.to ?? '');
  const [customError, setCustomError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load the first page and the currency options whenever the screen
  // regains focus (e.g. returning from the transaction form).
  useFocusEffect(
    useCallback(() => {
      void reloadHistory();
      void loadHistoryCurrencies();
    }, [reloadHistory, loadHistoryCurrencies])
  );

  // Debounce search so we don't query SQLite per keystroke.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (searchText !== historyFilters.search) {
        void setHistoryFilters({ search: searchText });
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [searchText, historyFilters.search, setHistoryFilters]);

  const openCreate = () => router.push('/transaction-form');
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

  const applyCustomRange = () => {
    const from = customFrom.trim();
    const to = customTo.trim();
    if (!from || !to) {
      setCustomError('Enter both a start and end date (YYYY-MM-DD).');
      return;
    }
    if (!isValidCalendarDate(from) || !isValidCalendarDate(to)) {
      setCustomError('Dates must be valid calendar dates.');
      return;
    }
    if (from > to) {
      setCustomError('End date cannot be before the start date.');
      return;
    }
    setCustomError(null);
    void setHistoryFilters({ datePreset: 'custom', from, to });
  };

  const selectDatePreset = (preset: HistoryFilters['datePreset']) => {
    if (preset === 'custom') {
      // Only switch once a valid range is applied — keep prior results.
      if (customFrom.trim() && customTo.trim()) {
        applyCustomRange();
      } else {
        setCustomError('Enter a start and end date to use a custom range.');
      }
      return;
    }
    setCustomError(null);
    void setHistoryFilters({ datePreset: preset });
  };

  // Category options follow the selected type's taxonomy; 'all' shows
  // the union (deduplicated — 'other' exists in both).
  const categoryOptions =
    historyFilters.type === 'income'
      ? [...INCOME_CATEGORIES]
      : historyFilters.type === 'expense'
        ? [...EXPENSE_CATEGORIES]
        : [...new Set([...INCOME_CATEGORIES, ...EXPENSE_CATEGORIES])];

  const currencyOptions = [
    ...(historyCurrencies?.codes ?? []),
    ...(historyCurrencies?.hasUnknown ? (['unknown'] as const) : []),
  ];

  const chip = (
    key: string,
    label: string,
    active: boolean,
    onPress: () => void,
    a11yLabel?: string
  ) => (
    <TouchableOpacity
      key={key}
      activeOpacity={0.7}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel ?? label}
      accessibilityState={{ selected: active }}
      style={[
        styles.filterChip,
        {
          backgroundColor: active ? colors.primary : colors.surfaceSubtle,
          borderRadius: borderRadius.full,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.xs + 2,
        },
      ]}
    >
      <Text
        variant="bodySm"
        weight={active ? 'semiBold' : 'regular'}
        style={{
          color: active ? colors.primaryContent : colors.textSecondary,
        }}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );

  const renderList = () => {
    if (historyLoading && !historyLoaded) {
      return <LoadingState message="Loading transactions..." />;
    }
    if (historyError && historyItems.length === 0) {
      return (
        <ErrorState
          title="Could not load transactions"
          message={historyError}
          onRetry={() => void reloadHistory()}
        />
      );
    }
    if (historyItems.length === 0) {
      return (
        <Card variant="default">
          <EmptyState
            icon={<History size={32} color={colors.primary} />}
            title="No transactions found"
            description="Try adjusting your search or filters."
          />
        </Card>
      );
    }
    return (
      <View>
        {historyError && (
          <Text variant="bodySm" color="danger" style={{ marginBottom: 8 }}>
            {historyError}
          </Text>
        )}
        {historyItems.map((txn) => (
          <TransactionRow
            key={txn.id}
            transaction={txn}
            onPress={openEdit}
            onDelete={(t) => handleDelete(t)}
            disabled={isMutating}
          />
        ))}
        {historyNextCursor ? (
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => void loadMoreHistory()}
            disabled={historyLoadingMore}
            accessibilityRole="button"
            accessibilityLabel="Load more transactions"
            accessibilityState={{ disabled: historyLoadingMore }}
            style={[
              styles.loadMoreButton,
              {
                backgroundColor: colors.surfaceSubtle,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <Text variant="bodySm" weight="semiBold" color="primary">
              {historyLoadingMore ? 'Loading...' : 'Load more'}
            </Text>
          </TouchableOpacity>
        ) : (
          <Text
            variant="caption"
            color="secondary"
            style={styles.endLabel}
            accessibilityLiveRegion="polite"
          >
            End of results — {historyItems.length}{' '}
            {historyItems.length === 1 ? 'transaction' : 'transactions'}
          </Text>
        )}
      </View>
    );
  };

  return (
    <ScreenLayout
      scrollable
      refreshing={historyLoading}
      onRefresh={() => void reloadHistory()}
    >
      <Header
        title="Transaction history"
        subtitle="Search and filter all recorded transactions"
        showBack
        onBack={() => router.back()}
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

      <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md }}>
        <FormInput
          placeholder="Search description or category"
          value={searchText}
          onChangeText={setSearchText}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          leftIcon={<Search size={18} color={colors.textMuted} />}
          containerStyle={{ marginBottom: spacing.sm }}
          accessibilityLabel="Search transactions"
        />

        {/* Type filter */}
        <View style={styles.filterRow}>
          {TYPE_CHIPS.map((t) =>
            chip(
              `type-${t.key}`,
              t.label,
              (historyFilters.type ?? 'all') === t.key,
              () =>
                void setHistoryFilters({
                  type: t.key === 'all' ? undefined : t.key,
                }),
              `Type filter: ${t.label}`
            )
          )}
        </View>

        {/* Date preset filter */}
        <View style={[styles.filterRow, { marginTop: spacing.xs }]}>
          {DATE_PRESETS.map((p) =>
            chip(
              `date-${p.key}`,
              p.label,
              historyFilters.datePreset === p.key,
              () => selectDatePreset(p.key),
              `Date filter: ${p.label}`
            )
          )}
        </View>

        {historyFilters.datePreset === 'custom' && (
          <View style={styles.customRangeRow}>
            <View style={{ flex: 1 }}>
              <FormInput
                placeholder="From YYYY-MM-DD"
                value={customFrom}
                onChangeText={setCustomFrom}
                autoCapitalize="none"
                autoCorrect={false}
                containerStyle={{ marginBottom: 0 }}
                accessibilityLabel="Custom range start date"
              />
            </View>
            <View style={{ flex: 1 }}>
              <FormInput
                placeholder="To YYYY-MM-DD"
                value={customTo}
                onChangeText={setCustomTo}
                autoCapitalize="none"
                autoCorrect={false}
                containerStyle={{ marginBottom: 0 }}
                accessibilityLabel="Custom range end date"
              />
            </View>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={applyCustomRange}
              accessibilityRole="button"
              accessibilityLabel="Apply custom date range"
              style={[
                styles.applyButton,
                {
                  backgroundColor: colors.primary,
                  borderRadius: borderRadius.md,
                },
              ]}
            >
              <Text
                variant="bodySm"
                weight="semiBold"
                style={{ color: colors.primaryContent }}
              >
                Apply
              </Text>
            </TouchableOpacity>
          </View>
        )}
        {customError && (
          <Text variant="caption" color="danger" style={{ marginTop: 4 }}>
            {customError}
          </Text>
        )}

        {/* Category filter */}
        <Text
          variant="label"
          color="secondary"
          style={{ marginTop: spacing.md, marginBottom: spacing.xs }}
        >
          Category
        </Text>
        <View style={styles.filterRow}>
          {chip(
            'cat-all',
            'All',
            historyFilters.category === undefined,
            () => void setHistoryFilters({ category: undefined }),
            'Category filter: All'
          )}
          {categoryOptions.map((c) =>
            chip(
              `cat-${c}`,
              categoryLabel(c),
              historyFilters.category === c,
              () =>
                void setHistoryFilters({
                  category: historyFilters.category === c ? undefined : c,
                }),
              `Category filter: ${categoryLabel(c)}`
            )
          )}
        </View>

        {/* Currency filter — only currencies present in the data plus
            the explicit unknown-currency group. */}
        <Text
          variant="label"
          color="secondary"
          style={{ marginTop: spacing.md, marginBottom: spacing.xs }}
        >
          Currency
        </Text>
        <View style={styles.filterRow}>
          {chip(
            'cur-all',
            'All',
            historyFilters.currency === undefined,
            () => void setHistoryFilters({ currency: undefined }),
            'Currency filter: All'
          )}
          {currencyOptions.map((c) =>
            chip(
              `cur-${c}`,
              c === 'unknown' ? 'Unknown' : c,
              historyFilters.currency === c,
              () =>
                void setHistoryFilters({
                  currency: historyFilters.currency === c ? undefined : c,
                }),
              `Currency filter: ${c === 'unknown' ? 'Unknown currency' : c}`
            )
          )}
        </View>
      </View>

      <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md }}>
        {renderList()}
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
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  filterChip: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  customRangeRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    marginTop: 8,
  },
  applyButton: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    marginTop: 4,
  },
  endLabel: {
    textAlign: 'center',
    marginTop: 12,
    marginBottom: 8,
  },
});
