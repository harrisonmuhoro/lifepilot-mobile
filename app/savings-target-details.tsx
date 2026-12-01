import { useCallback } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Alert,
  TouchableOpacity,
} from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { ScreenLayout } from '../src/components/layout/ScreenLayout';
import { Header } from '../src/components/layout/Header';
import { Text } from '../src/components/common/Text';
import { Card } from '../src/components/common/Card';
import { Button } from '../src/components/common/Button';
import { ErrorState } from '../src/components/common/ErrorState';
import { LoadingState } from '../src/components/common/LoadingState';
import { SavingsProgressBar } from '../src/components/finance/SavingsProgressBar';
import { SavingsContributionRow } from '../src/components/finance/SavingsContributionRow';
import { useTheme } from '../src/hooks/useTheme';
import { useFinanceStore } from '../src/stores/financeStore';
import { formatMinorUnits } from '../src/schemas/financeSchemas';
import type { SavingsContribution } from '../src/features/finance/types';

/**
 * Savings target details: goal summary, contribution history and
 * lifecycle actions. Progress is derived only from recorded
 * contributions — never inferred from transactions or budgets.
 */
export default function SavingsTargetDetailsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { colors, spacing } = useTheme();

  const {
    targetDetail,
    targetDetailLoading,
    targetDetailError,
    contributions,
    contributionsLoading,
    contributionsError,
    isSavingsMutating,
    loadTargetDetail,
    loadContributions,
    completeSavingsTarget,
    reactivateSavingsTarget,
    archiveSavingsTarget,
    deleteSavingsTarget,
    deleteContribution,
  } = useFinanceStore();

  const targetId = id ?? '';
  const progress = targetDetail?.target.id === targetId ? targetDetail : null;
  const target = progress?.target;

  useFocusEffect(
    useCallback(() => {
      if (targetId) {
        void loadTargetDetail(targetId);
        void loadContributions(targetId);
      }
    }, [targetId, loadTargetDetail, loadContributions])
  );

  const money = (minor: number, currency: string) =>
    formatMinorUnits(minor, currency);

  const runAction = (promise: Promise<unknown>, label: string) => {
    promise.catch((err) => {
      Alert.alert(
        'Savings action failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    });
    void label;
  };

  const confirmAndRun = (
    title: string,
    message: string,
    action: () => Promise<unknown>
  ) => {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Confirm',
        style: 'destructive',
        onPress: () => runAction(action(), title),
      },
    ]);
  };

  const handleDeleteTarget = () => {
    if (!target) return;
    confirmAndRun(
      'Delete target?',
      `"${target.name}" and its contribution history will be hidden.`,
      () => deleteSavingsTarget(target.id)
    );
  };

  const handleDeleteContribution = (c: SavingsContribution) => {
    confirmAndRun(
      'Delete contribution?',
      `${money(c.amountMinor, target?.currency ?? 'KES')} on ${c.contributionDate} will be removed from progress.`,
      () => deleteContribution(c.id)
    );
  };

  const openContributionForm = (contributionId?: string) =>
    router.push({
      pathname: '/savings-contribution-form',
      params: contributionId ? { id: contributionId } : { targetId: targetId },
    });

  const openTargetForm = () =>
    router.push({
      pathname: '/savings-target-form',
      params: { id: targetId },
    });

  if (targetDetailLoading && !progress) {
    return (
      <ScreenLayout>
        <LoadingState message="Loading target..." />
      </ScreenLayout>
    );
  }
  if (targetDetailError || !progress || !target) {
    return (
      <ScreenLayout>
        <Header title="Savings Target" showBack onBack={() => router.back()} />
        <ErrorState
          title="Target not found"
          message={targetDetailError ?? 'This target may have been deleted.'}
          onRetry={() => targetId && void loadTargetDetail(targetId)}
          retryTitle="Retry"
        />
      </ScreenLayout>
    );
  }

  const isActive = target.status === 'active';
  const overSaved = progress.remainingMinor < 0;

  return (
    <ScreenLayout scrollable>
      <Header title={target.name} showBack onBack={() => router.back()} />

      <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
        {/* Progress summary */}
        <Card variant="default" style={{ marginBottom: spacing.md }}>
          <SavingsProgressBar
            percent={progress.progressPercent}
            reached={progress.isTargetReached}
          />
          <View style={styles.amountsRow}>
            <View style={styles.amountCell}>
              <Text variant="caption" color="secondary">
                Target
              </Text>
              <Text variant="bodySm" weight="medium">
                {money(target.targetAmountMinor, target.currency)}
              </Text>
            </View>
            <View style={styles.amountCell}>
              <Text variant="caption" color="secondary">
                Saved
              </Text>
              <Text variant="bodySm" weight="medium">
                {money(progress.totalSavedMinor, target.currency)}
              </Text>
            </View>
            <View style={styles.amountCell}>
              <Text variant="caption" color="secondary">
                {overSaved ? 'Oversaved' : 'Remaining'}
              </Text>
              <Text
                variant="bodySm"
                weight="semiBold"
                color={overSaved ? 'warning' : 'success'}
              >
                {money(
                  overSaved ? progress.oversavedMinor : progress.remainingMinor,
                  target.currency
                )}
              </Text>
            </View>
          </View>
          <Text variant="caption" color="secondary">
            {progress.progressPercent}% complete · {progress.contributionCount}{' '}
            contribution
            {progress.contributionCount === 1 ? '' : 's'}
            {target.targetDate ? ` · due ${target.targetDate}` : ''} ·{' '}
            {target.status}
          </Text>
          {target.description ? (
            <Text variant="bodySm" color="secondary" style={{ marginTop: 6 }}>
              {target.description}
            </Text>
          ) : null}
        </Card>

        {/* Lifecycle actions */}
        <View style={styles.lifecycleRow}>
          {isActive ? (
            <>
              <Button
                title="Mark Completed"
                variant="secondary"
                size="sm"
                disabled={isSavingsMutating}
                onPress={() =>
                  runAction(completeSavingsTarget(target.id), 'complete')
                }
              />
              <Button
                title="Archive"
                variant="secondary"
                size="sm"
                disabled={isSavingsMutating}
                onPress={() =>
                  runAction(archiveSavingsTarget(target.id), 'archive')
                }
              />
            </>
          ) : (
            <Button
              title="Reactivate"
              variant="secondary"
              size="sm"
              disabled={isSavingsMutating}
              onPress={() =>
                runAction(reactivateSavingsTarget(target.id), 'reactivate')
              }
            />
          )}
          <Button
            title="Edit"
            variant="secondary"
            size="sm"
            disabled={isSavingsMutating}
            onPress={openTargetForm}
          />
          <Button
            title="Delete"
            variant="danger"
            size="sm"
            disabled={isSavingsMutating}
            onPress={handleDeleteTarget}
          />
        </View>
        {!isActive && (
          <Text variant="caption" color="secondary" style={{ marginBottom: 8 }}>
            {target.status === 'completed'
              ? 'This target is completed — reactivate it to add new contributions.'
              : 'This target is archived — reactivate it to add new contributions.'}
          </Text>
        )}

        {/* Contributions */}
        <View style={styles.sectionHeader}>
          <Text variant="label" color="secondary">
            Contributions
          </Text>
          {isActive && (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => openContributionForm()}
              disabled={isSavingsMutating}
              accessibilityRole="button"
              accessibilityLabel="Add contribution"
              style={[
                styles.addButton,
                {
                  backgroundColor: colors.primary,
                  borderRadius: 8,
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
          )}
        </View>

        {contributionsLoading ? (
          <Text variant="bodySm" color="secondary">
            Loading contributions...
          </Text>
        ) : contributionsError ? (
          <View>
            <Text variant="bodySm" color="danger">
              {contributionsError}
            </Text>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => targetId && void loadContributions(targetId)}
              accessibilityRole="button"
              accessibilityLabel="Retry loading contributions"
              style={{ marginTop: 8 }}
            >
              <Text variant="bodySm" weight="semiBold" color="primary">
                Retry
              </Text>
            </TouchableOpacity>
          </View>
        ) : contributions.length === 0 ? (
          <Text variant="bodySm" color="secondary">
            No contributions yet — record money you set aside for this goal.
          </Text>
        ) : (
          contributions.map((c) => (
            <SavingsContributionRow
              key={c.id}
              contribution={c}
              currency={target.currency}
              onEdit={(contrib) => openContributionForm(contrib.id)}
              onDelete={handleDeleteContribution}
              disabled={isSavingsMutating}
            />
          ))
        )}
      </ScrollView>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  amountsRow: {
    flexDirection: 'row',
    marginTop: 10,
    marginBottom: 6,
  },
  amountCell: {
    flex: 1,
    gap: 2,
  },
  lifecycleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
