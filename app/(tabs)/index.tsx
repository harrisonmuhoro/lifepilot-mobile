import { useCallback, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  Compass,
  CheckCircle2,
  TrendingUp,
  ArrowUpRight,
  Database,
} from 'lucide-react-native';
import { ScreenLayout } from '../../src/components/layout/ScreenLayout';
import { Text } from '../../src/components/common/Text';
import { Card } from '../../src/components/common/Card';
import { Badge } from '../../src/components/common/Badge';
import { EmptyState } from '../../src/components/common/EmptyState';
import { ErrorState } from '../../src/components/common/ErrorState';
import { LoadingState } from '../../src/components/common/LoadingState';
import { Section } from '../../src/components/layout/Section';
import { TaskRow } from '../../src/components/planner/TaskRow';
import { useTheme } from '../../src/hooks/useTheme';
import { useDatabase } from '../../src/hooks/useDatabase';
import { useNairobiToday } from '../../src/hooks/useNairobiToday';
import { useAuthStore } from '../../src/stores/authStore';
import { usePlannerStore } from '../../src/stores/plannerStore';
import { getDatabase } from '../../src/database/sqlite';
import { TransactionRepository } from '../../src/features/finance/transactionRepository';
import { TransactionService } from '../../src/features/finance/transactionService';
import type { MonthlyFinancialSummary } from '../../src/features/finance/types';
import {
  currentMonthInNairobi,
  formatMonthLabel,
  nairobiDateOf,
} from '../../src/utils/dates';
import { formatMinorUnits } from '../../src/schemas/financeSchemas';
import { logger } from '../../src/utils/logger';

const TAG = 'Dashboard';
const currencyLabel = (currency: string | null): string => currency ?? '???';

