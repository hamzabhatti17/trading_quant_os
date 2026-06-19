import { SignalStatus, SignalOutcome, EarlyExitReason } from '@quant-os/shared-types';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  Alert,
  RefreshControl,
} from 'react-native';

import { BottomSheet } from '../../components/bottom-sheet';
import { StatusBadge } from '../../components/status-badge';
import {
  useSignal,
  useUpdateSignalStatus,
  useRecordSignalNotTaken,
  useRecordOutcome,
  useRecordEarlyExit,
  useExitSuggestion,
  useLiveR,
  ExitSuggestionResponse,
} from '../../hooks/use-signals';
import { useRole } from '../../hooks/use-role';

import { Colors, Radius, Spacing } from '../../theme';

// ─── Terminal statuses ────────────────────────────────────────────────────────

const TERMINAL_STATUSES = new Set([
  SignalStatus.ClosedWin,
  SignalStatus.ClosedLoss,
  SignalStatus.ClosedEarlyExit,
  SignalStatus.ClosedBreakeven,
  SignalStatus.Expired,
  SignalStatus.Rejected,
  SignalStatus.NotTakenMissed,
  SignalStatus.NotTakenSkipped,
]);

// ─── Sub-components ───────────────────────────────────────────────────────────

function PriceRow({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <View style={priceStyles.cell}>
      <Text style={priceStyles.label}>{label}</Text>
      <Text style={[priceStyles.value, { color }]}>{value.toFixed(5)}</Text>
    </View>
  );
}

const priceStyles = StyleSheet.create({
  cell: { flex: 1, alignItems: 'center', gap: 4 },
  label: { color: Colors.textSecondary, fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  value: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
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
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: Colors.borderDefault },
  label: { color: Colors.textSecondary, fontSize: 13 },
  value: { color: Colors.textPrimary, fontSize: 13, fontWeight: '600', maxWidth: '60%', textAlign: 'right' },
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
  card: { backgroundColor: Colors.bgSurface, borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.borderDefault, padding: Spacing.md, marginBottom: Spacing.md },
  title: { color: Colors.textSecondary, fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: Spacing.md },
});

// ─── Outcome badge (terminal state display) ───────────────────────────────────

function OutcomeBadge({ outcome }: { outcome: SignalOutcome }) {
  const config: Record<SignalOutcome, { label: string; color: string }> = {
    [SignalOutcome.win]: { label: '✓ WIN', color: Colors.accentGreen },
    [SignalOutcome.loss]: { label: '✕ LOSS', color: Colors.accentOrange },
    [SignalOutcome.breakeven]: { label: '⟳ BREAKEVEN', color: Colors.accentYellow },
    [SignalOutcome.early_exit]: { label: '⤴ EARLY EXIT', color: Colors.accentYellow },
    [SignalOutcome.expired]: { label: '⏱ EXPIRED', color: Colors.textSecondary },
    [SignalOutcome.not_taken]: { label: '— NOT TAKEN', color: Colors.textSecondary },
  };
  const { label, color } = config[outcome] ?? { label: outcome.toUpperCase(), color: Colors.textSecondary };
  return (
    <View style={[outcomeBadgeStyles.badge, { backgroundColor: `${color}22`, borderColor: `${color}44` }]}>
      <Text style={[outcomeBadgeStyles.text, { color }]}>{label}</Text>
    </View>
  );
}

const outcomeBadgeStyles = StyleSheet.create({
  badge: { borderRadius: Radius.md, borderWidth: 1, paddingVertical: 12, alignItems: 'center', marginBottom: Spacing.md },
  text: { fontSize: 18, fontWeight: '800', letterSpacing: 1 },
});

// ─── Skip bottom sheet ────────────────────────────────────────────────────────

interface SkipSheetProps {
  visible: boolean;
  onClose: () => void;
  onConfirm: (reason: 'chose_skip' | 'missed', notes: string) => void;
  isPending: boolean;
}

