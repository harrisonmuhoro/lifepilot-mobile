import { useEffect, useState } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ScreenLayout } from '../src/components/layout/ScreenLayout';
import { Header } from '../src/components/layout/Header';
import { FormInput } from '../src/components/forms/FormInput';
import { Button } from '../src/components/common/Button';
import { Text } from '../src/components/common/Text';
import { LoadingState } from '../src/components/common/LoadingState';
import { ErrorState } from '../src/components/common/ErrorState';
import { useTheme } from '../src/hooks/useTheme';
import { usePlannerStore } from '../src/stores/plannerStore';
import { getDatabase } from '../src/database/sqlite';
import { TaskRepository } from '../src/features/planner/taskRepository';
import {
  TaskService,
  formatValidationError,
} from '../src/features/planner/taskService';
import type { TaskPriority } from '../src/features/planner/types';
import { taskPriorityEnum } from '../src/schemas/taskSchemas';
import { todayInNairobi, addDays } from '../src/utils/dates';
import {
  resolveDueDate,
  type DueChoice,
} from '../src/features/planner/taskForm';

const PRIORITIES: TaskPriority[] = [...taskPriorityEnum.options];

const DUE_PRESETS: { key: Exclude<DueChoice, 'custom'>; label: string }[] = [
  { key: 'none', label: 'No date' },
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'nextWeek', label: 'Next week' },
];

