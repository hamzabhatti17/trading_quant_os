import { useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';

import { StatusBadge } from '../../components/status-badge';
import { useStrategy, useStrategyHealth } from '../../hooks/use-strategies';
import { Colors, Radius, Spacing } from '../../theme';

function StatCell({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={statStyles.cell}>
      <Text style={statStyles.label}>{label}</Text>
      <Text style={[statStyles.value, color ? { color } : {}]}>{value}</Text>
    </View>
  );
}

const statStyles = StyleSheet.create({
  cell: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    padding: Spacing.sm,
  },
  label: {
    color: Colors.textSecondary,
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  value: {
    color: Colors.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});

function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={sectionStyles.card}>
      <Text style={sectionStyles.title}>{title}</Text>
      {children}
    </View>
  );
}

const sectionStyles = StyleSheet.create({
  card: {
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
    marginBottom: Spacing.md,
  },
  title: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: Spacing.md,
  },
});

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={infoStyles.row}>
      <Text style={infoStyles.label}>{label}</Text>
      <Text style={infoStyles.value}>{value}</Text>
    </View>
  );
}

const infoStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDefault,
  },
  label: {
    color: Colors.textSecondary,
    fontSize: 13,
  },
  value: {
    color: Colors.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    maxWidth: '60%',
    textAlign: 'right',
  },
});

export default function StrategyDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const { data: strategy, isLoading, isError } = useStrategy(id ?? '');
  const { data: health } = useStrategyHealth(id ?? '');

  if (isLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={Colors.accentBlue} size="large" />
      </View>
    );
  }

  if (isError || !strategy) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>Strategy not found</Text>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Text style={styles.backButtonText}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const healthScore = health ? Math.round(health.health_score * 100) : null;
  const healthColor =
    healthScore == null
      ? Colors.textSecondary
      : healthScore >= 70
      ? Colors.accentGreen
      : healthScore >= 40
      ? Colors.accentYellow
      : Colors.accentOrange;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.name} numberOfLines={2}>{strategy.name}</Text>
          <Text style={styles.version}>v{strategy.version}</Text>
        </View>
        <StatusBadge status={strategy.status} />
      </View>

      {strategy.description ? (
        <Text style={styles.description}>{strategy.description}</Text>
      ) : null}

      {/* Health score */}
      {health && (
        <SectionCard title="Health Score">
          <View style={styles.healthRow}>
            <Text style={[styles.healthScore, { color: healthColor }]}>
              {healthScore}%
            </Text>
            <View style={styles.healthBarContainer}>
              <View
                style={[
                  styles.healthBarFill,
                  { width: `${healthScore ?? 0}%`, backgroundColor: healthColor },
                ]}
              />
            </View>
          </View>

          <View style={styles.statsGrid}>
            <StatCell
              label="Win Rate"
              value={`${Math.round(health.win_rate * 100)}%`}
              color={health.win_rate >= 0.5 ? Colors.accentGreen : Colors.accentOrange}
            />
            <StatCell
              label="Profit Factor"
              value={health.profit_factor.toFixed(2)}
              color={health.profit_factor >= 1.5 ? Colors.accentGreen : Colors.accentYellow}
            />
            <StatCell
              label="R Capture"
              value={`${Math.round(health.r_capture_rate * 100)}%`}
            />
            <StatCell
              label="Avg RR"
              value={health.avg_actual_rr.toFixed(2)}
            />
          </View>

          {health.is_degrading && (
            <View style={styles.degradingBanner}>
              <Text style={styles.degradingText}>⚠ Strategy is degrading — review recommended</Text>
            </View>
          )}
        </SectionCard>
      )}

      {/* Configuration */}
      <SectionCard title="Configuration">
        <InfoRow label="Asset Classes" value={strategy.asset_classes.join(', ')} />
        <InfoRow label="Min RR" value={strategy.min_rr_to_generate.toString()} />
        <InfoRow label="Preferred RR" value={strategy.preferred_rr.toString()} />
        <InfoRow label="Min Win Rate" value={`${Math.round(strategy.min_winrate * 100)}%`} />
        <InfoRow label="Min Profit Factor" value={strategy.min_profit_factor.toString()} />
        <InfoRow label="Max Drawdown" value={`${Math.round(strategy.max_drawdown * 100)}%`} />
        <InfoRow label="Signal Expiry" value={`${strategy.signal_expiry_minutes} min`} />
        <InfoRow label="Early Exit" value={strategy.early_exit_allowed ? 'Allowed' : 'Not allowed'} />
      </SectionCard>

      {/* Pairs */}
      {strategy.supported_pairs.length > 0 && (
        <SectionCard title="Supported Pairs">
          <View style={styles.pairsWrap}>
            {strategy.supported_pairs.map((pair) => (
              <View key={pair} style={styles.pairChip}>
                <Text style={styles.pairChipText}>{pair}</Text>
              </View>
            ))}
          </View>
        </SectionCard>
      )}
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
    fontSize: 16,
  },
  backButton: {
    backgroundColor: Colors.bgElevated,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
  },
  backButtonText: {
    color: Colors.textPrimary,
    fontWeight: '600',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: Spacing.sm,
    gap: Spacing.md,
  },
  name: {
    color: Colors.textPrimary,
    fontSize: 20,
    fontWeight: '800',
    lineHeight: 26,
  },
  version: {
    color: Colors.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  description: {
    color: Colors.textSecondary,
    fontSize: 13,
    lineHeight: 20,
    marginBottom: Spacing.md,
  },
  healthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    marginBottom: Spacing.md,
  },
  healthScore: {
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    minWidth: 60,
  },
  healthBarContainer: {
    flex: 1,
    height: 6,
    backgroundColor: Colors.bgElevated,
    borderRadius: 3,
    overflow: 'hidden',
  },
  healthBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: Spacing.sm,
    borderTopWidth: 1,
    borderTopColor: Colors.borderDefault,
    paddingTop: Spacing.sm,
  },
  degradingBanner: {
    backgroundColor: `${Colors.accentOrange}22`,
    borderRadius: Radius.md,
    padding: Spacing.sm,
    marginTop: Spacing.md,
    borderWidth: 1,
    borderColor: `${Colors.accentOrange}44`,
  },
  degradingText: {
    color: Colors.accentOrange,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  pairsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  pairChip: {
    backgroundColor: Colors.bgElevated,
    borderRadius: Radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
  },
  pairChipText: {
    color: Colors.textPrimary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
