import { Strategy, StrategyStatus } from '@quant-os/shared-types';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import React, { useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  ScrollView,
} from 'react-native';

import { BottomSheet } from '../../components/bottom-sheet';
import { StatusBadge } from '../../components/status-badge';
import { useStrategyInsights, useDismissInsight } from '../../hooks/use-ai-insights';
import { useStrategies, useStrategyHealth } from '../../hooks/use-strategies';
import { Colors, Radius, Spacing } from '../../theme';

// ─── Health score badge ───────────────────────────────────────────────────────

function HealthBadge({ score }: { score: number }) {
  const pct = Math.round(score * 100);
  const color = pct >= 70 ? Colors.accentGreen : pct >= 40 ? Colors.accentYellow : Colors.accentOrange;
  return (
    <View style={[healthBadgeStyles.badge, { backgroundColor: `${color}22`, borderColor: `${color}55` }]}>
      <Text style={[healthBadgeStyles.text, { color }]}>{pct}</Text>
    </View>
  );
}

const healthBadgeStyles = StyleSheet.create({
  badge: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
  text: { fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
});

// ─── Strategy row ─────────────────────────────────────────────────────────────

function StrategyRow({ strategy, onPress }: { strategy: Strategy; onPress: () => void }) {
  const isDegrading = strategy.status === StrategyStatus.Degrading;
  const { data: health } = useStrategyHealth(strategy.id);

  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      style={[styles.row, isDegrading && styles.rowDegrading]}
    >
      <View style={styles.rowHeader}>
        <View style={styles.rowLeft}>
          {health && <HealthBadge score={health.health_score} />}
          <View style={styles.rowInfo}>
            <Text style={styles.strategyName} numberOfLines={1}>{strategy.name}</Text>
            <Text style={styles.metaText}>v{strategy.version} · {strategy.asset_classes.join(', ')}</Text>
          </View>
        </View>
        <View style={styles.rowRight}>
          <StatusBadge status={strategy.status} size="sm" />
          {isDegrading && <View style={styles.degradingDot} />}
        </View>
      </View>
    </TouchableOpacity>
  );
}

// ─── Strategy detail modal ────────────────────────────────────────────────────

function StatCell({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={detailStyles.statCell}>
      <Text style={detailStyles.statLabel}>{label}</Text>
      <Text style={[detailStyles.statValue, color ? { color } : {}]}>{value}</Text>
    </View>
  );
}

interface InsightRowProps {
  insight: { id: string; severity: string; title: string; strategy_id: string };
  onDismiss: () => void;
}

function InsightRow({ insight, onDismiss }: InsightRowProps) {
  const severityColor =
    insight.severity === 'critical'
      ? Colors.accentOrange
      : insight.severity === 'warning'
      ? Colors.accentYellow
      : Colors.accentBlue;

  return (
    <View style={detailStyles.insightRow}>
      <View style={[detailStyles.severityDot, { backgroundColor: severityColor }]} />
      <Text style={detailStyles.insightTitle} numberOfLines={2}>{insight.title}</Text>
      <TouchableOpacity onPress={onDismiss} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
        <Text style={detailStyles.dismissText}>✕</Text>
      </TouchableOpacity>
    </View>
  );
}

interface StrategyDetailModalProps {
  strategy: Strategy;
  visible: boolean;
  onClose: () => void;
  webDashboardUrl?: string;
}