function SkipSheet({ visible, onClose, onConfirm, isPending }: SkipSheetProps) {
  const [reason, setReason] = useState<'chose_skip' | 'missed'>('chose_skip');
  const [notes, setNotes] = useState('');

  return (
    <BottomSheet visible={visible} onClose={onClose} title="Record Not Taken" snapHeight={0.5} scrollable>
      <Text style={sheetStyles.label}>Reason</Text>
      <View style={sheetStyles.reasonRow}>
        {(['chose_skip', 'missed'] as const).map((r) => (
          <TouchableOpacity
            key={r}
            onPress={() => setReason(r)}
            style={[sheetStyles.reasonChip, reason === r && sheetStyles.reasonChipActive]}
          >
            <Text style={[sheetStyles.reasonText, reason === r && sheetStyles.reasonTextActive]}>
              {r === 'chose_skip' ? 'Chose to Skip' : 'Missed'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={[sheetStyles.label, { marginTop: Spacing.md }]}>Notes (optional)</Text>
      <TextInput
        style={sheetStyles.input}
        value={notes}
        onChangeText={setNotes}
        placeholder="Add notes..."
        placeholderTextColor={Colors.textSecondary}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
      />
      <TouchableOpacity
        onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); onConfirm(reason, notes); }}
        disabled={isPending}
        style={sheetStyles.confirmBtn}
      >
        {isPending ? <ActivityIndicator color="#fff" /> : <Text style={sheetStyles.confirmText}>Confirm</Text>}
      </TouchableOpacity>
    </BottomSheet>
  );
}

// ─── Outcome bottom sheet ─────────────────────────────────────────────────────

interface OutcomeSheetProps {
  visible: boolean;
  onClose: () => void;
  onOutcome: (outcome: SignalOutcome, closePrice?: number) => void;
  onEarlyExit: (exitPrice: number, reason: EarlyExitReason, zoneType?: string) => void;
  isPending: boolean;
}

function OutcomeSheet({ visible, onClose, onOutcome, onEarlyExit, isPending }: OutcomeSheetProps) {
  const [selected, setSelected] = useState<SignalOutcome | null>(null);
  const [closePrice, setClosePrice] = useState('');
  const [exitPrice, setExitPrice] = useState('');
  const [exitReason, setExitReason] = useState<EarlyExitReason>(EarlyExitReason.discretion);
  const [zoneType, setZoneType] = useState('');

  const reset = () => { setSelected(null); setClosePrice(''); setExitPrice(''); setZoneType(''); };

  const handleClose = () => { reset(); onClose(); };

  const handleConfirm = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    if (selected === SignalOutcome.early_exit) {
      const price = parseFloat(exitPrice);
      if (isNaN(price)) { Alert.alert('Invalid price', 'Enter a valid exit price'); return; }
      onEarlyExit(price, exitReason, zoneType || undefined);
    } else if (selected) {
      const price = closePrice ? parseFloat(closePrice) : undefined;
      onOutcome(selected, price);
    }
  };

  const outcomeButtons: { outcome: SignalOutcome; label: string; color: string }[] = [
    { outcome: SignalOutcome.win, label: '✓ Win', color: Colors.accentGreen },
    { outcome: SignalOutcome.loss, label: '✕ Loss', color: Colors.accentOrange },
    { outcome: SignalOutcome.breakeven, label: '⟳ Breakeven', color: Colors.accentYellow },
    { outcome: SignalOutcome.early_exit, label: '⤴ Early Exit', color: Colors.accentBlue },
  ];

  const earlyExitReasons: EarlyExitReason[] = [
    EarlyExitReason.rejection_zone,
    EarlyExitReason.structure_break,
    EarlyExitReason.news,
    EarlyExitReason.discretion,
    EarlyExitReason.other,
  ];

  return (
    <BottomSheet visible={visible} onClose={handleClose} title="Record Outcome" snapHeight={0.72} scrollable>
      {/* Outcome buttons */}
      <View style={sheetStyles.outcomeGrid}>
        {outcomeButtons.map(({ outcome, label, color }) => (
          <TouchableOpacity
            key={outcome}
            onPress={() => { void Haptics.selectionAsync(); setSelected(outcome); }}
            style={[
              sheetStyles.outcomeBtn,
              { borderColor: `${color}55` },
              selected === outcome && { backgroundColor: `${color}22`, borderColor: color },
            ]}
          >
            <Text style={[sheetStyles.outcomeBtnText, { color }]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Win / Loss / Breakeven: close price */}
      {selected && selected !== SignalOutcome.early_exit && (
        <>
          <Text style={[sheetStyles.label, { marginTop: Spacing.md }]}>Close Price (optional)</Text>
          <TextInput
            style={sheetStyles.input}
            value={closePrice}
            onChangeText={setClosePrice}
            placeholder="e.g. 1.08450"
            placeholderTextColor={Colors.textSecondary}
            keyboardType="decimal-pad"
          />
        </>
      )}

      {/* Early exit: nested form */}
      {selected === SignalOutcome.early_exit && (
        <>
          <Text style={[sheetStyles.label, { marginTop: Spacing.md }]}>Exit Price</Text>
          <TextInput
            style={sheetStyles.input}
            value={exitPrice}
            onChangeText={setExitPrice}
            placeholder="e.g. 1.08200"
            placeholderTextColor={Colors.textSecondary}
            keyboardType="decimal-pad"
          />
          <Text style={[sheetStyles.label, { marginTop: Spacing.md }]}>Reason</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: Spacing.sm }}>
            <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
              {earlyExitReasons.map((r) => (
                <TouchableOpacity
                  key={r}
                  onPress={() => setExitReason(r)}
                  style={[sheetStyles.reasonChip, exitReason === r && sheetStyles.reasonChipActive]}
                >
                  <Text style={[sheetStyles.reasonText, exitReason === r && sheetStyles.reasonTextActive]}>
                    {r.replace(/_/g, ' ')}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
          <Text style={[sheetStyles.label, { marginTop: Spacing.sm }]}>Zone Type (optional)</Text>
          <TextInput
            style={sheetStyles.input}
            value={zoneType}
            onChangeText={setZoneType}
            placeholder="e.g. OB, FVG, Breaker..."
            placeholderTextColor={Colors.textSecondary}
          />
        </>
      )}

      {selected && (
        <TouchableOpacity
          onPress={handleConfirm}
          disabled={isPending}
          style={[sheetStyles.confirmBtn, { marginTop: Spacing.md }]}
        >
          {isPending ? <ActivityIndicator color="#fff" /> : <Text style={sheetStyles.confirmText}>Save Outcome</Text>}
        </TouchableOpacity>
      )}
    </BottomSheet>
  );
}

const sheetStyles = StyleSheet.create({
  label: { color: Colors.textSecondary, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: Spacing.sm },
  reasonRow: { flexDirection: 'row', gap: Spacing.sm },
  reasonChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: Colors.bgElevated, borderWidth: 1, borderColor: Colors.borderDefault },
  reasonChipActive: { backgroundColor: Colors.accentBlue, borderColor: Colors.accentBlue },
  reasonText: { color: Colors.textSecondary, fontSize: 13, fontWeight: '600' },
  reasonTextActive: { color: '#fff' },
  input: { color: Colors.textPrimary, fontSize: 14, lineHeight: 20, minHeight: 44, backgroundColor: Colors.bgElevated, borderRadius: Radius.md, padding: Spacing.md, borderWidth: 1, borderColor: Colors.borderDefault, marginBottom: Spacing.sm },
  confirmBtn: { backgroundColor: Colors.accentBlue, borderRadius: Radius.md, paddingVertical: 14, alignItems: 'center' },
  confirmText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  outcomeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  outcomeBtn: { flex: 1, minWidth: '45%', paddingVertical: 14, borderRadius: Radius.md, alignItems: 'center', borderWidth: 1, borderColor: Colors.borderDefault, backgroundColor: Colors.bgElevated },
  outcomeBtnText: { fontSize: 14, fontWeight: '700' },
});

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function SignalDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { isViewer } = useRole();
  const [humanNotes, setHumanNotes] = useState('');
  const [skipSheetVisible, setSkipSheetVisible] = useState(false);
  const [outcomeSheetVisible, setOutcomeSheetVisible] = useState(false);
  const [exitSheetVisible, setExitSheetVisible] = useState(false);

  const { data: signal, isLoading, isError, refetch } = useSignal(id ?? '');
  const updateStatus = useUpdateSignalStatus();
  const recordNotTaken = useRecordSignalNotTaken();
  const recordOutcome = useRecordOutcome();
  const recordEarlyExit = useRecordEarlyExit();

  const isExecuted = signal?.status === SignalStatus.Executed;
  
  const { data: exitSuggestion, isLoading: isLoadingExit, refetch: refetchExit } = useExitSuggestion(id ?? '', isExecuted);
  const { data: liveR, isLoading: isLoadingLiveR, refetch: refetchLiveR } = useLiveR(id ?? '', isExecuted);

  const [refreshing, setRefreshing] = useState(false);
  
  const handleRefresh = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await Promise.all([
      refetch(),
      isExecuted ? refetchExit() : Promise.resolve(),
      isExecuted ? refetchLiveR() : Promise.resolve(),
    ]);
    setRefreshing(false);
  };

  if (isLoading) {
    return <View style={styles.centered}><ActivityIndicator color={Colors.accentBlue} size="large" /></View>;
  }

  if (isError || !signal) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>Signal not found</Text>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Text style={styles.backButtonText}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const isPending = signal.status === SignalStatus.PendingReview;
  const isApproved = signal.status === SignalStatus.Approved;
  const isTerminal = TERMINAL_STATUSES.has(signal.status);
  const canRecordOutcome = isExecuted || isApproved;

  const isMutating =
    updateStatus.isPending ||
    recordNotTaken.isPending ||
    recordOutcome.isPending ||
    recordEarlyExit.isPending;

  // ── Handlers ──────────────────────────────────────────────────────────────

  const handleApprove = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    updateStatus.mutate(
      { id: signal.id, status: SignalStatus.Approved, human_notes: humanNotes || null },
      { onSuccess: () => void refetch() }
    );
  };

  const handleReject = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    Alert.alert('Reject Signal', 'Are you sure you want to reject this signal?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reject',
        style: 'destructive',
        onPress: () =>
          updateStatus.mutate(
            { id: signal.id, status: SignalStatus.Rejected, human_notes: humanNotes || null },
            { onSuccess: () => void refetch() }
          ),
      },
    ]);
  };

  const handleMissed = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    recordNotTaken.mutate(
      { id: signal.id, reason: 'missed', notes: humanNotes || null },
      { onSuccess: () => void refetch() }
    );
  };

  const handleSkipConfirm = (reason: 'chose_skip' | 'missed', notes: string) => {
    recordNotTaken.mutate(
      { id: signal.id, reason, notes: notes || null },
      {
        onSuccess: () => {
          setSkipSheetVisible(false);
          void refetch();
        },
      }
    );
  };

  const handleOutcomeConfirm = (outcome: SignalOutcome, closePrice?: number) => {
    recordOutcome.mutate(
      { id: signal.id, outcome, close_price: closePrice ?? null },
      {
        onSuccess: () => {
          setOutcomeSheetVisible(false);
          void refetch();
        },
      }
    );
  };

  const handleEarlyExitConfirm = (exitPrice: number, reason: EarlyExitReason, zoneType?: string) => {
    recordEarlyExit.mutate(
      { id: signal.id, exit_price: exitPrice, reason, zone_type: zoneType ?? null },
      {
        onSuccess: () => {
          setOutcomeSheetVisible(false);
          void refetch();
        },
      }
    );
  };

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={Colors.accentBlue}
          />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.pair}>{signal.pair}</Text>
            <Text style={styles.assetClass}>{signal.asset_class} · {signal.type}</Text>
          </View>
          <View style={styles.headerRight}>
            {isViewer && (
              <View style={styles.viewOnlyBadge}>
                <Text style={styles.viewOnlyText}>View Only</Text>
              </View>
            )}
            <StatusBadge status={signal.status} />
          </View>
        </View>

        {/* Direction banner */}
        <View style={[styles.directionBanner, { backgroundColor: signal.direction === 'long' ? `${Colors.accentGreen}22` : `${Colors.accentOrange}22` }]}>
          <Text style={[styles.directionText, { color: signal.direction === 'long' ? Colors.accentGreen : Colors.accentOrange }]}>
            {signal.direction?.toUpperCase()} · {signal.session?.toUpperCase()}
          </Text>
        </View>

        {/* Outcome badge (terminal) */}
        {isTerminal && signal.outcome && <OutcomeBadge outcome={signal.outcome} />}

        {/* AI Exit Suggestion (Active open executed signals only) */}
        {isExecuted && (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
              if (exitSuggestion?.available) {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setExitSheetVisible(true);
              }
            }}
          >
            <SectionCard title="AI Exit Suggestion">
              {/* Current Live R */}
              <View style={styles.liveRContainer}>
                <Text style={styles.liveRLabel}>Current R-Level</Text>
                {isLoadingLiveR ? (
                  <ActivityIndicator color={Colors.accentBlue} style={{ marginVertical: 4 }} />
                ) : (
                  <Text
                    style={[
                      styles.liveRValue,
                      {
                        color:
                          (liveR?.current_r ?? 0) >= 0
                            ? Colors.accentGreen
                            : Colors.accentOrange,
                      },
                    ]}
                  >
                    {(liveR?.current_r ?? 0) >= 0 ? '+' : ''}
                    {(liveR?.current_r ?? 0).toFixed(2)} R
                  </Text>
                )}
                {liveR?.current_price && (
                  <Text style={styles.liveRPrice}>
                    Price: {liveR.current_price.toFixed(5)}
                  </Text>
                )}
              </View>

              <View style={styles.cardDivider} />

              {/* Recommendation Details */}
              {isLoadingExit ? (
                <ActivityIndicator color={Colors.accentBlue} style={{ marginVertical: Spacing.md }} />
              ) : !exitSuggestion || !exitSuggestion.available ? (
                <Text style={styles.exitNotAvailableText}>
                  {exitSuggestion?.reason ?? 'Exit suggestions not available for this strategy yet (Need 20+ closed trades).'}
                </Text>
              ) : (
                <View style={styles.suggestionDetails}>
                  <View style={styles.suggestionRow}>
                    <View
                      style={[
                        styles.suggestionBadge,
                        {
                          backgroundColor:
                            exitSuggestion.suggestion_type === 'hold'
                              ? `${Colors.accentGreen}22`
                              : `${Colors.accentOrange}22`,
                          borderColor:
                            exitSuggestion.suggestion_type === 'hold'
                              ? Colors.accentGreen
                              : Colors.accentOrange,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.suggestionBadgeText,
                          {
                            color:
                              exitSuggestion.suggestion_type === 'hold'
                                ? Colors.accentGreen
                                : Colors.accentOrange,
                          },
                        ]}
                      >
                        {exitSuggestion.suggestion_type?.toUpperCase()}
                      </Text>
                    </View>
                    {exitSuggestion.confidence != null && (
                      <Text style={styles.suggestionConfidence}>
                        {exitSuggestion.confidence}% Confidence
                      </Text>
                    )}
                  </View>
                  
                  <Text style={styles.suggestionReasoning} numberOfLines={2} ellipsizeMode="tail">
                    {exitSuggestion.reasoning}
                  </Text>
                  
                  <Text style={styles.tapToExpandText}>Tap card to expand full analysis ↗</Text>
                </View>
              )}

              {/* Disclaimer */}
              <Text style={styles.disclaimerText}>Advisory only — verify on chart</Text>
            </SectionCard>
          </TouchableOpacity>
        )}

        {/* Prices */}
        <SectionCard title="Price Levels">
          <View style={styles.priceRow}>
            <PriceRow label="Entry" value={signal.entry_price} color={Colors.accentBlue} />
            <View style={styles.priceDivider} />
            <PriceRow label="Stop Loss" value={signal.sl_price} color={Colors.accentOrange} />
            <View style={styles.priceDivider} />
            <PriceRow label="Take Profit" value={signal.tp_price} color={Colors.accentGreen} />
          </View>
        </SectionCard>

        {/* RR */}
        <SectionCard title="Risk / Reward">
          <View style={styles.rrRow}>
            <View style={styles.rrCell}>
              <Text style={styles.rrLabel}>Planned RR</Text>
              <Text style={styles.rrValue}>{signal.planned_rr?.toFixed(2)}</Text>
            </View>
            {signal.actual_rr != null && (
              <View style={styles.rrCell}>
                <Text style={styles.rrLabel}>Actual RR</Text>
                <Text style={[styles.rrValue, { color: signal.actual_rr >= signal.planned_rr ? Colors.accentGreen : Colors.accentOrange }]}>
                  {signal.actual_rr.toFixed(2)}
                </Text>
              </View>
            )}
          </View>
        </SectionCard>

        {/* AI Analysis */}
        {(signal.ai_confidence != null || signal.ai_market_summary) && (
          <SectionCard title="AI Analysis">
            {signal.ai_confidence != null && (
              <View style={styles.confidenceRow}>
                <Text style={styles.confidenceLabel}>Confidence</Text>
                <View style={[styles.confidencePill, { backgroundColor: signal.ai_confidence >= 70 ? `${Colors.accentGreen}22` : signal.ai_confidence >= 40 ? `${Colors.accentYellow}22` : `${Colors.accentOrange}22` }]}>
                  <Text style={[styles.confidenceValue, { color: signal.ai_confidence >= 70 ? Colors.accentGreen : signal.ai_confidence >= 40 ? Colors.accentYellow : Colors.accentOrange }]}>
                    {Math.round(signal.ai_confidence)}%
                  </Text>
                </View>
              </View>
            )}
            {signal.ai_market_summary && <Text style={styles.aiSummary}>{signal.ai_market_summary}</Text>}
          </SectionCard>
        )}

        {/* Exit analysis lesson (compact) */}
        {signal.ai_exit_analysis && (
          <SectionCard title="Exit Analysis">
            <Text style={styles.exitLesson}>{signal.ai_exit_analysis}</Text>
          </SectionCard>
        )}

        {/* Details */}
        <SectionCard title="Details">
          <InfoRow label="Market Regime" value={signal.market_regime ?? '—'} />
          <InfoRow label="HTF Bias" value={signal.htf_bias ?? '—'} />
          <InfoRow label="News Impact" value={signal.news_impact_level ?? 'none'} />
          <InfoRow label="Expiry" value={`${signal.expiry_minutes} min`} />
          {signal.outcome && <InfoRow label="Outcome" value={signal.outcome} />}
          {signal.actual_pnl != null && (
            <InfoRow label="P&L" value={`${signal.actual_pnl >= 0 ? '+' : ''}${signal.actual_pnl.toFixed(2)}`} />
          )}
        </SectionCard>

        {/* Notes */}
        <SectionCard title="Notes">
          <TextInput
            style={styles.notesInput}
            value={humanNotes || signal.human_notes || ''}
            onChangeText={setHumanNotes}
            placeholder="Add notes..."
            placeholderTextColor={Colors.textSecondary}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
          />
        </SectionCard>

        {/* ── Action section ── */}

        {/* Pending: Approve | Skip | Missed | Reject — hidden for Viewer role */}
        {isPending && !isViewer && (
          <View style={styles.actions}>
            <TouchableOpacity onPress={handleApprove} disabled={isMutating} style={[styles.actionBtn, styles.approveBtn]}>
              <Text style={[styles.actionBtnText, { color: Colors.accentGreen }]}>✓ Approve</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setSkipSheetVisible(true)} disabled={isMutating} style={[styles.actionBtn, styles.skipBtn]}>
              <Text style={[styles.actionBtnText, { color: Colors.accentYellow }]}>Skip</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleMissed} disabled={isMutating} style={[styles.actionBtn, styles.missedBtn]}>
              <Text style={[styles.actionBtnText, { color: Colors.textSecondary }]}>Missed</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleReject} disabled={isMutating} style={[styles.actionBtn, styles.rejectBtn]}>
              <Text style={[styles.actionBtnText, { color: Colors.accentOrange }]}>✕ Reject</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Approved / Executed: Record Outcome — hidden for Viewer role */}
        {canRecordOutcome && !isViewer && (
          <TouchableOpacity
            onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); setOutcomeSheetVisible(true); }}
            disabled={isMutating}
            style={styles.recordOutcomeBtn}
          >
            <Text style={styles.recordOutcomeText}>Record Outcome</Text>
          </TouchableOpacity>
        )}

        {isMutating && <View style={styles.mutatingOverlay}><ActivityIndicator color={Colors.accentBlue} /></View>}
      </ScrollView>

      {/* Bottom sheets */}
      <SkipSheet
        visible={skipSheetVisible}
        onClose={() => setSkipSheetVisible(false)}
        onConfirm={handleSkipConfirm}
        isPending={recordNotTaken.isPending}
      />
      
      <OutcomeSheet
        visible={outcomeSheetVisible}
        onClose={() => setOutcomeSheetVisible(false)}
        onOutcome={handleOutcomeConfirm}
        onEarlyExit={handleEarlyExitConfirm}
        isPending={recordOutcome.isPending || recordEarlyExit.isPending}
      />

      {exitSuggestion && exitSuggestion.available && (
        <ExitSuggestionSheet
          visible={exitSheetVisible}
          onClose={() => setExitSheetVisible(false)}
          suggestion={exitSuggestion}
        />
      )}
    </>
  );
}