export default function TaskFormScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { colors, spacing, borderRadius } = useTheme();

  const isEditing = Boolean(id);

  const [service, setService] = useState<TaskService | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [loadingTask, setLoadingTask] = useState(isEditing);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueChoice, setDueChoice] = useState<DueChoice>('none');
  const [customDate, setCustomDate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { createTask, updateTask } = usePlannerStore();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const db = await getDatabase();
        if (!cancelled) setService(new TaskService(new TaskRepository(db)));
      } catch (err) {
        if (!cancelled) {
          setInitError(err instanceof Error ? err.message : 'Database error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!service || !id) return;
    // Computed at load time, not memoized — stays correct across midnight.
    const today = todayInNairobi();
    (async () => {
      try {
        const task = await service.getById(id);
        if (!task) {
          setInitError('Task not found');
          return;
        }
        setTitle(task.title);
        setDescription(task.description ?? '');
        setPriority(task.priority);
        if (task.dueDate === null) {
          setDueChoice('none');
        } else if (task.dueDate === today) {
          setDueChoice('today');
        } else if (task.dueDate === addDays(today, 1)) {
          setDueChoice('tomorrow');
        } else if (task.dueDate === addDays(today, 7)) {
          setDueChoice('nextWeek');
        } else {
          setDueChoice('custom');
          setCustomDate(task.dueDate);
        }
      } catch (err) {
        setInitError(
          err instanceof Error ? err.message : 'Failed to load task'
        );
      } finally {
        setLoadingTask(false);
      }
    })();
  }, [service, id]);

  const handleSubmit = async () => {
    setFormError(null);
    setSaving(true);
    Keyboard.dismiss();
    try {
      const dueDate = resolveDueDate(dueChoice, customDate, todayInNairobi());
      const trimmedTitle = title.trim();
      const trimmedDesc = description.trim();

      if (isEditing && id) {
        await updateTask(id, {
          title: trimmedTitle,
          description: trimmedDesc === '' ? null : trimmedDesc,
          priority,
          dueDate,
        });
      } else {
        await createTask({
          title: trimmedTitle,
          description: trimmedDesc === '' ? undefined : trimmedDesc,
          priority,
          dueDate: dueDate ?? undefined,
        });
      }
      router.back();
    } catch (err) {
      setFormError(formatValidationError(err));
      setSaving(false);
    }
  };

  const chipStyle = (active: boolean) => ({
    backgroundColor: active ? colors.primary : colors.surfaceSubtle,
    borderRadius: borderRadius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  });

  const chipTextColor = (active: boolean) =>
    active ? colors.primaryContent : colors.textSecondary;

  if (initError) {
    return (
      <ScreenLayout>
        <Header
          title={isEditing ? 'Edit Task' : 'New Task'}
          showBack
          onBack={() => router.back()}
        />
        <ErrorState
          title="Unable to open task form"
          message={initError}
          onRetry={() => router.back()}
          retryTitle="Go Back"
        />
      </ScreenLayout>
    );
  }

  if (loadingTask || !service) {
    return (
      <ScreenLayout>
        <LoadingState message="Loading task..." />
      </ScreenLayout>
    );
  }

  return (
    <ScreenLayout scrollable>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Header
          title={isEditing ? 'Edit Task' : 'New Task'}
          showBack
          onBack={() => router.back()}
        />

        <View style={{ padding: spacing.lg }}>
          <FormInput
            label="Title"
            placeholder="What needs to be done?"
            value={title}
            onChangeText={setTitle}
            maxLength={120}
            autoFocus={!isEditing}
          />

          <FormInput
            label="Description (optional)"
            placeholder="Add details..."
            value={description}
            onChangeText={setDescription}
            multiline
            numberOfLines={3}
            maxLength={1000}
            style={{ textAlignVertical: 'top', minHeight: 72 }}
          />

          <Text
            variant="label"
            color="secondary"
            style={{ marginBottom: spacing.xs }}
          >
            Priority
          </Text>
          <View style={styles.chipRow}>
            {PRIORITIES.map((p) => (
              <TouchableOpacity
                key={p}
                activeOpacity={0.7}
                onPress={() => setPriority(p)}
                accessibilityRole="button"
                accessibilityLabel={`Priority: ${p}`}
                accessibilityState={{ selected: priority === p }}
                style={[styles.chip, chipStyle(priority === p)]}
              >
                <Text
                  variant="bodySm"
                  weight={priority === p ? 'semiBold' : 'regular'}
                  style={{ color: chipTextColor(priority === p) }}
                >
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text
            variant="label"
            color="secondary"
            style={{ marginBottom: spacing.xs }}
          >
            Due date
          </Text>
          <View style={styles.chipRow}>
            {DUE_PRESETS.map((preset) => (
              <TouchableOpacity
                key={preset.key}
                activeOpacity={0.7}
                onPress={() => setDueChoice(preset.key)}
                accessibilityRole="button"
                accessibilityLabel={`Due date: ${preset.label}`}
                accessibilityState={{ selected: dueChoice === preset.key }}
                style={[styles.chip, chipStyle(dueChoice === preset.key)]}
              >
                <Text
                  variant="bodySm"
                  weight={dueChoice === preset.key ? 'semiBold' : 'regular'}
                  style={{ color: chipTextColor(dueChoice === preset.key) }}
                >
                  {preset.label}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setDueChoice('custom')}
              accessibilityRole="button"
              accessibilityLabel="Due date: pick custom date"
              accessibilityState={{ selected: dueChoice === 'custom' }}
              style={[styles.chip, chipStyle(dueChoice === 'custom')]}
            >
              <Text
                variant="bodySm"
                weight={dueChoice === 'custom' ? 'semiBold' : 'regular'}
                style={{ color: chipTextColor(dueChoice === 'custom') }}
              >
                Pick date
              </Text>
            </TouchableOpacity>
          </View>
          {dueChoice === 'custom' && (
            <FormInput
              placeholder="YYYY-MM-DD"
              value={customDate}
              onChangeText={setCustomDate}
              autoCapitalize="none"
              keyboardType="numbers-and-punctuation"
              hint="e.g. 2026-12-25"
              containerStyle={{ marginTop: spacing.sm }}
            />
          )}

          {formError && (
            <Text
              variant="bodySm"
              color="danger"
              style={{ marginBottom: spacing.md }}
            >
              {formError}
            </Text>
          )}

          <Button
            title={isEditing ? 'Save Changes' : 'Create Task'}
            onPress={handleSubmit}
            loading={saving}
            disabled={saving || title.trim().length === 0}
            size="lg"
          />
        </View>
      </KeyboardAvoidingView>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  chip: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
