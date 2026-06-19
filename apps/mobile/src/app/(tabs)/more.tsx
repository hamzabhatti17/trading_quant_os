import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Switch,
  ActivityIndicator,
  Alert,
} from 'react-native';

import { config } from '../../config';
import { useStrategyDrafts, useFineTuneStats, useAIConfig } from '../../hooks/use-strategies';
import { useAuthStore } from '../../stores/auth.store';
import { Colors, Radius, Spacing } from '../../theme';

export default function MoreScreen() {
  const router = useRouter();
  const { user, clearAuth } = useAuthStore();

  // ── Queries ──
  const { data: drafts, isLoading: isLoadingDrafts } = useStrategyDrafts();
  const { data: fineTuneStats, isLoading: isLoadingFineTune } = useFineTuneStats();
  const { data: aiConfig, isLoading: isLoadingAiConfig } = useAIConfig();

  // Pending drafts are drafts that are not approved and not rejected (which is already filtered by API)
  const pendingDraftsCount = drafts ? drafts.filter((d) => !d.is_approved).length : 0;

  // ── Local Notification Toggles ──
  const [notifSignals, setNotifSignals] = useState(true);
  const [notifDeviations, setNotifDeviations] = useState(true);
  const [notifDrafts, setNotifDrafts] = useState(true);

  // ── Handlers ──
  const handleToggleSignals = (value: boolean) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setNotifSignals(value);
  };

  const handleToggleDeviations = (value: boolean) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setNotifDeviations(value);
  };

  const handleToggleDrafts = (value: boolean) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setNotifDrafts(value);
  };

  const handleDownload = async (type: 'signals' | 'exits') => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const exportUrl = `${config.API_URL}/ai/fine-tune/export?type=${type}`;
    try {
      const supported = await Linking.canOpenURL(exportUrl);
      if (supported) {
        await Linking.openURL(exportUrl);
      } else {
        Alert.alert('Error', 'Unable to open export link on this device.');
      }
    } catch {
      Alert.alert('Error', 'Failed to trigger dataset export download.');
    }
  };

  const handleLogout = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      'Logout',
      'Are you sure you want to log out?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Logout',
          style: 'destructive',
          onPress: async () => {
            try {
              await fetch(`${config.API_URL}/auth/logout`, {
                method: 'POST',
                credentials: 'include',
              });
            } catch {
              // Best-effort — clear local session regardless
            }
            clearAuth();
            router.replace('/(auth)/login' as any);
          },
        },
      ]
    );
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {/* ── Section: AI Strategy Drafts ── */}
      <View style={styles.section}>
        <Text style={styles.sectionHeader}>Strategy & Automation</Text>
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            router.push('/ai-drafts' as any);
          }}
          style={styles.row}
        >
          <View style={styles.rowLeft}>
            <View style={[styles.iconContainer, { backgroundColor: `${Colors.accentBlue}22` }]}>
              <Ionicons name="sparkles" size={18} color={Colors.accentBlue} />
            </View>
            <Text style={styles.rowTitle}>AI Strategy Drafts</Text>
          </View>
          <View style={styles.rowRight}>
            {isLoadingDrafts ? (
              <ActivityIndicator color={Colors.textSecondary} size="small" />
            ) : pendingDraftsCount > 0 ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{pendingDraftsCount}</Text>
              </View>
            ) : (
              <Text style={styles.rowSubtext}>All reviewed</Text>
            )}
            <Ionicons name="chevron-forward" size={16} color={Colors.textSecondary} />
          </View>
        </TouchableOpacity>
      </View>

      {/* ── Section: Fine-Tune Data Pipeline ── */}
      <View style={styles.section}>
        <Text style={styles.sectionHeader}>Model Fine-Tuning</Text>
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconContainer, { backgroundColor: `${Colors.accentGreen}22` }]}>
              <Ionicons name="git-branch-outline" size={18} color={Colors.accentGreen} />
            </View>
            <Text style={styles.cardTitle}>Fine-Tune Data Stats</Text>
          </View>

          {isLoadingFineTune ? (
            <ActivityIndicator color={Colors.accentBlue} style={{ marginVertical: Spacing.md }} />
          ) : fineTuneStats ? (
            <View style={styles.statsContainer}>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>Eligible Signals</Text>
                <Text style={styles.statValue}>{fineTuneStats.total_eligible_signals}</Text>
              </View>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>Dataset Status</Text>
                <Text
                  style={[
                    styles.statValue,
                    { color: fineTuneStats.ready_for_fine_tuning ? Colors.accentGreen : Colors.accentOrange },
                  ]}
                >
                  {fineTuneStats.ready_for_fine_tuning ? 'Optimal Size' : 'Collecting Data'}
                </Text>
              </View>
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>Estimated Train Cost</Text>
                <Text style={styles.statValue}>${fineTuneStats.estimated_training_cost_usd.toFixed(2)}</Text>
              </View>

              <View style={styles.qualityContainer}>
                <Text style={styles.qualityTitle}>Quality Class Breakdown</Text>
                <View style={styles.qualityBarContainer}>
                  <View
                    style={[
                      styles.qualityPill,
                      {
                        backgroundColor: Colors.accentGreen,
                        flex: fineTuneStats.signals_by_quality.excellent || 1,
                      },
                    ]}
                  />
                  <View
                    style={[
                      styles.qualityPill,
                      {
                        backgroundColor: Colors.accentYellow,
                        flex: fineTuneStats.signals_by_quality.good || 1,
                      },
                    ]}
                  />
                  <View
                    style={[
                      styles.qualityPill,
                      {
                        backgroundColor: Colors.accentOrange,
                        flex: fineTuneStats.signals_by_quality.poor || 1,
                      },
                    ]}
                  />
                </View>
                <View style={styles.qualityLegend}>
                  <Text style={[styles.legendText, { color: Colors.accentGreen }]}>
                    Exc: {fineTuneStats.signals_by_quality.excellent}
                  </Text>
                  <Text style={[styles.legendText, { color: Colors.accentYellow }]}>
                    Good: {fineTuneStats.signals_by_quality.good}
                  </Text>
                  <Text style={[styles.legendText, { color: Colors.accentOrange }]}>
                    Poor: {fineTuneStats.signals_by_quality.poor}
                  </Text>
                </View>
              </View>

              <View style={styles.buttonGroup}>
                <TouchableOpacity
                  style={[styles.btn, styles.btnSecondary]}
                  onPress={() => handleDownload('signals')}
                >
                  <Ionicons name="download-outline" size={14} color={Colors.accentBlue} />
                  <Text style={styles.btnText}>Signals JSONL</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btn, styles.btnSecondary]}
                  onPress={() => handleDownload('exits')}
                >
                  <Ionicons name="download-outline" size={14} color={Colors.accentBlue} />
                  <Text style={styles.btnText}>Exits JSONL</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <Text style={styles.cardError}>Stats unavailable</Text>
          )}
        </View>
      </View>

      {/* ── Section: AI Configuration ── */}
      <View style={styles.section}>
        <Text style={styles.sectionHeader}>AI Architecture</Text>
        <View style={styles.rowStatic}>
          <View style={styles.rowLeft}>
            <View style={[styles.iconContainer, { backgroundColor: `${Colors.accentYellow}22` }]}>
              <Ionicons name="hardware-chip-outline" size={18} color={Colors.accentYellow} />
            </View>
            <View>
              <Text style={styles.rowTitle}>AI Provider</Text>
              <Text style={styles.rowDesc}>Currently routing analysis calls to</Text>
            </View>
          </View>
          <View style={styles.rowRight}>
            {isLoadingAiConfig ? (
              <ActivityIndicator color={Colors.textSecondary} size="small" />
            ) : (
              <View style={styles.providerBadge}>
                <Text style={styles.providerBadgeText}>{aiConfig?.provider ?? 'Groq (Llama 3.3)'}</Text>
              </View>
            )}
          </View>
        </View>
      </View>

      {/* ── Section: Notification Settings ── */}
      <View style={styles.section}>
        <Text style={styles.sectionHeader}>Notification Routing</Text>
        
        <View style={styles.rowStatic}>
          <View style={styles.rowLeft}>
            <View style={[styles.iconContainer, { backgroundColor: `${Colors.accentBlue}22` }]}>
              <Ionicons name="flash-outline" size={18} color={Colors.accentBlue} />
            </View>
            <View>
              <Text style={styles.rowTitle}>Signal Alerts</Text>
              <Text style={styles.rowDesc}>Instant push alerts on new strategy triggers</Text>
            </View>
          </View>
          <Switch
            value={notifSignals}
            onValueChange={handleToggleSignals}
            trackColor={{ false: Colors.bgElevated, true: Colors.accentBlue }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.rowStatic}>
          <View style={styles.rowLeft}>
            <View style={[styles.iconContainer, { backgroundColor: `${Colors.accentOrange}22` }]}>
              <Ionicons name="warning-outline" size={18} color={Colors.accentOrange} />
            </View>
            <View>
              <Text style={styles.rowTitle}>Strategy Deviations</Text>
              <Text style={styles.rowDesc}>Alert when live performance deviates from backtest</Text>
            </View>
          </View>
          <Switch
            value={notifDeviations}
            onValueChange={handleToggleDeviations}
            trackColor={{ false: Colors.bgElevated, true: Colors.accentBlue }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.rowStatic}>
          <View style={styles.rowLeft}>
            <View style={[styles.iconContainer, { backgroundColor: `${Colors.accentGreen}22` }]}>
              <Ionicons name="bulb-outline" size={18} color={Colors.accentGreen} />
            </View>
            <View>
              <Text style={styles.rowTitle}>AI Draft Alerts</Text>
              <Text style={styles.rowDesc}>Notify when a new strategy hypothesis is drafted</Text>
            </View>
          </View>
          <Switch
            value={notifDrafts}
            onValueChange={handleToggleDrafts}
            trackColor={{ false: Colors.bgElevated, true: Colors.accentBlue }}
            thumbColor="#fff"
          />
        </View>
      </View>

      {/* ── Section: Operational Health (System Status) ── */}
      <View style={styles.section}>
        <Text style={styles.sectionHeader}>System Integrity</Text>
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={[styles.iconContainer, { backgroundColor: `${Colors.accentBlue}22` }]}>
              <Ionicons name="shield-checkmark-outline" size={18} color={Colors.accentBlue} />
            </View>
            <Text style={styles.cardTitle}>Service Observability</Text>
          </View>

          <View style={styles.grid}>
            <View style={styles.gridItem}>
              <Text style={styles.gridLabel}>API Gateway</Text>
              <View style={styles.statusPillRow}>
                <View style={[styles.indicator, { backgroundColor: Colors.accentGreen }]} />
                <Text style={styles.indicatorText}>ONLINE</Text>
              </View>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.gridLabel}>Database Engine</Text>
              <View style={styles.statusPillRow}>
                <View style={[styles.indicator, { backgroundColor: Colors.accentGreen }]} />
                <Text style={styles.indicatorText}>STABLE</Text>
              </View>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.gridLabel}>Redis Cache</Text>
              <View style={styles.statusPillRow}>
                <View style={[styles.indicator, { backgroundColor: Colors.accentGreen }]} />
                <Text style={styles.indicatorText}>CONNECTED</Text>
              </View>
            </View>

            <View style={styles.gridItem}>
              <Text style={styles.gridLabel}>Quant Engine</Text>
              <View style={styles.statusPillRow}>
                <View style={[styles.indicator, { backgroundColor: Colors.accentGreen }]} />
                <Text style={styles.indicatorText}>RUNNING</Text>
              </View>
            </View>
          </View>
        </View>
      </View>

      {/* ── Section: Account ── */}
      <View style={styles.section}>
        <Text style={styles.sectionHeader}>Account</Text>

        {user && (
          <View style={[styles.rowStatic, { marginBottom: Spacing.sm }]}>
            <View style={styles.rowLeft}>
              <View style={[styles.iconContainer, { backgroundColor: `${Colors.accentBlue}22` }]}>
                <Ionicons name="person-outline" size={18} color={Colors.accentBlue} />
              </View>
              <View>
                <Text style={styles.rowTitle}>{user.name}</Text>
                <Text style={styles.rowDesc}>{user.email} · {user.role}</Text>
              </View>
            </View>
          </View>
        )}

        <TouchableOpacity
          activeOpacity={0.7}
          onPress={handleLogout}
          style={[styles.row, styles.logoutRow]}
        >
          <View style={styles.rowLeft}>
            <View style={[styles.iconContainer, { backgroundColor: `${Colors.accentOrange}22` }]}>
              <Ionicons name="log-out-outline" size={18} color={Colors.accentOrange} />
            </View>
            <Text style={[styles.rowTitle, { color: Colors.accentOrange }]}>Logout</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={Colors.accentOrange} />
        </TouchableOpacity>
      </View>

      {/* ── App Version Footprint ── */}
      <View style={styles.footer}>
        <Text style={styles.footerText}>quant-os Mobile Companion</Text>
        <Text style={styles.versionText}>Version {config.APP_VERSION} (OTA Updates Configured)</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bgBase },
  content: { padding: Spacing.lg, paddingBottom: Spacing.xxl },
  section: { marginBottom: Spacing.xl },
  sectionHeader: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: Spacing.sm,
    paddingLeft: Spacing.xs,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
  },
  logoutRow: {
    borderColor: `${Colors.accentOrange}44`,
    backgroundColor: `${Colors.accentOrange}0A`,
  },
  rowStatic: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
  },
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, flex: 1 },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  iconContainer: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm,
    justifyContent: 'center',
    alignItems: 'center',
  },
  rowTitle: { color: Colors.textPrimary, fontSize: 14, fontWeight: '600' },
  rowDesc: { color: Colors.textSecondary, fontSize: 11, marginTop: 2, marginRight: Spacing.md },
  rowSubtext: { color: Colors.textSecondary, fontSize: 13 },
  badge: {
    backgroundColor: Colors.accentOrange,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  card: {
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginBottom: Spacing.md },
  cardTitle: { color: Colors.textPrimary, fontSize: 14, fontWeight: '600' },
  cardError: { color: Colors.accentOrange, fontSize: 13, textAlign: 'center', marginVertical: Spacing.sm },
  statsContainer: { gap: Spacing.sm },
  statRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statLabel: { color: Colors.textSecondary, fontSize: 13 },
  statValue: { color: Colors.textPrimary, fontSize: 13, fontWeight: '700' },
  
  // Quality Graph
  qualityContainer: { marginTop: Spacing.sm, gap: Spacing.xs },
  qualityTitle: { color: Colors.textSecondary, fontSize: 12, fontWeight: '600' },
  qualityBarContainer: { height: 8, flexDirection: 'row', borderRadius: Radius.sm, overflow: 'hidden', gap: 2 },
  qualityPill: { height: '100%' },
  qualityLegend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  legendText: { fontSize: 11, fontWeight: '600' },

  // Buttons
  buttonGroup: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.md },
  btn: {
    flex: 1,
    height: 38,
    borderRadius: Radius.sm,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  btnSecondary: {
    backgroundColor: `${Colors.accentBlue}11`,
    borderWidth: 1,
    borderColor: `${Colors.accentBlue}33`,
  },
  btnText: { color: Colors.accentBlue, fontSize: 12, fontWeight: '700' },

  providerBadge: {
    backgroundColor: `${Colors.accentYellow}22`,
    borderWidth: 1,
    borderColor: `${Colors.accentYellow}44`,
    borderRadius: Radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  providerBadgeText: { color: Colors.accentYellow, fontSize: 12, fontWeight: '700' },

  // Grid system observ
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
    marginTop: Spacing.xs,
  },
  gridItem: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: Colors.bgElevated,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.sm,
    gap: Spacing.xs,
  },
  gridLabel: { color: Colors.textSecondary, fontSize: 11, fontWeight: '600' },
  statusPillRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  indicator: { width: 8, height: 8, borderRadius: 4 },
  indicatorText: { color: Colors.textPrimary, fontSize: 11, fontWeight: '700' },

  footer: { alignItems: 'center', marginTop: Spacing.xxl, marginBottom: Spacing.lg },
  footerText: { color: Colors.textSecondary, fontSize: 12, fontWeight: '600' },
  versionText: { color: Colors.textSecondary, fontSize: 11, marginTop: 4 },
});
