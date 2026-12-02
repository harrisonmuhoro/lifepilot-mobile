import { useCallback, useEffect, useRef } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { CalendarCheck, Plus } from 'lucide-react-native';
import { ScreenLayout } from '../../src/components/layout/ScreenLayout';
import { Header } from '../../src/components/layout/Header';
import { Card } from '../../src/components/common/Card';
import { Text } from '../../src/components/common/Text';
import { EmptyState } from '../../src/components/common/EmptyState';
import { LoadingState } from '../../src/components/common/LoadingState';
import { ErrorState } from '../../src/components/common/ErrorState';
import { TaskRow } from '../../src/components/planner/TaskRow';
import { useTheme } from '../../src/hooks/useTheme';
import { usePlannerStore } from '../../src/stores/plannerStore';
import { useNairobiToday } from '../../src/hooks/useNairobiToday';
import type { TaskListView } from '../../src/features/planner/types';

type FilterType = TaskListView;

const FILTERS: { key: FilterType; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'all', label: 'All Tasks' },
  { key: 'completed', label: 'Completed' },
];

const EMPTY_COPY: Record<FilterType, { title: string; description: string }> = {
  today: {
    title: 'No tasks due today',
    description: 'You are all caught up. Add a priority to structure your day.',
  },
  upcoming: {
    title: 'Nothing scheduled',
    description: 'No upcoming tasks with a due date. Plan ahead by adding one.',
  },
  all: {
    title: 'No tasks yet',
    description:
      'Your planner is clean and organized. Add your first priority.',
  },
  completed: {
    title: 'No completed tasks',
    description: 'Tasks you finish will show up here.',
  },
};

export default function PlannerScreen() {
  const { colors, spacing, borderRadius } = useTheme();
  const router = useRouter();

  const {
    tasks,
    view,
    isLoading,
    isMutating,
    error,
    loadTasks,
    loadDashboard,
    setView,
    completeTask,
    reopenTask,
    deleteTask,
  } = usePlannerStore();

  // Reactive Nairobi date — refreshes on an interval and when the app
  // returns to the foreground, so labels stay correct across midnight
  // even if no other render occurs.
  const today = useNairobiToday();

  // Reload whenever the tab regains focus (e.g. returning from task-form).
  // loadDashboard also reconciles scheduled due-date reminders.
  useFocusEffect(
    useCallback(() => {
      void loadTasks();
      void loadDashboard();
    }, [loadTasks, loadDashboard])
  );

  // When the Nairobi date rolls over while the screen stays mounted,
  // refetch so Today/Upcoming membership matches the new calendar day.
  const lastLoadedToday = useRef(today);
  useEffect(() => {
    if (lastLoadedToday.current === today) return;
    lastLoadedToday.current = today;
    void loadTasks();
    void loadDashboard();
  }, [today, loadTasks, loadDashboard]);

  const openCreate = () => router.push('/task-form');
  const openEdit = (id: string) =>
    router.push({ pathname: '/task-form', params: { id } });

  // Mutation failures must be visible — never swallowed silently.
  const runMutation = (promise: Promise<unknown>) => {
    promise.catch((err) => {
      Alert.alert(
        'Task action failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    });
  };

  const handleDelete = (taskId: string, title: string) => {
    Alert.alert(
      'Delete task?',
      `"${title}" will be removed from your planner.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => runMutation(deleteTask(taskId)),
        },
      ]
    );
  };

  const renderBody = () => {
    if (isLoading) {
      return <LoadingState message="Loading tasks..." />;
    }
    if (error) {
      return (
        <ErrorState
          title="Could not load tasks"
          message={error}
          onRetry={() => void loadTasks()}
        />
      );
    }
    if (tasks.length === 0) {
      const copy = EMPTY_COPY[view];
      return (
        <Card variant="default">
          <EmptyState
            icon={<CalendarCheck size={32} color={colors.primary} />}
            title={copy.title}
            description={copy.description}
            actionTitle="Schedule New Task"
            onAction={openCreate}
          />
        </Card>
      );
    }
    return (
      <View>
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            today={today}
            onPress={(t) => openEdit(t.id)}
            onComplete={(t) => runMutation(completeTask(t.id))}
            onReopen={(t) => runMutation(reopenTask(t.id))}
            onDelete={(t) => handleDelete(t.id, t.title)}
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
      onRefresh={() => void loadTasks()}
    >
      <Header
        title="Planner"
        subtitle="Daily priorities & tasks"
        rightAction={
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={openCreate}
            accessibilityRole="button"
            accessibilityLabel="Add task"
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

      {/* Filter Tabs */}
      <View
        style={[
          styles.filterRow,
          { paddingHorizontal: spacing.lg, marginVertical: spacing.md },
        ]}
      >
        {FILTERS.map((filter) => {
          const isActive = view === filter.key;
          return (
            <TouchableOpacity
              key={filter.key}
              activeOpacity={0.7}
              onPress={() => void setView(filter.key)}
              accessibilityRole="button"
              accessibilityLabel={`Filter: ${filter.label}`}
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
                {filter.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Task count for the active filter */}
      {!isLoading && !error && (
        <Text
          variant="caption"
          color="secondary"
          style={{
            paddingHorizontal: spacing.lg,
            marginBottom: spacing.xs,
          }}
        >
          {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}
        </Text>
      )}

      {/* Task list */}
      <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.sm }}>
        {renderBody()}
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
});
