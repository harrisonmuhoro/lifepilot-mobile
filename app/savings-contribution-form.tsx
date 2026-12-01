import { useState } from 'react';
import {
  View,
  StyleSheet,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  ScrollView,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ScreenLayout } from '../src/components/layout/ScreenLayout';
import { Header } from '../src/components/layout/Header';
import { FormInput } from '../src/components/forms/FormInput';
import { Button } from '../src/components/common/Button';
import { Text } from '../src/components/common/Text';
import { ErrorState } from '../src/components/common/ErrorState';
import { LoadingState } from '../src/components/common/LoadingState';
import { useTheme } from '../src/hooks/useTheme';
import { useFinanceStore } from '../src/stores/financeStore';
import { formatSavingsError } from '../src/features/finance/savingsService';
import {
  minorToMajorInput,
  parseAmountInput,
} from '../src/features/finance/transactionForm';
import { isValidCalendarDate, todayInNairobi } from '../src/utils/dates';

/**
 * Contribution form — record (`?targetId=`) or correct (`?id=`) an
 * explicitly recorded amount toward a savings target. Currency is
 * inherited from the target and shown read-only; a contribution can
 * never specify or change currency.
 */
export default function SavingsContributionFormScreen() {
  const router = useRouter();
  const { id, targetId } = useLocalSearchParams<{
    id?: string;
    targetId?: string;
  }>();
  const { spacing } = useTheme();

  const isEditing = Boolean(id);
  const {
    savingsTargets,
    contributions,
    contributionsLoading,
    isSavingsMutating,
  } = useFinanceStore();
  const { addContribution, updateContribution, loadContributions } =
    useFinanceStore();

  const existing = isEditing
    ? contributions.find((c) => c.id === id)
    : undefined;
  const resolvedTargetId = existing?.targetId ?? targetId ?? '';
  const target = savingsTargets.find(
    (p) => p.target.id === resolvedTargetId
  )?.target;

  const [amount, setAmount] = useState(
    existing ? minorToMajorInput(existing.amountMinor) : ''
  );
  const [date, setDate] = useState(
    existing?.contributionDate ?? todayInNairobi()
  );
  const [description, setDescription] = useState(existing?.description ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async () => {
    setFormError(null);
    setSaving(true);
    Keyboard.dismiss();
    try {
      const amountMinor = parseAmountInput(amount);
      const trimmedDate = date.trim();
      if (!isValidCalendarDate(trimmedDate)) {
        throw new Error('Contribution date must be a valid YYYY-MM-DD date');
      }
      const descriptionValue = description.trim() || null;

      if (isEditing && id) {
        await updateContribution(id, {
          amountMinor,
          contributionDate: trimmedDate,
          description: descriptionValue,
        });
      } else {
        if (!resolvedTargetId) {
          throw new Error('Missing savings target');
        }
        await addContribution({
          targetId: resolvedTargetId,
          amountMinor,
          contributionDate: trimmedDate,
          description: descriptionValue ?? undefined,
        });
      }
      router.back();
    } catch (err) {
      setFormError(formatSavingsError(err));
      setSaving(false);
    }
  };

  // Edit mode needs the contribution loaded — the details screen loads
  // it, but guard against a cold deep-link.
  if (isEditing && contributionsLoading) {
    return (
      <ScreenLayout>
        <LoadingState message="Loading contribution..." />
      </ScreenLayout>
    );
  }
  if (isEditing && !existing) {
    return (
      <ScreenLayout>
        <Header
          title="Edit Contribution"
          showBack
          onBack={() => router.back()}
        />
        <ErrorState
          title="Contribution not found"
          message="This contribution may have been deleted."
          onRetry={() => {
            if (resolvedTargetId) void loadContributions(resolvedTargetId);
            router.back();
          }}
          retryTitle="Go Back"
        />
      </ScreenLayout>
    );
  }
  if (!isEditing && !target) {
    return (
      <ScreenLayout>
        <Header
          title="New Contribution"
          showBack
          onBack={() => router.back()}
        />
        <ErrorState
          title="Target not found"
          message="Open a savings target first, then add a contribution."
          onRetry={() => router.back()}
          retryTitle="Go Back"
        />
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
          title={isEditing ? 'Edit Contribution' : 'Add Contribution'}
          showBack
          onBack={() => router.back()}
        />

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: spacing.lg }}
        >
          {target && (
            <View style={styles.targetBadge}>
              <Text variant="bodySm" weight="medium">
                {target.name}
              </Text>
              <Text variant="caption" color="secondary">
                Currency: {target.currency} (inherited)
              </Text>
            </View>
          )}

          <FormInput
            label="Amount"
            placeholder="0.00"
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            hint={target ? `In ${target.currency}` : undefined}
            containerStyle={{ marginBottom: spacing.md }}
          />

          <FormInput
            label="Date"
            placeholder="YYYY-MM-DD"
            value={date}
            onChangeText={setDate}
            autoCapitalize="none"
            keyboardType="numbers-and-punctuation"
            hint="Date the contribution was made"
            containerStyle={{ marginBottom: spacing.md }}
          />

          <FormInput
            label="Description (optional)"
            placeholder="e.g. November saving"
            value={description}
            onChangeText={setDescription}
            autoCapitalize="sentences"
            containerStyle={{ marginBottom: spacing.md }}
          />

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
            title={isEditing ? 'Save Changes' : 'Add Contribution'}
            onPress={handleSubmit}
            loading={saving}
            disabled={saving || isSavingsMutating || amount.trim().length === 0}
            size="lg"
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  targetBadge: {
    marginBottom: 16,
    gap: 2,
  },
});