function StrategyDetailModal({ strategy, visible, onClose, webDashboardUrl }: StrategyDetailModalProps) {
  const { data: health } = useStrategyHealth(strategy.id);
  const { data: insights } = useStrategyInsights(strategy.id);
  const dismissInsight = useDismissInsight();

  const healthScore = health ? Math.round(health.health_score * 100) : null;
  const healthColor =
    healthScore == null
      ? Colors.textSecondary
      : healthScore >= 70
      ? Colors.accentGreen
      : healthScore >= 40
      ? Colors.accentYellow
      : Colors.accentOrange;

  const topInsights = (insights ?? []).filter((i) => !i.is_dismissed).slice(0, 3);

  const handleViewFullInsights = () => {
    const url = webDashboardUrl ?? `http://localhost:3000/strategies/${strategy.id}`;
    void Linking.openURL(url);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title={strategy.name} snapHeight={0.85} scrollable>
      {/* Status + version */}
      <View style={detailStyles.headerRow}>
        <StatusBadge status={strategy.status} />
        <Text style={detailStyles.version}>v{strategy.version}</Text>
      </View>

      {/* Health score */}
      {health && (
        <View style={detailStyles.healthSection}>
          <Text style={detailStyles.sectionLabel}>Health Score</Text>
          <View style={detailStyles.healthRow}>
            <Text style={[detailStyles.healthScore, { color: healthColor }]}>{healthScore}</Text>
            <View style={detailStyles.healthBarContainer}>
              <View style={[detailStyles.healthBarFill, { width: `${healthScore ?? 0}%`, backgroundColor: healthColor }]} />
            </View>
          </View>
          {health.is_degrading && (
            <View style={detailStyles.degradingBanner}>
              <Text style={detailStyles.degradingText}>⚠ Strategy is degrading — review recommended</Text>
            </View>
          )}
        </View>
      )}

      {/* Key metrics */}
      {health && (
        <>
          <Text style={detailStyles.sectionLabel}>Key Metrics</Text>
          <View style={detailStyles.statsGrid}>
            <StatCell
              label="Win Rate"
              value={`${Math.round(health.win_rate * 100)}%`}
              color={health.win_rate >= 0.5 ? Colors.accentGreen : Colors.accentOrange}
            />
            <StatCell
              label="R-Capture"
              value={`${Math.round(health.r_capture_rate * 100)}%`}
            />
            <StatCell
              label="Profit Factor"
              value={health.profit_factor.toFixed(2)}
              color={health.profit_factor >= 1.5 ? Colors.accentGreen : Colors.accentYellow}
            />
            <StatCell
              label="Avg RR"
              value={health.avg_actual_rr.toFixed(2)}
            />
          </View>
        </>
      )}

      {/* AI Insights */}
      {topInsights.length > 0 && (
        <>
          <Text style={[detailStyles.sectionLabel, { marginTop: Spacing.md }]}>AI Insights</Text>
          <View style={detailStyles.insightsCard}>
            {topInsights.map((insight) => (
              <InsightRow
                key={insight.id}
                insight={insight}
                onDismiss={() =>
                  dismissInsight.mutate({ insightId: insight.id, strategyId: strategy.id })
                }
              />
            ))}
          </View>
          <TouchableOpacity onPress={handleViewFullInsights} style={detailStyles.viewFullBtn}>
            <Text style={detailStyles.viewFullText}>View Full Insights →</Text>
          </TouchableOpacity>
        </>
      )}

      {/* Pairs */}
      {strategy.supported_pairs.length > 0 && (
        <>
          <Text style={[detailStyles.sectionLabel, { marginTop: Spacing.md }]}>Supported Pairs</Text>
          <View style={detailStyles.pairsWrap}>
            {strategy.supported_pairs.map((pair) => (
              <View key={pair} style={detailStyles.pairChip}>
                <Text style={detailStyles.pairChipText}>{pair}</Text>
              </View>
            ))}
          </View>
        </>
      )}
    </BottomSheet>
  );
}

