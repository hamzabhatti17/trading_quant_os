import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  TextInput,
  Modal,
  Platform,
} from 'react-native';

import { BottomSheet } from '../components/bottom-sheet';
import {
  useStrategyDrafts,
  useApproveDraft,
  useRejectDraft,
  StrategyDraft,
} from '../hooks/use-strategies';
import { Colors, Radius, Spacing } from '../theme';

export default function AIDraftsScreen() {
  const router = useRouter();

  // ── Queries and Mutations ──
  const { data: drafts, isLoading, isError, refetch } = useStrategyDrafts();
  const approveDraft = useApproveDraft();
  const rejectDraft = useRejectDraft();

  // ── State for Expanded Details Sheet ──
  const [selectedDraft, setSelectedDraft] = useState<StrategyDraft | null>(null);
  const [detailsVisible, setDetailsVisible] = useState(false);

  // ── State for Rejection Modal ──
  const [rejectingDraft, setRejectingDraft] = useState<StrategyDraft | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectModalVisible, setRejectModalVisible] = useState(false);

  // ── Handlers ──
  const handleApprove = (draft: StrategyDraft) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      'Approve Strategy',
      `Are you sure you want to approve "${draft.name}" and compile it into a live trading strategy?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Approve & Deploy',
          style: 'default',
          onPress: () => {
            approveDraft.mutate(draft.id, {
              onSuccess: () => {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                Alert.alert('Success', 'Strategy created and compiled successfully!');
                void refetch();
              },
              onError: (err) => {
                Alert.alert('Deployment Failed', err.message || 'An unknown compilation error occurred.');
              },
            });
          },
        },
      ]
    );
  };

  const handleOpenReject = (draft: StrategyDraft) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRejectingDraft(draft);
    setRejectReason('');
    setRejectModalVisible(true);
  };

  const handleRejectConfirm = () => {
    if (!rejectingDraft) return;
    if (!rejectReason.trim()) {
      Alert.alert('Reason Required', 'Please provide a short reason for rejecting this hypothesis.');
      return;
    }

    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    rejectDraft.mutate(
      { id: rejectingDraft.id, reason: rejectReason },
      {
        onSuccess: () => {
          setRejectModalVisible(false);
          setRejectingDraft(null);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          Alert.alert('Rejected', 'Strategy draft has been sent back to the archive.');
          void refetch();
        },
        onError: (err) => {
          Alert.alert('Action Failed', err.message || 'Failed to reject draft.');
        },
      }
    );
  };

  const handleOpenDetails = (draft: StrategyDraft) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelectedDraft(draft);
    setDetailsVisible(true);
  };

  // ── Render States ──

  if (isLoading) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
            <Ionicons name="arrow-back" size={22} color={Colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>AI Strategy Drafts</Text>
        </View>
        <ScrollView style={styles.skeletonContainer}>
          {[1, 2, 3].map((key) => (
            <View key={key} style={styles.skeletonCard}>
              <View style={styles.skeletonTitle} />
              <View style={styles.skeletonRow} />
              <View style={styles.skeletonHypothesis} />
              <View style={styles.skeletonActions} />
            </View>
          ))}
        </ScrollView>
      </View>
    );
  }

  if (isError) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
            <Ionicons name="arrow-back" size={22} color={Colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>AI Strategy Drafts</Text>
        </View>
        <View style={styles.centered}>
          <Ionicons name="alert-circle-outline" size={48} color={Colors.accentOrange} />
          <Text style={styles.errorText}>Failed to load strategy drafts</Text>
          <TouchableOpacity onPress={() => void refetch()} style={styles.retryButton}>
            <Text style={styles.retryButtonText}>Retry Connection</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const pendingDrafts = drafts ? drafts.filter((d) => !d.is_approved) : [];

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Ionicons name="arrow-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.titleContainer}>
          <Text style={styles.headerTitle}>AI Strategy Drafts</Text>
          <View style={styles.countBadge}>
            <Text style={styles.countBadgeText}>{pendingDrafts.length} PENDING</Text>
          </View>
        </View>
      </View>

      {/* Main List */}
      <ScrollView
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      >
        {pendingDrafts.length === 0 ? (
          <View style={styles.emptyContainer}>
            <View style={styles.emptyIconCircle}>
              <Ionicons name="sparkles-outline" size={32} color={Colors.textSecondary} />
            </View>
            <Text style={styles.emptyTitle}>All caught up!</Text>
            <Text style={styles.emptyText}>
              No pending strategy drafts. AI is currently analyzing historical market regimes to generate new profitable rules.
            </Text>
          </View>
        ) : (
          pendingDrafts.map((draft) => (
            <TouchableOpacity
              key={draft.id}
              activeOpacity={0.8}
              onPress={() => handleOpenDetails(draft)}
              style={styles.card}
            >
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {draft.name}
                </Text>
                <View style={styles.expectedPill}>
                  <Text style={styles.expectedPillText}>
                    {draft.expected_rr?.toFixed(2)} Target RR
                  </Text>
                </View>
              </View>

              <Text style={styles.hypothesisText} numberOfLines={3} ellipsizeMode="tail">
                {draft.hypothesis}
              </Text>

              <View style={styles.divider} />

              <View style={styles.cardActions}>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.rejectBtn]}
                  onPress={() => handleOpenReject(draft)}
                >
                  <Text style={styles.rejectBtnText}>✕ Reject</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.approveBtn]}
                  onPress={() => handleApprove(draft)}
                  disabled={approveDraft.isPending}
                >
                  {approveDraft.isPending && <ActivityIndicator size="small" color="#fff" style={{ marginRight: 4 }} />}
                  <Text style={styles.approveBtnText}>✓ Approve & Deploy</Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>

      {/* ── Details Bottom Sheet ── */}
      {selectedDraft && (
        <BottomSheet
          visible={detailsVisible}
          onClose={() => setDetailsVisible(false)}
          title="Strategy Hypothesis Review"
          snapHeight={0.78}
          scrollable
        >
          <View style={detailsStyles.container}>
            <View style={detailsStyles.headerRow}>
              <Text style={detailsStyles.name}>{selectedDraft.name}</Text>
              <View style={detailsStyles.rrPill}>
                <Text style={detailsStyles.rrPillText}>
                  {selectedDraft.expected_rr?.toFixed(2)} Target RR
                </Text>
              </View>
            </View>

            <Text style={detailsStyles.sectionTitle}>HYPOTHESIS</Text>
            <Text style={detailsStyles.bodyText}>{selectedDraft.hypothesis}</Text>

            <Text style={[detailsStyles.sectionTitle, { marginTop: Spacing.lg }]}>AI REASONING</Text>
            <Text style={detailsStyles.bodyText}>{selectedDraft.reasoning}</Text>

            <View style={detailsStyles.pairsGrid}>
              <View style={detailsStyles.gridItem}>
                <Text style={detailsStyles.sectionTitle}>ASSETS RECOMMENDED</Text>
                <Text style={detailsStyles.metaText}>
                  {selectedDraft.pair_recommendation?.join(', ') || 'All major currency pairs'}
                </Text>
              </View>
              <View style={detailsStyles.gridItem}>
                <Text style={detailsStyles.sectionTitle}>SESSIONS RECOMMENDED</Text>
                <Text style={detailsStyles.metaText}>
                  {selectedDraft.session_recommendation?.join(', ') || 'New York, London'}
                </Text>
              </View>
            </View>

            <Text style={[detailsStyles.sectionTitle, { marginTop: Spacing.lg }]}>COMPILED SYSTEM RULES (JSON)</Text>
            <View style={detailsStyles.codeBlock}>
              <Text style={detailsStyles.codeText}>
                {JSON.stringify(selectedDraft.rules_json_draft, null, 2)}
              </Text>
            </View>

            <View style={detailsStyles.sheetActions}>
              <TouchableOpacity
                style={[detailsStyles.sheetBtn, detailsStyles.sheetReject]}
                onPress={() => {
                  setDetailsVisible(false);
                  handleOpenReject(selectedDraft);
                }}
              >
                <Text style={detailsStyles.rejectText}>✕ Reject</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[detailsStyles.sheetBtn, detailsStyles.sheetApprove]}
                onPress={() => {
                  setDetailsVisible(false);
                  handleApprove(selectedDraft);
                }}
              >
                <Text style={detailsStyles.approveText}>✓ Approve & Deploy</Text>
              </TouchableOpacity>
            </View>
          </View>
        </BottomSheet>
      )}

      {/* ── Custom Rejection Prompt Modal ── */}
      <Modal
        visible={rejectModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setRejectModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Reject Strategy Draft</Text>
            <Text style={styles.modalDesc}>
              Please explain why this strategy hypothesis is rejected. This feedback fine-tunes future drafts.
            </Text>

            <TextInput
              style={styles.modalInput}
              value={rejectReason}
              onChangeText={setRejectReason}
              placeholder="e.g. Stop loss is too wide, or session overlap is risky..."
              placeholderTextColor={Colors.textSecondary}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalCancel]}
                onPress={() => setRejectModalVisible(false)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalConfirm]}
                onPress={handleRejectConfirm}
                disabled={rejectDraft.isPending}
              >
                {rejectDraft.isPending ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.modalConfirmText}>Reject Draft</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const detailsStyles = StyleSheet.create({
  container: { paddingBottom: Spacing.xl },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: Spacing.md },
  name: { color: Colors.textPrimary, fontSize: 18, fontWeight: '800', flex: 1, marginRight: Spacing.md },
  rrPill: { backgroundColor: `${Colors.accentBlue}22`, borderRadius: Radius.sm, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: `${Colors.accentBlue}44` },
  rrPillText: { color: Colors.accentBlue, fontSize: 11, fontWeight: '700' },
  sectionTitle: { color: Colors.textSecondary, fontSize: 10, fontWeight: '800', letterSpacing: 0.8, marginBottom: 6 },
  bodyText: { color: Colors.textPrimary, fontSize: 14, lineHeight: 22, marginBottom: Spacing.md },
  pairsGrid: { flexDirection: 'row', gap: Spacing.md, marginVertical: Spacing.sm },
  gridItem: { flex: 1, backgroundColor: Colors.bgElevated, borderRadius: Radius.md, padding: Spacing.md, borderWidth: 1, borderColor: Colors.borderDefault },
  metaText: { color: Colors.textPrimary, fontSize: 13, fontWeight: '600', marginTop: 4 },
  codeBlock: { backgroundColor: '#0B0D13', borderRadius: Radius.md, padding: Spacing.md, borderWidth: 1, borderColor: Colors.borderDefault, marginVertical: Spacing.sm },
  codeText: { color: Colors.accentGreen, fontSize: 12, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', lineHeight: 18 },
  sheetActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.lg },
  sheetBtn: { flex: 1, height: 48, borderRadius: Radius.md, justifyContent: 'center', alignItems: 'center', borderWidth: 1 },
  sheetReject: { backgroundColor: `${Colors.accentOrange}22`, borderColor: `${Colors.accentOrange}55` },
  sheetApprove: { backgroundColor: Colors.accentBlue, borderColor: Colors.accentBlue },
  rejectText: { color: Colors.accentOrange, fontSize: 14, fontWeight: '700' },
  approveText: { color: '#fff', fontSize: 14, fontWeight: '700' },
});

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bgBase },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingTop: Platform.OS === 'ios' ? 56 : 40,
    paddingBottom: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDefault,
    backgroundColor: Colors.bgBase,
  },
  backButton: { padding: Spacing.xs, marginRight: Spacing.sm },
  titleContainer: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flex: 1 },
  headerTitle: { color: Colors.textPrimary, fontSize: 18, fontWeight: '800' },
  countBadge: { backgroundColor: Colors.bgElevated, paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radius.sm },
  countBadgeText: { color: Colors.textSecondary, fontSize: 10, fontWeight: '700' },
  listContent: { padding: Spacing.lg, paddingBottom: Spacing.xxl },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: Spacing.md, padding: Spacing.xl },
  errorText: { color: Colors.textSecondary, fontSize: 15 },
  retryButton: { backgroundColor: Colors.accentBlue, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm, borderRadius: Radius.md },
  retryButtonText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  emptyContainer: { flex: 1, alignItems: 'center', paddingVertical: 80, paddingHorizontal: Spacing.xl, borderRadius: Radius.lg, backgroundColor: '#131922', borderWidth: 1, borderColor: Colors.borderDefault, marginTop: Spacing.xl },
  emptyIconCircle: { width: 64, height: 64, borderRadius: 32, backgroundColor: Colors.bgElevated, justifyContent: 'center', alignItems: 'center', marginBottom: Spacing.md },
  emptyTitle: { color: Colors.textPrimary, fontSize: 16, fontWeight: '800', marginBottom: Spacing.xs },
  emptyText: { color: Colors.textSecondary, fontSize: 13, lineHeight: 20, textAlign: 'center' },

  // Draft Cards
  card: {
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
    marginBottom: Spacing.md,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.sm },
  cardTitle: { color: Colors.textPrimary, fontSize: 15, fontWeight: '700', flex: 1, marginRight: Spacing.sm },
  expectedPill: { backgroundColor: `${Colors.accentBlue}22`, borderRadius: Radius.sm, paddingHorizontal: 8, paddingVertical: 2 },
  expectedPillText: { color: Colors.accentBlue, fontSize: 10, fontWeight: '700' },
  hypothesisText: { color: Colors.textSecondary, fontSize: 13, lineHeight: 18, marginBottom: Spacing.md },
  divider: { height: 1, backgroundColor: Colors.borderDefault, marginBottom: Spacing.md },
  cardActions: { flexDirection: 'row', gap: Spacing.sm },
  actionBtn: { flex: 1, height: 38, borderRadius: Radius.sm, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', borderWidth: 1 },
  rejectBtn: { backgroundColor: `${Colors.accentOrange}11`, borderColor: `${Colors.accentOrange}44` },
  rejectBtnText: { color: Colors.accentOrange, fontSize: 12, fontWeight: '700' },
  approveBtn: { backgroundColor: `${Colors.accentGreen}11`, borderColor: `${Colors.accentGreen}44` },
  approveBtnText: { color: Colors.accentGreen, fontSize: 12, fontWeight: '700' },

  // Rejection Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.7)', justifyContent: 'center', alignItems: 'center', padding: Spacing.xl },
  modalContent: { backgroundColor: Colors.bgSurface, borderRadius: Radius.xl, borderWidth: 1, borderColor: Colors.borderDefault, padding: Spacing.xl, width: '100%', maxWidth: 360, gap: Spacing.md },
  modalTitle: { color: Colors.textPrimary, fontSize: 16, fontWeight: '800' },
  modalDesc: { color: Colors.textSecondary, fontSize: 13, lineHeight: 18 },
  modalInput: { color: Colors.textPrimary, fontSize: 13, minHeight: 72, backgroundColor: Colors.bgElevated, borderRadius: Radius.md, padding: Spacing.md, borderWidth: 1, borderColor: Colors.borderDefault },
  modalButtons: { flexDirection: 'row', gap: Spacing.sm },
  modalBtn: { flex: 1, height: 42, borderRadius: Radius.md, justifyContent: 'center', alignItems: 'center' },
  modalCancel: { backgroundColor: Colors.bgElevated, borderWidth: 1, borderColor: Colors.borderDefault },
  modalCancelText: { color: Colors.textPrimary, fontWeight: '600', fontSize: 13 },
  modalConfirm: { backgroundColor: Colors.accentOrange },
  modalConfirmText: { color: '#fff', fontWeight: '700', fontSize: 13 },

  // Skeleton
  skeletonContainer: { padding: Spacing.lg },
  skeletonCard: { backgroundColor: Colors.bgSurface, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.borderDefault, padding: Spacing.md, marginBottom: Spacing.md, gap: Spacing.md },
  skeletonTitle: { height: 18, width: '60%', backgroundColor: Colors.bgElevated, borderRadius: 4 },
  skeletonRow: { height: 12, width: '40%', backgroundColor: Colors.bgElevated, borderRadius: 4 },
  skeletonHypothesis: { height: 48, width: '100%', backgroundColor: Colors.bgElevated, borderRadius: 4 },
  skeletonActions: { height: 38, width: '100%', backgroundColor: Colors.bgElevated, borderRadius: 4 },
});
