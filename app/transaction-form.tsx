import { useEffect, useState } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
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
import { LoadingState } from '../src/components/common/LoadingState';
import { ErrorState } from '../src/components/common/ErrorState';
import { useTheme } from '../src/hooks/useTheme';
import { useFinanceStore } from '../src/stores/financeStore';
import { getDatabase } from '../src/database/sqlite';
import { TransactionRepository } from '../src/features/finance/transactionRepository';
import {
  TransactionService,
  formatTransactionError,
} from '../src/features/finance/transactionService';
import type { TransactionType } from '../src/features/finance/types';
import {
  buildCreatePayload,
  categoriesForType,
  categoryLabel,
  isCategoryValidForType,
  minorToMajorInput,
  parseAmountInput,
  resolveTransactionDate,
  dateChoiceFor,
  type TransactionDateChoice,
} from '../src/features/finance/transactionForm';
import { todayInNairobi } from '../src/utils/dates';
import type {
  TransactionCategory,
  TransactionUpdateRequest,
} from '../src/schemas/financeSchemas';

const TYPES: TransactionType[] = ['expense', 'income'];

const DATE_PRESETS: { key: TransactionDateChoice; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
];

export default function TransactionFormScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { colors, spacing, borderRadius } = useTheme();

  const isEditing = Boolean(id);

  const [service, setService] = useState<TransactionService | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [loadingTransaction, setLoadingTransaction] = useState(isEditing);

  const [type, setType] = useState<TransactionType>('expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<TransactionCategory>('other');
  const [dateChoice, setDateChoice] = useState<TransactionDateChoice>('today');
  const [customDate, setCustomDate] = useState('');
  const [currency, setCurrency] = useState('KES');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { createTransaction, updateTransaction } = useFinanceStore();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const db = await getDatabase();
        if (!cancelled)
          setService(new TransactionService(new TransactionRepository(db)));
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
    // Computed at load time — stays correct if the form opens across midnight.
    const today = todayInNairobi();
    (async () => {
      try {
        const txn = await service.getById(id);
        if (!txn) {
          setInitError('Transaction not found or already deleted');
          return;
        }
        setType(txn.type);
        setAmount(minorToMajorInput(txn.amountMinor));
        setCategory(txn.category);
        setDateChoice(dateChoiceFor(txn.date, today));
        if (dateChoiceFor(txn.date, today) === 'custom') {
          setCustomDate(txn.date);
        }
        // NULL currency stays empty — saving without typing a code
        // preserves the unknown-currency state rather than inventing KES.
        setCurrency(txn.currency ?? '');
        setDescription(txn.description ?? '');
      } catch (err) {
        setInitError(
          err instanceof Error ? err.message : 'Failed to load transaction'
        );
      } finally {
        setLoadingTransaction(false);
      }
    })();
  }, [service, id]);

  const handleTypeChange = (next: TransactionType) => {
    setType(next);
    // Safely revalidate: a category from the other taxonomy resets to
    // 'other', which exists in both income and expense categories.
    if (!isCategoryValidForType(next, category)) {
      setCategory('other');
    }
  };

  const handleSubmit = async () => {
    setFormError(null);
    setSaving(true);
    Keyboard.dismiss();
    try {
      const amountMinor = parseAmountInput(amount);
      const date = resolveTransactionDate(
        dateChoice,
        customDate,
        todayInNairobi()
      );
      const trimmedDesc = description.trim();
      const currencyCode = currency.trim();

      if (isEditing && id) {
        const update: TransactionUpdateRequest = {
          amountMinor,
          type,
          category,
          description: trimmedDesc === '' ? null : trimmedDesc,
          date,
          // Omit when blank so a historical NULL currency is preserved.
          ...(currencyCode ? { currency: currencyCode } : {}),
        };
        await updateTransaction(id, update);
      } else {
        await createTransaction(
          buildCreatePayload({
            amountMinor,
            type,
            category,
            description: trimmedDesc === '' ? undefined : trimmedDesc,
            date,
            ...(currencyCode ? { currency: currencyCode } : {}),
          })
        );
      }
      router.back();
    } catch (err) {
      setFormError(formatTransactionError(err));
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
          title={isEditing ? 'Edit Transaction' : 'New Transaction'}
          showBack
          onBack={() => router.back()}
        />
        <ErrorState
          title="Unable to open transaction form"
          message={initError}
          onRetry={() => router.back()}
          retryTitle="Go Back"
        />
      </ScreenLayout>
    );
  }

  if (loadingTransaction || !service) {
    return (
      <ScreenLayout>
        <LoadingState message="Loading transaction..." />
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
          title={isEditing ? 'Edit Transaction' : 'New Transaction'}
          showBack
          onBack={() => router.back()}
        />

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: spacing.lg }}
        >
          <Text
            variant="label"
            color="secondary"
            style={{ marginBottom: spacing.xs }}
          >
            Type
          </Text>
          <View style={styles.chipRow}>
            {TYPES.map((t) => (
              <TouchableOpacity
                key={t}
                activeOpacity={0.7}
                onPress={() => handleTypeChange(t)}
                accessibilityRole="button"
                accessibilityLabel={`Type: ${t}`}
                accessibilityState={{ selected: type === t }}
                style={[styles.chip, chipStyle(type === t)]}
              >
                <Text
                  variant="bodySm"
                  weight={type === t ? 'semiBold' : 'regular'}
                  style={{ color: chipTextColor(type === t) }}
                >
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <FormInput
            label="Amount"
            placeholder="0.00"
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            hint={type === 'income' ? 'Money received' : 'Money spent'}
          />

          <Text
            variant="label"
            color="secondary"
            style={{ marginBottom: spacing.xs }}
          >
            Category
          </Text>
          <View style={styles.chipRow}>
            {categoriesForType(type).map((c) => (
              <TouchableOpacity
                key={c}
                activeOpacity={0.7}
                onPress={() => setCategory(c)}
                accessibilityRole="button"
                accessibilityLabel={`Category: ${categoryLabel(c)}`}
                accessibilityState={{ selected: category === c }}
                style={[styles.chip, chipStyle(category === c)]}
              >
                <Text
                  variant="bodySm"
                  weight={category === c ? 'semiBold' : 'regular'}
                  style={{ color: chipTextColor(category === c) }}
                >
                  {categoryLabel(c)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text
            variant="label"
            color="secondary"
            style={{ marginBottom: spacing.xs }}
          >
            Date
          </Text>
          <View style={styles.chipRow}>
            {DATE_PRESETS.map((preset) => (
              <TouchableOpacity
                key={preset.key}
                activeOpacity={0.7}
                onPress={() => setDateChoice(preset.key)}
                accessibilityRole="button"
                accessibilityLabel={`Date: ${preset.label}`}
                accessibilityState={{ selected: dateChoice === preset.key }}
                style={[styles.chip, chipStyle(dateChoice === preset.key)]}
              >
                <Text
                  variant="bodySm"
                  weight={dateChoice === preset.key ? 'semiBold' : 'regular'}
                  style={{ color: chipTextColor(dateChoice === preset.key) }}
                >
                  {preset.label}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setDateChoice('custom')}
              accessibilityRole="button"
              accessibilityLabel="Date: pick custom date"
              accessibilityState={{ selected: dateChoice === 'custom' }}
              style={[styles.chip, chipStyle(dateChoice === 'custom')]}
            >
              <Text
                variant="bodySm"
                weight={dateChoice === 'custom' ? 'semiBold' : 'regular'}
                style={{ color: chipTextColor(dateChoice === 'custom') }}
              >
                Pick date
              </Text>
            </TouchableOpacity>
          </View>
          {dateChoice === 'custom' && (
            <FormInput
              placeholder="YYYY-MM-DD"
              value={customDate}
              onChangeText={setCustomDate}
              autoCapitalize="none"
              keyboardType="numbers-and-punctuation"
              hint="e.g. 2026-12-01"
              containerStyle={{ marginTop: spacing.sm }}
            />
          )}

          <FormInput
            label="Currency"
            placeholder="KES"
            value={currency}
            onChangeText={(text) => setCurrency(text.toUpperCase().slice(0, 3))}
            autoCapitalize="characters"
            maxLength={3}
            hint={
              isEditing && currency === ''
                ? 'Unknown — enter a 3-letter code to set one'
                : '3-letter ISO code'
            }
          />

          <FormInput
            label="Description (optional)"
            placeholder="Add details..."
            value={description}
            onChangeText={setDescription}
            multiline
            numberOfLines={3}
            maxLength={255}
            style={{ textAlignVertical: 'top', minHeight: 72 }}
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
            title={isEditing ? 'Save Changes' : 'Add Transaction'}
            onPress={handleSubmit}
            loading={saving}
            disabled={saving || amount.trim().length === 0}
            size="lg"
          />
        </ScrollView>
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
