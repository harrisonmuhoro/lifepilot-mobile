import { useState } from 'react';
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
import { ErrorState } from '../src/components/common/ErrorState';
import { LoadingState } from '../src/components/common/LoadingState';
import { useTheme } from '../src/hooks/useTheme';
import { useFinanceStore } from '../src/stores/financeStore';
import { formatBudgetError } from '../src/features/finance/budgetService';
import {
  categoryLabel,
  minorToMajorInput,
  parseAmountInput,
} from '../src/features/finance/transactionForm';
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
} from '../src/schemas/financeSchemas';
import { isValidMonth } from '../src/utils/dates';

/**
 * Budget envelope form — create (`?month=` optional) and edit (`?id=`).
 * A budget is a monthly spending plan for one expense category in one
 * explicit currency; it never blocks or modifies transactions.
 */
export default function BudgetFormScreen() {
  const router = useRouter();
  const { id, month: monthParam } = useLocalSearchParams<{
    id?: string;
    month?: string;
  }>();
  const { colors, spacing, borderRadius } = useTheme();

  const isEditing = Boolean(id);
  const { budgets, summaryMonth, isBudgetMutating, budgetsLoaded } =
    useFinanceStore();
  const { createBudget, updateBudget } = useFinanceStore();

  const existing = isEditing
    ? budgets.find((b) => b.budget.id === id)?.budget
    : undefined;

  const [month, setMonth] = useState(
    existing?.month ?? monthParam ?? summaryMonth
  );
  const [category, setCategory] = useState<ExpenseCategory>(
    existing?.category ?? 'food'
  );
  const [amount, setAmount] = useState(
    existing ? minorToMajorInput(existing.amountMinor) : ''
  );
  const [currency, setCurrency] = useState(existing?.currency ?? 'KES');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async () => {
    setFormError(null);
    setSaving(true);
    Keyboard.dismiss();
    try {
      const amountMinor = parseAmountInput(amount);
      if (!isValidMonth(month.trim())) {
        throw new Error('Month must be in YYYY-MM format');
      }
      const currencyCode = currency.trim().toUpperCase();
      if (isEditing && id) {
        await updateBudget(id, {
          month: month.trim(),
          category,
          amountMinor,
          ...(currencyCode ? { currency: currencyCode } : {}),
        });
      } else {
        await createBudget({
          month: month.trim(),
          category,
          amountMinor,
          ...(currencyCode ? { currency: currencyCode } : {}),
        });
      }
      router.back();
    } catch (err) {
      setFormError(formatBudgetError(err));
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

  // Edit mode prefills from the loaded envelope list — wait for it,
  // then show a clear error if the budget is gone.
  if (isEditing && !budgetsLoaded) {
    return (
      <ScreenLayout>
        <LoadingState message="Loading budget..." />
      </ScreenLayout>
    );
  }
  if (isEditing && !existing) {
    return (
      <ScreenLayout>
        <Header title="Edit Budget" showBack onBack={() => router.back()} />
        <ErrorState
          title="Budget not found"
          message="This budget may have been deleted."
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
          title={isEditing ? 'Edit Budget' : 'New Budget'}
          showBack
          onBack={() => router.back()}
        />

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: spacing.lg }}
        >
          <FormInput
            label="Month"
            placeholder="YYYY-MM"
            value={month}
            onChangeText={setMonth}
            autoCapitalize="none"
            keyboardType="numbers-and-punctuation"
            hint="e.g. 2026-12"
            containerStyle={{ marginBottom: spacing.md }}
          />

          <Text
            variant="label"
            color="secondary"
            style={{ marginBottom: spacing.xs }}
          >
            Category
          </Text>
          <View style={styles.chipRow}>
            {EXPENSE_CATEGORIES.map((c) => (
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

          <FormInput
            label="Budget limit"
            placeholder="0.00"
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            hint="Spending limit for this category"
          />

          <FormInput
            label="Currency"
            placeholder="KES"
            value={currency}
            onChangeText={(text) => setCurrency(text.toUpperCase().slice(0, 3))}
            autoCapitalize="characters"
            maxLength={3}
            hint="3-letter ISO code"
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
            title={isEditing ? 'Save Changes' : 'Add Budget'}
            onPress={handleSubmit}
            loading={saving}
            disabled={
              saving ||
              isBudgetMutating ||
              amount.trim().length === 0 ||
              !isValidMonth(month.trim())
            }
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
