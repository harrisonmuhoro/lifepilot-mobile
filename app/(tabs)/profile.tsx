import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from 'react-native';
import {
  User,
  Moon,
  Sun,
  Smartphone,
  Database,
  ShieldCheck,
  Info,
  LogOut,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react-native';
import { ScreenLayout } from '../../src/components/layout/ScreenLayout';
import { Header } from '../../src/components/layout/Header';
import { Card } from '../../src/components/common/Card';
import { Text } from '../../src/components/common/Text';
import { Badge } from '../../src/components/common/Badge';
import { Section } from '../../src/components/layout/Section';
import { useTheme } from '../../src/hooks/useTheme';
import { useDatabase } from '../../src/hooks/useDatabase';
import { useAuthStore } from '../../src/stores/authStore';
import { useSyncStore } from '../../src/stores/syncStore';
import { useConflictStore } from '../../src/stores/conflictStore';
import { ThemeMode } from '../../src/types/theme';
import { SyncConflictRecord } from '../../src/types/database';
import { SyncOutboxRepository } from '../../src/database/repositories/syncOutboxRepository';
import { getDatabase } from '../../src/database/sqlite';
import {
  resolveSyncConflict,
  syncNow,
} from '../../src/services/sync/syncEngine';
import { wipeLocalAccountData } from '../../src/services/sync/localData';
import { apiClient } from '../../src/services/api/apiClient';
import { ApiEndpoints } from '../../src/services/api/apiEndpoints';
import { secureStorage } from '../../src/services/storage/secureStorage';
import { logger } from '../../src/utils/logger';

const TAG = 'ProfileScreen';

/** Count of rows in user-owned domain tables (for the logout warning). */
const countLocalDomainRows = async (): Promise<number> => {
  const db = await getDatabase();
  const tables = [
    'tasks',
    'transactions',
    'budgets',
    'savings_targets',
    'savings_contributions',
  ];
  let total = 0;
  for (const table of tables) {
    const row = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${table};`
    );
    total += row?.count ?? 0;
  }
  return total;
};

/** Short human label for a conflict's entity snapshot, if available. */
const conflictLabel = (conflict: SyncConflictRecord): string => {
  const entityName = conflict.entity_type === 'task' ? 'Task' : 'Transaction';
  try {
    const snapshot = conflict.local_snapshot
      ? (JSON.parse(conflict.local_snapshot) as Record<string, unknown>)
      : null;
    if (snapshot) {
      if (conflict.entity_type === 'task' && snapshot.title) {
        return `${entityName}: ${String(snapshot.title)}`;
      }
      if (conflict.entity_type === 'transaction' && snapshot.category) {
        return `${entityName}: ${String(snapshot.category)}`;
      }
    }
  } catch {
    /* fall through to generic label */
  }
  return entityName;
};

const conflictReasonText = (reason: string): string => {
  switch (reason) {
    case 'stale_revision':
      return 'Edited on another device';
    case 'already_exists':
      return 'Already exists on the server';
    case 'not_found':
      return 'Deleted on another device';
    case 'forbidden':
      return 'Ownership conflict';
    default:
      return reason;
  }
};

export default function ProfileScreen() {
  const { colors, spacing, borderRadius, themeMode, setThemeMode } = useTheme();
  const { isInitialized, currentVersion } = useDatabase();
  const { user, logout, isDemoMode } = useAuthStore();
  const syncStatus = useSyncStore((s) => s.status);
  const pendingCount = useSyncStore((s) => s.pendingCount);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const conflicts = useConflictStore((s) => s.conflicts);
  const [isSyncing, setIsSyncing] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  useEffect(() => {
    void useConflictStore.getState().refresh();
  }, []);

  const handleSyncNow = useCallback(async () => {
    setIsSyncing(true);
    try {
      await syncNow();
      await useConflictStore.getState().refresh();
    } catch (err) {
      logger.warn(TAG, 'Manual sync failed', err);
    } finally {
      setIsSyncing(false);
    }
  }, []);

  const handleResolve = useCallback(
    async (
      conflict: SyncConflictRecord,
      resolution: 'keep_mine' | 'use_server' | 'dismissed'
    ) => {
      setResolvingId(conflict.id);
      try {
        await resolveSyncConflict(conflict.id, resolution);
        await useConflictStore.getState().refresh();
      } catch (err) {
        logger.error(TAG, `Failed to resolve conflict ${conflict.id}`, err);
      } finally {
        setResolvingId(null);
      }
    },
    []
  );

  const performLogout = useCallback(async () => {
    // Best-effort server-side revocation; local wipe proceeds regardless.
    try {
      const refreshToken = await secureStorage.getRefreshToken();
      await apiClient
        .post(ApiEndpoints.auth.logout, { refresh_token: refreshToken })
        .catch(() => {});
    } catch {
      /* offline or expired — local logout still proceeds */
    }
    try {
      await wipeLocalAccountData();
    } catch (err) {
      logger.error(TAG, 'Failed to wipe local data on logout', err);
    }
    await logout();
  }, [logout]);

  /**
   * D7 logout policy: never wipe silently. Always confirm, and state
   * exactly what will be lost — including the unsynced-change count.
   */
  const handleSignOut = useCallback(async () => {
    try {
      const db = await getDatabase();
      const outbox = new SyncOutboxRepository(db);
      const unsynced = await outbox.countUnsynced();
      const localRows = await countLocalDomainRows();

      if (unsynced === 0 && localRows === 0) {
        await performLogout();
        return;
      }

      const lossLine =
        unsynced > 0
          ? `${unsynced} unsynced change${unsynced === 1 ? '' : 's'} will be lost.\n\n`
          : '';
      Alert.alert(
        'Sign out',
        `${lossLine}All local LifePilot data (${localRows} item${localRows === 1 ? '' : 's'}) will be permanently removed from this device. This cannot be undone.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign out',
            style: 'destructive',
            onPress: () => void performLogout(),
          },
        ]
      );
    } catch (err) {
      logger.error(TAG, 'Failed to prepare logout', err);
      Alert.alert('Sign out', 'Could not inspect local data. Try again.');
    }
  }, [performLogout]);

  const themeOptions: {
    mode: ThemeMode;
    label: string;
    icon: React.ReactNode;
  }[] = [
    {
      mode: 'light',
      label: 'Light',
      icon: <Sun size={16} color={colors.textPrimary} />,
    },
    {
      mode: 'dark',
      label: 'Dark',
      icon: <Moon size={16} color={colors.textPrimary} />,
    },
    {
      mode: 'system',
      label: 'System',
      icon: <Smartphone size={16} color={colors.textPrimary} />,
    },
  ];

  return (
    <ScreenLayout
      scrollable
      contentContainerStyle={{ paddingBottom: spacing.xxl }}
    >
      <Header title="Profile" subtitle="Account & application settings" />

      {/* User Card */}
      <View
        style={{ paddingHorizontal: spacing.lg, marginVertical: spacing.md }}
      >
        <Card variant="elevated">
          <View style={styles.profileRow}>
            <View
              style={[
                styles.avatar,
                {
                  backgroundColor: colors.primary,
                  borderRadius: borderRadius.full,
                },
              ]}
            >
              <User size={30} color={colors.primaryContent} />
            </View>
            <View style={{ marginLeft: spacing.md, flex: 1 }}>
              <Text variant="h3" weight="bold">
                {user ? user.name : 'Pilot (Offline Mode)'}
              </Text>
              <Text variant="bodySm" color="secondary" style={{ marginTop: 2 }}>
                {user ? user.email : 'Local device profile'}
              </Text>
            </View>
            <Badge
              label={user && !isDemoMode ? 'Cloud' : 'Local'}
              variant={user && !isDemoMode ? 'success' : 'neutral'}
            />
          </View>
        </Card>
      </View>

      {/* Sync Status (Phase 3) — hidden in demo mode */}
      {user && !isDemoMode && (
        <Section title="Synchronization">
          <Card variant="default">
            <View style={styles.syncRow}>
              <View style={{ flex: 1 }}>
                <Text variant="body" weight="medium">
                  {syncStatus === 'syncing'
                    ? 'Syncing…'
                    : syncStatus === 'error'
                      ? 'Sync issue'
                      : 'Up to date'}
                </Text>
                <Text variant="caption" color="secondary">
                  {pendingCount > 0
                    ? `${pendingCount} unsynced change${pendingCount === 1 ? '' : 's'}`
                    : lastSyncedAt
                      ? `Last synced ${new Date(lastSyncedAt).toLocaleString()}`
                      : 'Not synced yet'}
                </Text>
              </View>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => void handleSyncNow()}
                disabled={isSyncing || syncStatus === 'syncing'}
                style={[
                  styles.syncButton,
                  {
                    borderColor: colors.border,
                    borderRadius: borderRadius.md,
                    paddingVertical: spacing.sm,
                    paddingHorizontal: spacing.md,
                    opacity: isSyncing || syncStatus === 'syncing' ? 0.5 : 1,
                  },
                ]}
              >
                {isSyncing || syncStatus === 'syncing' ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <RefreshCw size={16} color={colors.primary} />
                )}
                <Text
                  variant="bodySm"
                  color="primary"
                  weight="semiBold"
                  style={{ marginLeft: 6 }}
                >
                  Sync now
                </Text>
              </TouchableOpacity>
            </View>
          </Card>
        </Section>
      )}

      {/* Sync Conflicts (D3/D4) — explicit resolution only */}
      {conflicts.length > 0 && (
        <Section title="Sync Conflicts">
          <Card variant="default">
            {conflicts.map((conflict, index) => {
              const isResolvable =
                conflict.reason === 'stale_revision' ||
                conflict.reason === 'already_exists';
              return (
                <View
                  key={conflict.id}
                  style={[
                    index > 0 && {
                      borderTopColor: colors.borderSubtle,
                      borderTopWidth: 1,
                      paddingTop: spacing.md,
                      marginTop: spacing.md,
                    },
                  ]}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <AlertTriangle size={16} color={colors.warning} />
                    <View style={{ marginLeft: spacing.xs, flex: 1 }}>
                      <Text variant="bodySm" weight="semiBold">
                        {conflictLabel(conflict)}
                      </Text>
                      <Text variant="caption" color="secondary">
                        {conflictReasonText(conflict.reason)}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.conflictActions}>
                    {isResolvable ? (
                      <>
                        <TouchableOpacity
                          activeOpacity={0.7}
                          disabled={resolvingId === conflict.id}
                          onPress={() =>
                            void handleResolve(conflict, 'keep_mine')
                          }
                          style={[
                            styles.conflictButton,
                            {
                              borderColor: colors.primary,
                              borderRadius: borderRadius.sm,
                              paddingVertical: spacing.xs,
                              paddingHorizontal: spacing.sm,
                            },
                          ]}
                        >
                          <Text
                            variant="caption"
                            color="primary"
                            weight="semiBold"
                          >
                            Keep mine
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          activeOpacity={0.7}
                          disabled={resolvingId === conflict.id}
                          onPress={() =>
                            void handleResolve(conflict, 'use_server')
                          }
                          style={[
                            styles.conflictButton,
                            {
                              borderColor: colors.border,
                              borderRadius: borderRadius.sm,
                              paddingVertical: spacing.xs,
                              paddingHorizontal: spacing.sm,
                            },
                          ]}
                        >
                          <Text variant="caption" weight="semiBold">
                            Use server&apos;s
                          </Text>
                        </TouchableOpacity>
                      </>
                    ) : (
                      <TouchableOpacity
                        activeOpacity={0.7}
                        disabled={resolvingId === conflict.id}
                        onPress={() =>
                          void handleResolve(conflict, 'dismissed')
                        }
                        style={[
                          styles.conflictButton,
                          {
                            borderColor: colors.border,
                            borderRadius: borderRadius.sm,
                            paddingVertical: spacing.xs,
                            paddingHorizontal: spacing.sm,
                          },
                        ]}
                      >
                        <Text variant="caption" weight="semiBold">
                          Acknowledge
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })}
          </Card>
        </Section>
      )}

      {/* Appearance Section */}
      <Section title="Appearance">
        <Card variant="default">
          <Text
            variant="bodySm"
            color="secondary"
            style={{ marginBottom: spacing.sm }}
          >
            Interface Theme
          </Text>
          <View style={styles.themeSelectorRow}>
            {themeOptions.map((opt) => {
              const isSelected = themeMode === opt.mode;
              return (
                <TouchableOpacity
                  key={opt.mode}
                  activeOpacity={0.7}
                  onPress={() => setThemeMode(opt.mode)}
                  style={[
                    styles.themeButton,
                    {
                      borderColor: isSelected ? colors.primary : colors.border,
                      backgroundColor: isSelected
                        ? colors.surfaceSubtle
                        : 'transparent',
                      borderRadius: borderRadius.md,
                      paddingVertical: spacing.sm,
                      paddingHorizontal: spacing.md,
                    },
                  ]}
                >
                  {opt.icon}
                  <Text
                    variant="bodySm"
                    weight={isSelected ? 'semiBold' : 'regular'}
                    style={{
                      marginLeft: 6,
                      color: isSelected ? colors.primary : colors.textPrimary,
                    }}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </Card>
      </Section>

      {/* Storage & Database Diagnostics */}
      <Section title="Database & Storage">
        <Card variant="default">
          <View style={styles.diagnosticRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Database size={18} color={colors.primary} />
              <Text variant="body" style={{ marginLeft: spacing.sm }}>
                SQLite Local Engine
              </Text>
            </View>
            <Badge
              label={
                isInitialized ? `Active (v${currentVersion})` : 'Initializing'
              }
              variant={isInitialized ? 'success' : 'warning'}
            />
          </View>

          <View
            style={[
              styles.diagnosticRow,
              {
                borderTopColor: colors.borderSubtle,
                borderTopWidth: 1,
                paddingTop: spacing.md,
                marginTop: spacing.md,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <ShieldCheck size={18} color={colors.primary} />
              <Text variant="body" style={{ marginLeft: spacing.sm }}>
                Credential Vault
              </Text>
            </View>
            <Badge label="Expo SecureStore" variant="info" />
          </View>
        </Card>
      </Section>

      {/* About Application */}
      <Section title="Application">
        <Card variant="subtle">
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Info size={18} color={colors.textSecondary} />
            <View style={{ marginLeft: spacing.sm, flex: 1 }}>
              <Text variant="bodySm" weight="medium">
                LifePilot Mobile
              </Text>
              <Text variant="caption" color="secondary">
                Version 0.1.0 • React Native & Expo Architecture Foundation
              </Text>
            </View>
          </View>

          {user && (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => void handleSignOut()}
              style={[
                styles.logoutButton,
                {
                  borderTopColor: colors.borderSubtle,
                  borderTopWidth: 1,
                  marginTop: spacing.md,
                  paddingTop: spacing.md,
                },
              ]}
            >
              <LogOut size={16} color={colors.danger} />
              <Text
                variant="bodySm"
                color="danger"
                weight="medium"
                style={{ marginLeft: spacing.xs }}
              >
                Sign Out
              </Text>
            </TouchableOpacity>
          )}
        </Card>
      </Section>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  syncButton: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  conflictActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  conflictButton: {
    borderWidth: 1,
    alignItems: 'center',
  },
  themeSelectorRow: {
    flexDirection: 'row',
    gap: 8,
  },
  themeButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  diagnosticRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  logoutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