interface ExitSuggestionSheetProps {
  visible: boolean;
  onClose: () => void;
  suggestion: ExitSuggestionResponse;
}

function ExitSuggestionSheet({ visible, onClose, suggestion }: ExitSuggestionSheetProps) {
  const isHold = suggestion.suggestion_type === 'hold';
  const badgeColor = isHold ? Colors.accentGreen : Colors.accentOrange;

  return (
    <BottomSheet visible={visible} onClose={onClose} title="AI Exit Analysis" snapHeight={0.68} scrollable>
      <View style={suggestionSheetStyles.container}>
        <View style={suggestionSheetStyles.headerRow}>
          <View style={[suggestionSheetStyles.badge, { backgroundColor: `${badgeColor}22`, borderColor: badgeColor }]}>
            <Text style={[suggestionSheetStyles.badgeText, { color: badgeColor }]}>
              {suggestion.suggestion_type?.toUpperCase() ?? 'HOLD'}
            </Text>
          </View>
          {suggestion.confidence != null && (
            <Text style={suggestionSheetStyles.confidence}>
              Confidence: <Text style={{ color: Colors.textPrimary, fontWeight: '700' }}>{suggestion.confidence}%</Text>
            </Text>
          )}
        </View>

        <Text style={suggestionSheetStyles.sectionTitle}>Reasoning</Text>
        <Text style={suggestionSheetStyles.reasoningText}>
          {suggestion.reasoning ?? 'No reasoning provided.'}
        </Text>

        {suggestion.historical_basis && (
          <>
            <Text style={[suggestionSheetStyles.sectionTitle, { marginTop: Spacing.lg }]}>Historical Basis</Text>
            <View style={suggestionSheetStyles.statsCard}>
              <View style={suggestionSheetStyles.statRow}>
                <Text style={suggestionSheetStyles.statLabel}>Total Samples Analyzed</Text>
                <Text style={suggestionSheetStyles.statValue}>{suggestion.historical_basis.total_samples ?? 0}</Text>
              </View>
              <View style={suggestionSheetStyles.statDivider} />
              
              <View style={suggestionSheetStyles.statRow}>
                <Text style={suggestionSheetStyles.statLabel}>Win Rate if Hold</Text>
                <Text style={[suggestionSheetStyles.statValue, { color: Colors.accentGreen }]}>
                  {suggestion.historical_basis.win_rate_hold != null ? `${(suggestion.historical_basis.win_rate_hold * 100).toFixed(0)}%` : '—'}
                </Text>
              </View>
              <View style={suggestionSheetStyles.statRow}>
                <Text style={suggestionSheetStyles.statLabel}>Win Rate if Early Exit</Text>
                <Text style={[suggestionSheetStyles.statValue, { color: Colors.accentOrange }]}>
                  {suggestion.historical_basis.win_rate_exit != null ? `${(suggestion.historical_basis.win_rate_exit * 100).toFixed(0)}%` : '—'}
                </Text>
              </View>
              <View style={suggestionSheetStyles.statDivider} />

              <View style={suggestionSheetStyles.statRow}>
                <Text style={suggestionSheetStyles.statLabel}>Avg R if Hold</Text>
                <Text style={[suggestionSheetStyles.statValue, { color: Colors.accentGreen }]}>
                  {suggestion.historical_basis.avg_r_hold != null ? `+${Number(suggestion.historical_basis.avg_r_hold).toFixed(2)} R` : '—'}
                </Text>
              </View>
              <View style={suggestionSheetStyles.statRow}>
                <Text style={suggestionSheetStyles.statLabel}>Avg R if Early Exit</Text>
                <Text style={[suggestionSheetStyles.statValue, { color: Colors.accentOrange }]}>
                  {suggestion.historical_basis.avg_r_exit != null ? `+${Number(suggestion.historical_basis.avg_r_exit).toFixed(2)} R` : '—'}
                </Text>
              </View>
            </View>
          </>
        )}

        <Text style={suggestionSheetStyles.disclaimer}>
          Advisory only — verify on chart. suggestions are probabilistic calculations based on past performance of identical configurations.
        </Text>
      </View>
    </BottomSheet>
  );
}