const detailStyles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, marginBottom: Spacing.md },
  version: { color: Colors.textSecondary, fontSize: 12 },
  healthSection: { marginBottom: Spacing.md },
  sectionLabel: { color: Colors.textSecondary, fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: Spacing.sm },
  healthRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginBottom: Spacing.sm },
  healthScore: { fontSize: 32, fontWeight: '800', fontVariant: ['tabular-nums'], minWidth: 52 },
  healthBarContainer: { flex: 1, height: 6, backgroundColor: Colors.bgElevated, borderRadius: 3, overflow: 'hidden' },
  healthBarFill: { height: '100%', borderRadius: 3 },
  degradingBanner: { backgroundColor: `${Colors.accentOrange}22`, borderRadius: Radius.md, padding: Spacing.sm, borderWidth: 1, borderColor: `${Colors.accentOrange}44` },
  degradingText: { color: Colors.accentOrange, fontSize: 13, fontWeight: '600', textAlign: 'center' },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, marginBottom: Spacing.md },
  statCell: { flex: 1, minWidth: '45%', backgroundColor: Colors.bgElevated, borderRadius: Radius.md, padding: Spacing.md, gap: 4, borderWidth: 1, borderColor: Colors.borderDefault },
  statLabel: { color: Colors.textSecondary, fontSize: 10, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  statValue: { color: Colors.textPrimary, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
  insightsCard: { backgroundColor: Colors.bgElevated, borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.borderDefault, overflow: 'hidden' },
  insightRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.md, borderBottomWidth: 1, borderBottomColor: Colors.borderDefault },
  severityDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  insightTitle: { flex: 1, color: Colors.textPrimary, fontSize: 13, fontWeight: '600' },
  dismissText: { color: Colors.textSecondary, fontSize: 14, fontWeight: '600' },
  viewFullBtn: { paddingVertical: Spacing.sm, alignItems: 'center', marginTop: Spacing.sm },
  viewFullText: { color: Colors.accentBlue, fontSize: 13, fontWeight: '600' },
  pairsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  pairChip: { backgroundColor: Colors.bgElevated, borderRadius: Radius.sm, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: Colors.borderDefault },
  pairChipText: { color: Colors.textPrimary, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
});

// ─── Screen ──────────────────────────────────────────────────────────────────

export default function StrategiesScreen() {
  const { data, isLoading, isError, refetch, isFetching } = useStrategies();
  const [selectedStrategy, setSelectedStrategy] = useState<Strategy | null>(null);

  const strategies = data?.items ?? [];

  if (isLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={Colors.accentBlue} size="large" />
      </View>
    );
  }

  if (isError) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>Failed to load strategies</Text>
        <TouchableOpacity onPress={() => void refetch()} style={styles.retryButton}>
          <Text style={styles.retryText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <>
      <FlatList
        data={strategies}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        style={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={isFetching && !isLoading}
            onRefresh={() => void refetch()}
            tintColor={Colors.accentBlue}
            colors={[Colors.accentBlue]}
          />
        }
        ListEmptyComponent={
          <View style={styles.centered}>
            <Text style={styles.emptyText}>No strategies found</Text>
          </View>
        }
        renderItem={({ item }) => (
          <StrategyRow
            strategy={item}
            onPress={() => {
              void Haptics.selectionAsync();
              setSelectedStrategy(item);
            }}
          />
        )}
      />

      {selectedStrategy && (
        <StrategyDetailModal
          strategy={selectedStrategy}
          visible={!!selectedStrategy}
          onClose={() => setSelectedStrategy(null)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bgBase },
  list: { padding: Spacing.lg, gap: Spacing.sm, paddingBottom: Spacing.xxl },
  row: {
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
  },
  rowDegrading: { borderColor: `${Colors.accentOrange}55` },
  rowHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flex: 1 },
  rowInfo: { flex: 1 },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  strategyName: { color: Colors.textPrimary, fontSize: 15, fontWeight: '700' },
  metaText: { color: Colors.textSecondary, fontSize: 12, marginTop: 2 },
  degradingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.accentOrange },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: Spacing.md, paddingTop: 80 },
  errorText: { color: Colors.accentOrange, fontSize: 15 },
  emptyText: { color: Colors.textSecondary, fontSize: 15 },
  retryButton: { backgroundColor: Colors.bgElevated, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm, borderRadius: 8, borderWidth: 1, borderColor: Colors.borderDefault },
  retryText: { color: Colors.textPrimary, fontWeight: '600' },
});
