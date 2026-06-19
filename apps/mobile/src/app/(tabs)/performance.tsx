import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import {
  useSignalStats,
  useSessionStats,
  usePairStats,
  PeriodDays,
} from '../../hooks/use-performance';
import { useStrategies, useStrategyInsights } from '../../hooks/use-strategies';
import { Colors, Radius, Spacing } from '../../theme';

// ─── Period selector ──────────────────────────────────────────────────────────

const PERIODS: { label: string; value: PeriodDays }[] = [
  { label: '7D', value: 7 },
  { label: '30D', value: 30 },
  { label: '90D', value: 90 },
];

function PeriodSelector({
  selected,
  onChange,
}: {
  selected: PeriodDays;
  onChange: (v: PeriodDays) => void;
}) {
  return (
    <View style={styles.periodRow}>
      {PERIODS.map((p) => (
        <TouchableOpacity
          key={p.value}
          onPress={() => onChange(p.value)}
          style={[styles.periodChip, selected === p.value && styles.periodChipActive]}
        >
          <Text
            style={[styles.periodText, selected === p.value && styles.periodTextActive]}
          >
            {p.label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// ─── Summary card (2x2 grid item) ────────────────────────────────────────────

function SummaryCard({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <View style={styles.summaryCard}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={[styles.summaryValue, color ? { color } : {}]}>{value}</Text>
    </View>
  );
}

// ─── Section header ───────────────────────────────────────────────────────────

function SectionHeader({ title }: { title: string }) {
  return <Text style={styles.sectionHeader}>{title}</Text>;
}

// ─── Stat row ─────────────────────────────────────────────────────────────────

function StatRow({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <View style={styles.statRow}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, color ? { color } : {}]}>{value}</Text>
    </View>
  );
}

// ─── Session row ──────────────────────────────────────────────────────────────

function SessionRow({
  session,
  winRate,
  count,
}: {
  session: string;
  winRate: number;
  count: number;
}) {
  const pct = Math.round(winRate * 100);
  const color =
    pct >= 60 ? Colors.accentGreen : pct >= 40 ? Colors.accentYellow : Colors.accentOrange;

  return (
    <View style={styles.sessionRow}>
      <Text style={styles.sessionName}>{session.charAt(0).toUpperCase() + session.slice(1)}</Text>
      <View style={styles.sessionRight}>
        <Text style={styles.sessionCount}>{count} signals</Text>
        <Text style={[styles.sessionWR, { color }]}>{pct}% WR</Text>
      </View>
    </View>
  );
}

// ─── Pair row ─────────────────────────────────────────────────────────────────

function PairRow({
  pair,
  winRate,
  count,
}: {
  pair: string;
  winRate: number;
  count: number;
}) {
  const pct = Math.round(winRate * 100);
  const color =
    pct >= 60 ? Colors.accentGreen : pct >= 40 ? Colors.accentYellow : Colors.accentOrange;

  return (
    <View style={styles.pairRow}>
      <Text style={styles.pairName}>{pair}</Text>
      <View style={styles.pairRight}>
        <Text style={styles.pairCount}>{count}</Text>
        <Text style={[styles.pairWR, { color }]}>{pct}%</Text>
      </View>
    </View>
  );
}

// ─── Screen ──────────────────────────────────────────────────────────────────

export default function PerformanceScreen() {
  const [period, setPeriod] = useState<PeriodDays>(30);
  const [refreshing, setRefreshing] = useState(false);

  const {
    data: stats,
    isLoading: statsLoading,
    isError: statsError,
    refetch: refetchStats,
  } = useSignalStats(period);

  const {
    data: sessions,
    isLoading: sessionsLoading,
    refetch: refetchSessions,
  } = useSessionStats(period);

  const {
    data: pairs,
    isLoading: pairsLoading,
    refetch: refetchPairs,
  } = usePairStats(period);

  // AI Insights loading logic based on first strategy in list
  const { data: strategiesRes, isLoading: strategiesLoading } = useStrategies();
  const firstStrategyId = strategiesRes?.items?.[0]?.id ?? '';
  
  const {
    data: insights,
    isLoading: insightsLoading,
    refetch: refetchInsights,
  } = useStrategyInsights(firstStrategyId);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      refetchStats(),
      refetchSessions(),
      refetchPairs(),
      firstStrategyId ? refetchInsights() : Promise.resolve(),
    ]);
    setRefreshing(false);
  }, [refetchStats, refetchSessions, refetchPairs, firstStrategyId, refetchInsights]);

  const isLoading = statsLoading || sessionsLoading || pairsLoading || strategiesLoading;

  if (isLoading && !refreshing) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={Colors.accentBlue} size="large" />
      </View>
    );
  }

  if (statsError || !stats) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>Failed to load performance data</Text>
        <TouchableOpacity onPress={() => void onRefresh()} style={styles.retryButton}>
          <Text style={styles.retryText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Top 5 pairs by win rate (min 2 signals)
  const topPairs = [...(pairs ?? [])]
    .filter((p) => p.count >= 2)
    .sort((a, b) => b.win_rate - a.win_rate)
    .slice(0, 5);

  const winRatePct = Math.round(stats.win_rate * 100);
  const rCapturePct = Math.round((stats.r_capture_rate ?? 0) * 100);
  const earlyExitAccPct = Math.round((stats.early_exit_accuracy ?? 0) * 100);
  const skipAccPct = Math.round((stats.skip_accuracy ?? 0) * 100);
  const missedR = (stats.missed_r_per_trade ?? 0).toFixed(2);

  // Helper to determine severity color
  const getSeverityStyle = (severity: 'low' | 'medium' | 'high') => {
    switch (severity) {
      case 'high':
        return {
          pill: { backgroundColor: `${Colors.accentOrange}22` },
          text: { color: Colors.accentOrange },
        };
      case 'medium':
        return {
          pill: { backgroundColor: `${Colors.accentYellow}22` },
          text: { color: Colors.accentYellow },
        };
      default:
        return {
          pill: { backgroundColor: `${Colors.textSecondary}22` },
          text: { color: Colors.textSecondary },
        };
    }
  };

  // Helper to get category icons
  const getCategoryIcon = (category: string) => {
    switch (category?.toLowerCase()) {
      case 'news':
        return { name: 'newspaper-outline' as const, color: Colors.accentYellow };
      case 'session':
        return { name: 'time-outline' as const, color: Colors.accentBlue };
      case 'asset':
        return { name: 'cash-outline' as const, color: Colors.accentGreen };
      default:
        return { name: 'analytics-outline' as const, color: Colors.textSecondary };
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void onRefresh()}
          tintColor={Colors.accentBlue}
          colors={[Colors.accentBlue]}
        />
      }
    >
      {/* Period selector */}
      <PeriodSelector selected={period} onChange={setPeriod} />

      {/* ── Section 1: Summary Cards (2x2 grid) ── */}
      <SectionHeader title="Summary" />
      <View style={styles.summaryGrid}>
        <SummaryCard
          label="Win Rate"
          value={`${winRatePct}%`}
          color={
            winRatePct >= 60
              ? Colors.accentGreen
              : winRatePct >= 40
              ? Colors.accentYellow
              : Colors.accentOrange
          }
        />
        <SummaryCard
          label="Total Signals"
          value={String(stats.total ?? 0)}
        />
        <SummaryCard
          label="Avg Planned RR"
          value={`${(stats.avg_planned_rr ?? 0).toFixed(2)}R`}
        />
        <SummaryCard
          label="R-Capture Rate"
          value={`${rCapturePct}%`}
          color={
            rCapturePct >= 70
              ? Colors.accentGreen
              : rCapturePct >= 40
              ? Colors.accentYellow
              : Colors.accentOrange
          }
        />
      </View>

      {/* ── Section 1.5: AI Operational Insights ── */}
      <SectionHeader title="AI Operational Insights" />
      {insightsLoading && !refreshing ? (
        <ActivityIndicator color={Colors.accentBlue} style={{ marginVertical: Spacing.md }} />
      ) : !insights || insights.length === 0 ? (
        <View style={styles.emptyInsightsCard}>
          <Ionicons name="shield-checkmark-outline" size={24} color={Colors.accentGreen} />
          <Text style={styles.emptyInsightsText}>
            System integrity verified. AI has detected no behavioral anomalies or performance deviations.
          </Text>
        </View>
      ) : (
        insights.slice(0, 3).map((insight) => {
          const sev = getSeverityStyle(insight.severity);
          const icon = getCategoryIcon(insight.category);
          return (
            <View key={insight.id} style={styles.insightCard}>
              <View style={styles.insightRow}>
                <View style={[styles.insightIconBox, { backgroundColor: `${icon.color}15` }]}>
                  <Ionicons name={icon.name} size={16} color={icon.color} />
                </View>
                <View style={styles.insightContent}>
                  <View style={styles.insightHeader}>
                    <Text style={styles.insightTitle} numberOfLines={1}>{insight.title}</Text>
                    <View style={[styles.severityPill, sev.pill]}>
                      <Text style={[styles.severityText, sev.text]}>{insight.severity}</Text>
                    </View>
                  </View>
                  <Text style={styles.insightDetail}>{insight.detail}</Text>
                </View>
              </View>
              
              {insight.action_recommended && (
                <View style={styles.recommendationBox}>
                  <Ionicons name="bulb" size={14} color={Colors.accentBlue} />
                  <Text style={styles.recommendationText}>
                    Rec: {insight.action_recommended}
                  </Text>
                </View>
              )}
            </View>
          );
        })
      )}

      {/* ── Section 2: Behavioral Stats ── */}

      <SectionHeader title="Behavioral Stats" />
      <View style={styles.card}>
        <StatRow
          label="Early Exit Accuracy"
          value={`${earlyExitAccPct}% of exits were correct`}
          color={earlyExitAccPct >= 60 ? Colors.accentGreen : Colors.accentYellow}
        />
        <StatRow
          label="Skip Accuracy"
          value={`${skipAccPct}% of skips were correct`}
          color={skipAccPct >= 60 ? Colors.accentGreen : Colors.accentYellow}
        />
        <StatRow
          label="Missed R / Trade"
          value={`${missedR}R left on table avg`}
          color={
            parseFloat(missedR) <= 0.3
              ? Colors.accentGreen
              : parseFloat(missedR) <= 0.7
              ? Colors.accentYellow
              : Colors.accentOrange
          }
        />
      </View>

      {/* ── Section 3: Session Performance ── */}
      <SectionHeader title="Session Performance" />
      <View style={styles.card}>
        {sessions && sessions.length > 0 ? (
          sessions.map((s) => (
            <SessionRow
              key={s.session}
              session={s.session}
              winRate={s.win_rate}
              count={s.count}
            />
          ))
        ) : (
          <Text style={styles.emptyText}>No session data for this period</Text>
        )}
      </View>

      {/* ── Section 4: Top Performing Pairs ── */}
      <SectionHeader title="Top Pairs" />
      <View style={styles.card}>
        {/* Table header */}
        <View style={styles.pairTableHeader}>
          <Text style={styles.pairTableHeaderText}>Pair</Text>
          <View style={styles.pairRight}>
            <Text style={styles.pairTableHeaderText}>Signals</Text>
            <Text style={styles.pairTableHeaderText}>WR</Text>
          </View>
        </View>
        {topPairs.length > 0 ? (
          topPairs.map((p) => (
            <PairRow key={p.pair} pair={p.pair} winRate={p.win_rate} count={p.count} />
          ))
        ) : (
          <Text style={styles.emptyText}>Not enough data yet</Text>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  content: {
    padding: Spacing.lg,
    paddingBottom: Spacing.xxl,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: Spacing.md,
    backgroundColor: Colors.bgBase,
  },
  errorText: {
    color: Colors.accentOrange,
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
  // Period selector
  periodRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginBottom: Spacing.lg,
  },
  periodChip: {
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
  },
  periodChipActive: {
    backgroundColor: Colors.accentBlue,
    borderColor: Colors.accentBlue,
  },
  periodText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  periodTextActive: {
    color: '#fff',
  },
  // Section header
  sectionHeader: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: Spacing.sm,
    marginTop: Spacing.md,
  },
  // Summary grid
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  summaryCard: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
    gap: 6,
  },
  summaryLabel: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  summaryValue: {
    color: Colors.textPrimary,
    fontSize: 22,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  // Generic card
  card: {
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
    gap: 2,
  },
  // Stat row
  statRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDefault,
  },
  statLabel: {
    color: Colors.textSecondary,
    fontSize: 13,
    flex: 1,
  },
  statValue: {
    color: Colors.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'right',
    maxWidth: '55%',
  },
  // Session row
  sessionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDefault,
  },
  sessionName: {
    color: Colors.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  sessionRight: {
    flexDirection: 'row',
    gap: Spacing.md,
    alignItems: 'center',
  },
  sessionCount: {
    color: Colors.textSecondary,
    fontSize: 12,
  },
  sessionWR: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    minWidth: 48,
    textAlign: 'right',
  },
  // Pair table
  pairTableHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDefault,
    marginBottom: 2,
  },
  pairTableHeaderText: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  pairRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDefault,
  },
  pairName: {
    color: Colors.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pairRight: {
    flexDirection: 'row',
    gap: Spacing.lg,
    alignItems: 'center',
  },
  pairCount: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
    minWidth: 32,
    textAlign: 'right',
  },
  pairWR: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    minWidth: 40,
    textAlign: 'right',
  },
  emptyText: {
    color: Colors.textSecondary,
    fontSize: 13,
    paddingVertical: Spacing.md,
    textAlign: 'center',
  },
  
  // AI Insights
  emptyInsightsCard: {
    backgroundColor: '#121820',
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    marginBottom: Spacing.md,
  },
  emptyInsightsText: {
    color: Colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    flex: 1,
  },
  insightCard: {
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
    marginBottom: Spacing.md,
    gap: Spacing.xs,
  },
  insightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  insightIconBox: {
    width: 28,
    height: 28,
    borderRadius: Radius.sm,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 2,
  },
  insightContent: {
    flex: 1,
    gap: 2,
  },
  insightHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  insightTitle: {
    color: Colors.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
    marginRight: Spacing.sm,
  },
  severityPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.sm,
  },
  severityText: {
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  insightDetail: {
    color: Colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 2,
  },
  recommendationBox: {
    backgroundColor: `${Colors.accentBlue}11`,
    borderWidth: 1,
    borderColor: `${Colors.accentBlue}33`,
    borderRadius: Radius.sm,
    padding: Spacing.sm,
    marginTop: Spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  recommendationText: {
    color: Colors.accentBlue,
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
});