const suggestionSheetStyles = StyleSheet.create({
  container: { paddingBottom: Spacing.xl },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.md },
  badge: { borderRadius: Radius.md, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
  badgeText: { fontSize: 13, fontWeight: '800', letterSpacing: 0.5 },
  confidence: { color: Colors.textSecondary, fontSize: 13 },
  sectionTitle: { color: Colors.textSecondary, fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: Spacing.sm },
  reasoningText: { color: Colors.textPrimary, fontSize: 14, lineHeight: 22 },
  statsCard: { backgroundColor: Colors.bgElevated, borderRadius: Radius.md, padding: Spacing.md, borderWidth: 1, borderColor: Colors.borderDefault, gap: Spacing.sm },
  statRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statLabel: { color: Colors.textSecondary, fontSize: 13 },
  statValue: { color: Colors.textPrimary, fontSize: 13, fontWeight: '700' },
  statDivider: { height: 1, backgroundColor: Colors.borderDefault, marginVertical: Spacing.xs },
  disclaimer: { color: Colors.textSecondary, fontSize: 11, fontStyle: 'italic', textAlign: 'center', marginTop: Spacing.lg, lineHeight: 16 },
});

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bgBase },
  content: { padding: Spacing.lg, paddingBottom: Spacing.xxl },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: Spacing.md, backgroundColor: Colors.bgBase },
  errorText: { color: Colors.accentOrange, fontSize: 16 },
  backButton: { backgroundColor: Colors.bgElevated, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm, borderRadius: 8, borderWidth: 1, borderColor: Colors.borderDefault },
  backButtonText: { color: Colors.textPrimary, fontWeight: '600' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: Spacing.md },
  headerRight: { flexDirection: 'column', alignItems: 'flex-end', gap: Spacing.xs },
  viewOnlyBadge: {
    backgroundColor: `${Colors.textSecondary}22`,
    borderWidth: 1,
    borderColor: `${Colors.textSecondary}44`,
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  viewOnlyText: { color: Colors.textSecondary, fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8 },
  pair: { color: Colors.textPrimary, fontSize: 24, fontWeight: '800', letterSpacing: 0.5 },
  assetClass: { color: Colors.textSecondary, fontSize: 13, marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.5 },
  directionBanner: { borderRadius: Radius.md, paddingVertical: Spacing.sm, alignItems: 'center', marginBottom: Spacing.md },
  directionText: { fontSize: 14, fontWeight: '700', letterSpacing: 1 },
  priceRow: { flexDirection: 'row', alignItems: 'center' },
  priceDivider: { width: 1, height: 40, backgroundColor: Colors.borderDefault, marginHorizontal: Spacing.sm },
  rrRow: { flexDirection: 'row', gap: Spacing.xl },
  rrCell: { gap: 4 },
  rrLabel: { color: Colors.textSecondary, fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  rrValue: { color: Colors.textPrimary, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  confidenceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.sm },
  confidenceLabel: { color: Colors.textSecondary, fontSize: 13 },
  confidencePill: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: Radius.md },
  confidenceValue: { fontSize: 14, fontWeight: '700' },
  aiSummary: { color: Colors.textSecondary, fontSize: 13, lineHeight: 20 },
  exitLesson: { color: Colors.textSecondary, fontSize: 13, lineHeight: 20, fontStyle: 'italic' },
  notesInput: { color: Colors.textPrimary, fontSize: 14, lineHeight: 20, minHeight: 72, backgroundColor: Colors.bgElevated, borderRadius: Radius.md, padding: Spacing.md, borderWidth: 1, borderColor: Colors.borderDefault },
  actions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.sm, flexWrap: 'wrap' },
  actionBtn: { flex: 1, minWidth: '45%', paddingVertical: 14, borderRadius: Radius.md, alignItems: 'center', borderWidth: 1 },
  approveBtn: { backgroundColor: `${Colors.accentGreen}22`, borderColor: `${Colors.accentGreen}55` },
  skipBtn: { backgroundColor: `${Colors.accentYellow}22`, borderColor: `${Colors.accentYellow}55` },
  missedBtn: { backgroundColor: `${Colors.textSecondary}22`, borderColor: `${Colors.textSecondary}44` },
  rejectBtn: { backgroundColor: `${Colors.accentOrange}22`, borderColor: `${Colors.accentOrange}55` },
  actionBtnText: { fontSize: 14, fontWeight: '700' },
  recordOutcomeBtn: { backgroundColor: Colors.accentBlue, borderRadius: Radius.md, paddingVertical: 16, alignItems: 'center', marginTop: Spacing.md },
  recordOutcomeText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  mutatingOverlay: { marginTop: Spacing.md, alignItems: 'center' },
  
  // Exit suggestions
  liveRContainer: {
    alignItems: 'center',
    paddingVertical: Spacing.sm,
  },
  liveRLabel: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: Spacing.xs,
  },
  liveRValue: {
    fontSize: 32,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  liveRPrice: {
    color: Colors.textSecondary,
    fontSize: 12,
    marginTop: Spacing.xs,
  },
  cardDivider: {
    height: 1,
    backgroundColor: Colors.borderDefault,
    marginVertical: Spacing.md,
  },
  exitNotAvailableText: {
    color: Colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    fontStyle: 'italic',
    paddingVertical: Spacing.sm,
  },
  suggestionDetails: {
    gap: Spacing.sm,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  suggestionBadge: {
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.md,
  },
  suggestionBadgeText: {
    fontSize: 12,
    fontWeight: '800',
  },
  suggestionConfidence: {
    color: Colors.textSecondary,
    fontSize: 13,
  },
  suggestionReasoning: {
    color: Colors.textPrimary,
    fontSize: 13,
    lineHeight: 18,
  },
  tapToExpandText: {
    color: Colors.accentBlue,
    fontSize: 12,
    fontWeight: '600',
    marginTop: Spacing.xs,
  },
  disclaimerText: {
    color: Colors.textSecondary,
    fontSize: 10,
    textAlign: 'center',
    marginTop: Spacing.md,
    fontStyle: 'italic',
  },
});