export default function DashboardScreen() {
  const router = useRouter();
  const { colors, spacing } = useTheme();
  const { isInitialized, currentVersion } = useDatabase();
  const user = useAuthStore((state) => state.user);
  const today = useNairobiToday();
  const { width: screenWidth } = useWindowDimensions();
  // Metric cards scale with screen width: ~2.3 cards peek on phones,
  // capped so tablets don't get oversized tiles.
  const metricCardWidth = Math.round(
    Math.min(220, Math.max(150, screenWidth * 0.42))
  );
  const [refreshing, setRefreshing] = useState(false);

  const {
    dashboardTasks,
    dashboardLoading,
    dashboardError,
    loadDashboard,
    completeTask,
    reopenTask,
  } = usePlannerStore();

  const [monthSummary, setMonthSummary] =
    useState<MonthlyFinancialSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const loadFinanceSummary = useCallback(async () => {
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const db = await getDatabase();
      const service = new TransactionService(new TransactionRepository(db));
      const summary = await service.getMonthlySummary(currentMonthInNairobi());
      setMonthSummary(summary);
    } catch (err) {
      logger.error(TAG, 'Failed to load monthly summary', err);
      setSummaryError(
        err instanceof Error ? err.message : 'Failed to load summary'
      );
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  // Reload real data whenever the tab regains focus (e.g. returning from
  // a form). Task mutations also refresh this slice via the store.
  useFocusEffect(
    useCallback(() => {
      void loadDashboard();
      void loadFinanceSummary();
    }, [loadDashboard, loadFinanceSummary])
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    await Promise.allSettled([loadDashboard(), loadFinanceSummary()]);
    setRefreshing(false);
  };

  // --- Derived task stats (all dates are Nairobi calendar dates) ---
  const isOpen = (status: string) =>
    status !== 'completed' && status !== 'archived';
  const dueTodayAll = dashboardTasks.filter((t) => t.dueDate === today);
  const doneToday = dueTodayAll.filter((t) => t.status === 'completed');
  const openDue = dashboardTasks.filter(
    (t) => isOpen(t.status) && t.dueDate !== null && t.dueDate <= today
  );
  const overdue = openDue.filter((t) => t.dueDate! < today);
  const dueOrBefore = dashboardTasks.filter(
    (t) => t.dueDate !== null && t.dueDate <= today
  );
  const clearedDueOrBefore = dueOrBefore.filter(
    (t) => t.status === 'completed'
  );
  const completedTodayCount = dashboardTasks.filter(
    (t) =>
      t.status === 'completed' &&
      t.completedAt !== null &&
      nairobiDateOf(t.completedAt) === today
  ).length;

  const productivityPct =
    dueOrBefore.length === 0
      ? null
      : Math.round((clearedDueOrBefore.length / dueOrBefore.length) * 100);

  // Pending tasks due today or earlier, most urgent first (repo order:
  // due_date ASC, created_at ASC — overdue already sorts first).
  const agenda = openDue.slice(0, 5);

  const focusLabel =
    dueTodayAll.length === 0
      ? 'No tasks due today'
      : `${doneToday.length} / ${dueTodayAll.length} cleared`;
  const focusHint =
    overdue.length > 0
      ? `${overdue.length} overdue`
      : dueTodayAll.length > 0 && doneToday.length === dueTodayAll.length
        ? 'All tasks cleared for today'
        : 'tasks due today';

  const formattedDate = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  const monthLabel = formatMonthLabel(currentMonthInNairobi());

  return (
    <ScreenLayout
      scrollable
      refreshing={refreshing}
      onRefresh={handleRefresh}
      contentContainerStyle={{ paddingBottom: spacing.xxl }}
    >
      {/* Top Header */}
      <View
        style={[
          styles.headerRow,
          {
            paddingHorizontal: spacing.lg,
            paddingTop: spacing.md,
            paddingBottom: spacing.lg,
          },
        ]}
      >
        <View style={{ flex: 1, marginRight: spacing.sm }}>
          <Text variant="caption" color="secondary">
            {formattedDate}
          </Text>
          <Text variant="h1" weight="bold" numberOfLines={1}>
            {user ? `Hello, ${user.name}` : 'Welcome, Pilot'}
          </Text>
        </View>

        <Badge
          label={isInitialized ? `SQLite v${currentVersion}` : 'Offline'}
          variant="success"
          icon={<Database size={12} color={colors.success} />}
        />
      </View>

      {dashboardError ? (
        <ErrorState
          title="Couldn't load your tasks"
          message={dashboardError}
          onRetry={() => void loadDashboard()}
        />
      ) : dashboardLoading && dashboardTasks.length === 0 ? (
        <LoadingState message="Loading your day..." />
      ) : (
        <>
          {/* Snapshot Cards */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{
              paddingHorizontal: spacing.lg,
              paddingBottom: spacing.md,
              gap: spacing.md,
            }}
          >
            {/* Planner Snapshot */}
            <Card
              variant="elevated"
              style={[styles.metricCard, { width: metricCardWidth }]}
            >
              <View style={styles.metricHeader}>
                <Text variant="bodySm" color="secondary">
                  {"Today's Focus"}
                </Text>
                <View
                  style={[
                    styles.iconBadge,
                    { backgroundColor: colors.surfaceSubtle },
                  ]}
                >
                  <CheckCircle2 size={16} color={colors.primary} />
                </View>
              </View>
              <Text
                variant="h2"
                weight="bold"
                style={{ marginVertical: spacing.xs }}
              >
                {focusLabel}
              </Text>
              <Text variant="caption" color="muted">
                {focusHint}
              </Text>
            </Card>

            {/* Finance Snapshot — per-currency net cash flow, never combined */}
            <Card
              variant="elevated"
              style={[styles.metricCard, { width: metricCardWidth }]}
            >
              <View style={styles.metricHeader}>
                <Text variant="bodySm" color="secondary">
                  Net cash flow
                </Text>
                <View
                  style={[
                    styles.iconBadge,
                    { backgroundColor: colors.successSubtle },
                  ]}
                >
                  <ArrowUpRight size={16} color={colors.success} />
                </View>
              </View>
              {summaryLoading && !monthSummary ? (
                <Text
                  variant="caption"
                  color="muted"
                  style={{ marginVertical: spacing.xs }}
                >
                  Loading…
                </Text>
              ) : summaryError ? (
                <Text
                  variant="caption"
                  color="danger"
                  style={{ marginVertical: spacing.xs }}
                >
                  {summaryError}
                </Text>
              ) : !monthSummary || monthSummary.currencies.length === 0 ? (
                <Text
                  variant="caption"
                  color="muted"
                  style={{ marginVertical: spacing.xs }}
                >
                  No transactions this month
                </Text>
              ) : (
                <View style={{ marginVertical: spacing.xs, gap: 2 }}>
                  {monthSummary.currencies.map((group) => {
                    const netColor =
                      group.netCashFlowMinor > 0
                        ? colors.success
                        : group.netCashFlowMinor < 0
                          ? colors.danger
                          : colors.textSecondary;
                    return (
                      <Text
                        key={group.currency ?? 'unknown'}
                        variant="bodySm"
                        weight="semiBold"
                        style={{ color: netColor }}
                        numberOfLines={1}
                      >
                        {formatMinorUnits(
                          group.netCashFlowMinor,
                          currencyLabel(group.currency)
                        )}
                      </Text>
                    );
                  })}
                </View>
              )}
              <Text variant="caption" color="muted">
                {monthLabel} · per currency
              </Text>
            </Card>

            {/* Productivity Snapshot */}
            <Card
              variant="elevated"
              style={[styles.metricCard, { width: metricCardWidth }]}
            >
              <View style={styles.metricHeader}>
                <Text variant="bodySm" color="secondary">
                  Productivity
                </Text>
                <View
                  style={[
                    styles.iconBadge,
                    { backgroundColor: colors.surfaceSubtle },
                  ]}
                >
                  <TrendingUp size={16} color={colors.primary} />
                </View>
              </View>
              <Text
                variant="h2"
                weight="bold"
                style={{ marginVertical: spacing.xs }}
              >
                {productivityPct === null ? '—' : `${productivityPct}%`}
              </Text>
              <Text variant="caption" color="muted">
                {dueOrBefore.length === 0
                  ? 'No tasks due yet'
                  : `${clearedDueOrBefore.length} of ${dueOrBefore.length} due tasks complete · ${completedTodayCount} done today`}
              </Text>
            </Card>
          </ScrollView>

          {/* Today's Agenda */}
          <Section
            title="Today's Agenda"
            actionText="View Planner"
            onAction={() => router.push('/planner')}
          >
            <Card variant="default" padding="none">
              {agenda.length === 0 ? (
                <View style={{ padding: spacing.lg }}>
                  <EmptyState
                    icon={<CheckCircle2 size={28} color={colors.primary} />}
                    title="Ready for Planning"
                    description={
                      overdue.length > 0
                        ? 'No tasks due today — but you have overdue items waiting.'
                        : 'No tasks scheduled yet. Start by establishing your daily priorities.'
                    }
                    actionTitle="Add Priority"
                    onAction={() => router.push('/task-form')}
                  />
                </View>
              ) : (
                <View>
                  {agenda.map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      today={today}
                      disabled={false}
                      onPress={() =>
                        router.push({
                          pathname: '/task-form',
                          params: { id: task.id },
                        })
                      }
                      onComplete={(t) => void completeTask(t.id)}
                      onReopen={(t) => void reopenTask(t.id)}
                    />
                  ))}
                </View>
              )}
            </Card>
          </Section>
        </>
      )}

      {/* System Architecture */}
      <Section title="System Architecture">
        <Card variant="subtle" padding="md">
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Compass size={24} color={colors.primary} />
            <View style={{ marginLeft: spacing.md, flex: 1 }}>
              <Text variant="body" weight="semiBold">
                LifePilot Offline-First Core
              </Text>
              <Text
                variant="caption"
                color="secondary"
                style={{ marginTop: 2 }}
              >
                Local SQLite database is configured with WAL mode, automated
                migrations, and transactional integrity.
              </Text>
            </View>
          </View>
        </Card>
      </Section>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metricCard: {
    width: 160,
    minHeight: 120,
    justifyContent: 'space-between',
  },
  metricHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
