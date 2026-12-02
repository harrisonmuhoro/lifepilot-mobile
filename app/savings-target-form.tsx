import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  ScrollView,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ScreenLayout } from '../src/components/layout/ScreenLayout';
import { Header } from '../src/components/layout/Header';
import { FormInput } from '../src/components/forms/FormInput';
import { DateField } from '../src/components/forms/DateField';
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
import { isValidCalendarDate } from '../src/utils/dates';

/**
 * Savings target form — create and edit (`?id=`).
 * A target is a named goal with an explicit currency; progress comes
 * only from explicitly recorded contributions — never a balance.
 */
export default function SavingsTargetFormScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { spacing } = useTheme();

  const isEditing = Boolean(id);
  const { savingsTargets, savingsLoading, isSavingsMutating } =
    useFinanceStore();
  const { createSavingsTarget, updateSavingsTarget } = useFinanceStore();

  const existing = isEditing
    ? savingsTargets.find((p) => p.target.id === id)?.target
    : undefined;

  const [name, setName] = useState(existing?.name ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [amount, setAmount] = useState(
    existing ? minorToMajorInput(existing.targetAmountMinor) : ''
  );
  const [currency, setCurrency] = useState(existing?.currency ?? 'KES');
  const [targetDate, setTargetDate] = useState(existing?.targetDate ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async () => {
    setFormError(null);
    setSaving(true);
    Keyboard.dismiss();
    try {
      const targetAmountMinor = parseAmountInput(amount);
      const trimmedName = name.trim();
      if (!trimmedName) {
        throw new Error('Target name is required');
      }
      const trimmedDate = targetDate.trim();
      if (trimmedDate && !isValidCalendarDate(trimmedDate)) {
        throw new Error('Target date must be a valid YYYY-MM-DD date');
      }
      const currencyCode = currency.trim().toUpperCase();
      const descriptionValue = description.trim() || null;
      const dateValue = trimmedDate || null;

      if (isEditing && id) {
        await updateSavingsTarget(id, {
          name: trimmedName,
          description: descriptionValue,
          targetAmountMinor,
          ...(currencyCode ? { currency: currencyCode } : {}),
          targetDate: dateValue,
        });
      } else {
        await createSavingsTarget({
          name: trimmedName,
          description: descriptionValue ?? undefined,
          targetAmountMinor,
          ...(currencyCode ? { currency: currencyCode } : {}),
          targetDate: dateValue ?? undefined,
        });
      }
      router.back();
    } catch (err) {
      setFormError(formatSavingsError(err));
      setSaving(false);
    }
  };

  if (isEditing && savingsLoading && !existing) {
    return (
      <ScreenLayout>
        <LoadingState message="Loading target..." />
      </ScreenLayout>
    );
  }
  if (isEditing && !existing) {
    return (
      <ScreenLayout>
        <Header title="Edit Target" showBack onBack={() => router.back()} />
        <ErrorState
          title="Target not found"
          message="This savings target may have been deleted."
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
          title={isEditing ? 'Edit Target' : 'New Savings Target'}
          showBack
          onBack={() => router.back()}
        />

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: spacing.lg }}
        >
          <FormInput
            label="Name"
            placeholder="e.g. Emergency fund"
            value={name}
            onChangeText={setName}
            autoCapitalize="sentences"
            containerStyle={{ marginBottom: spacing.md }}
          />

          <FormInput
            label="Description (optional)"
            placeholder="What is this target for?"
            value={description}
            onChangeText={setDescription}
            autoCapitalize="sentences"
            containerStyle={{ marginBottom: spacing.md }}
          />

          <FormInput
            label="Target amount"
            placeholder="0.00"
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            hint="Amount you want to save"
            containerStyle={{ marginBottom: spacing.md }}
          />

          <FormInput
            label="Currency"
            placeholder="KES"
            value={currency}
            onChangeText={(text) => setCurrency(text.toUpperCase().slice(0, 3))}
            autoCapitalize="characters"
            maxLength={3}
            hint="3-letter ISO code"
            containerStyle={{ marginBottom: spacing.md }}
          />

          <DateField
            label="Target date (optional)"
            value={targetDate}
            onChange={setTargetDate}
            placeholder="No target date"
            hint="e.g. 2027-06-30"
            clearable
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
            title={isEditing ? 'Save Changes' : 'Add Target'}
            onPress={handleSubmit}
            loading={saving}
            disabled={
              saving ||
              isSavingsMutating ||
              name.trim().length === 0 ||
              amount.trim().length === 0
            }
            size="lg"
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenLayout>
  );
}
