import React from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { CheckSquare, Square, Trash2, Flag } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { Text } from '../common/Text';
import { Badge, type BadgeVariant } from '../common/Badge';
import { formatDueDate, formatTime12 } from '../../utils/dates';
import type { Task, TaskPriority } from '../../features/planner/types';

export interface TaskRowProps {
  task: Task;
  /** Current local date YYYY-MM-DD (todayInNairobi) for due-date labels. */
  today: string;
  onPress?: (task: Task) => void;
  onComplete?: (task: Task) => void;
  onReopen?: (task: Task) => void;
  onDelete?: (task: Task) => void;
  /** Disables all interactions while a mutation is in flight. */
  disabled?: boolean;
}

const PRIORITY_BADGE: Record<TaskPriority, BadgeVariant> = {
  urgent: 'danger',
  high: 'warning',
  medium: 'info',
  low: 'neutral',
};

const PRIORITY_FLAG: Record<TaskPriority, 'danger' | 'warning' | 'info'> = {
  urgent: 'danger',
  high: 'warning',
  medium: 'info',
  low: 'info',
};

export const TaskRow: React.FC<TaskRowProps> = ({
  task,
  today,
  onPress,
  onComplete,
  onReopen,
  onDelete,
  disabled = false,
}) => {
  const { colors, spacing, borderRadius } = useTheme();
  const isCompleted = task.status === 'completed';
  const dueLabel = formatDueDate(task.dueDate, today, isCompleted);
  const isOverdue = dueLabel === 'Overdue';

  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={() => onPress?.(task)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`Edit task: ${task.title}`}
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
      {/* Completion toggle */}
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => (isCompleted ? onReopen?.(task) : onComplete?.(task))}
        disabled={disabled}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={
          isCompleted
            ? `Reopen task: ${task.title}`
            : `Complete task: ${task.title}`
        }
        style={styles.toggle}
      >
        {isCompleted ? (
          <CheckSquare size={22} color={colors.success} />
        ) : (
          <Square size={22} color={colors.textMuted} />
        )}
      </TouchableOpacity>

      {/* Content */}
      <View style={styles.content}>
        <View style={styles.titleRow}>
          <Text
            variant="body"
            weight={isCompleted ? 'regular' : 'medium'}
            color={isCompleted ? 'muted' : 'primary'}
            style={isCompleted ? styles.completedTitle : undefined}
            numberOfLines={2}
          >
            {task.title}
          </Text>
          <Badge
            label={task.priority}
            variant={PRIORITY_BADGE[task.priority]}
            size="sm"
          />
        </View>

        <View style={styles.metaRow}>
          {task.priority !== 'low' && (
            <Flag size={12} color={colors[PRIORITY_FLAG[task.priority]]} />
          )}
          {dueLabel && (
            <Text
              variant="caption"
              color={isOverdue ? 'danger' : 'secondary'}
              weight={isOverdue ? 'semiBold' : 'regular'}
            >
              {dueLabel}
              {task.dueTime ? ` · ${formatTime12(task.dueTime)}` : ''}
            </Text>
          )}
          {isCompleted && task.completedAt && (
            <Text variant="caption" color="muted">
              Completed
            </Text>
          )}
        </View>

        {task.description ? (
          <Text
            variant="bodySm"
            color="secondary"
            numberOfLines={2}
            style={{ marginTop: 4 }}
          >
            {task.description}
          </Text>
        ) : null}
      </View>

      {/* Delete */}
      {onDelete && (
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => onDelete(task)}
          disabled={disabled}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Delete task: ${task.title}`}
          style={styles.deleteButton}
        >
          <Trash2 size={18} color={colors.textMuted} />
        </TouchableOpacity>
      )}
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
  toggle: {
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
  completedTitle: {
    textDecorationLine: 'line-through',
    flexShrink: 1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  deleteButton: {
    padding: 6,
    marginLeft: 4,
  },
});
