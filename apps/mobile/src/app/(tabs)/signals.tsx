import { SignalStatus } from '@quant-os/shared-types';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { Platform } from 'react-native';

import { OfflineBanner } from '../../components/offline-banner';
import { SignalCard } from '../../components/signal-card';
import { useSignals, useUpdateSignalStatus, useRecordSignalNotTaken } from '../../hooks/use-signals';
import { useRole } from '../../hooks/use-role';
import { post } from '../../lib/api';
import { registerForPushNotifications } from '../../lib/notifications';
import { useSocketContext } from '../../providers/socket-provider';
import { Colors, Spacing } from '../../theme';

// ─── Filter tabs ─────────────────────────────────────────────────────────────

type FilterKey = 'All' | 'Pending' | 'Active' | 'Closed';

const FILTERS: FilterKey[] = ['All', 'Pending', 'Active', 'Closed'];

const FILTER_STATUS_MAP: Record<FilterKey, SignalStatus | undefined> = {
  All: undefined,
  Pending: SignalStatus.PendingReview,
  Active: SignalStatus.Executed,
  Closed: SignalStatus.ClosedWin,
};

// ─── Screen ──────────────────────────────────────────────────────────────────

export default function SignalsScreen() {
  const router = useRouter();
  const { connected } = useSocketContext();
  const { isViewer } = useRole();
  const [activeFilter, setActiveFilter] = useState<FilterKey>('All');
  const [refreshing, setRefreshing] = useState(false);

  // Register push token on mount and POST to API
  useEffect(() => {
    async function registerToken() {
      try {
        const token = await registerForPushNotifications();
        if (!token) return;

        const appVersion =
          Constants.expoConfig?.version ??
          '1.0.0';

        await post('/devices/register', {
          token,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
          app_version: appVersion,
        });
      } catch (err) {
        // Non-critical — never block the signals screen
        // eslint-disable-next-line no-console
        console.warn('[SignalsScreen] Failed to register push token:', err);
      }
    }

    void registerToken();
  }, []);

  const { data, isLoading, isError, refetch } = useSignals({
    status: FILTER_STATUS_MAP[activeFilter],
    limit: 50,
  });

  const updateStatus = useUpdateSignalStatus();
  const recordNotTaken = useRecordSignalNotTaken();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  // Viewers don't get swipe-to-approve — pass undefined handlers
  const handleApprove = useCallback(
    (id: string) => {
      if (isViewer) return;
      updateStatus.mutate({ id, status: SignalStatus.Approved });
    },
    [updateStatus, isViewer]
  );

  const handleSkip = useCallback(
    (id: string) => {
      if (isViewer) return;
      recordNotTaken.mutate({ id, reason: 'chose_skip' });
    },
    [recordNotTaken, isViewer]
  );

  const signals = data?.items ?? [];

  return (
    <View style={styles.container}>
      {!connected && <OfflineBanner onRetry={() => void refetch()} />}

      {/* Filter row */}
      <View style={styles.filterRow}>
        {FILTERS.map((filter) => (
          <TouchableOpacity
            key={filter}
            onPress={() => setActiveFilter(filter)}
            style={[
              styles.filterChip,
              activeFilter === filter && styles.filterChipActive,
            ]}
          >
            <Text
              style={[
                styles.filterText,
                activeFilter === filter && styles.filterTextActive,
              ]}
            >
              {filter}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Content */}
      {isLoading && !refreshing ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Colors.accentBlue} size="large" />
        </View>
      ) : isError ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>Failed to load signals</Text>
          <TouchableOpacity onPress={() => void refetch()} style={styles.retryButton}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : signals.length === 0 ? (
        <View style={styles.centered}>
          <Text style={styles.emptyText}>No signals found</Text>
        </View>
      ) : (
        <FlatList
          data={signals}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void onRefresh()}
              tintColor={Colors.accentBlue}
              colors={[Colors.accentBlue]}
            />
          }
          renderItem={({ item }) => (
            <SignalCard
              signal={item}
              onPress={() => router.push(`/signal/${item.id}`)}
              // Viewers: no swipe actions — pass undefined so SignalCard omits them
              onApprove={isViewer ? undefined : () => handleApprove(item.id)}
              onSkip={isViewer ? undefined : () => handleSkip(item.id)}
            />
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  filterRow: {
    flexDirection: 'row',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    gap: Spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDefault,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
  },
  filterChipActive: {
    backgroundColor: Colors.accentBlue,
    borderColor: Colors.accentBlue,
  },
  filterText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  filterTextActive: {
    color: '#fff',
  },
  list: {
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xxl,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: Spacing.md,
  },
  errorText: {
    color: Colors.accentOrange,
    fontSize: 15,
  },
  emptyText: {
    color: Colors.textSecondary,
    fontSize: 15,
  },
  retryButton: {
    backgroundColor: Colors.bgElevated,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
  },
  retryText: {
    color: Colors.textPrimary,
    fontWeight: '600',
  },
});
