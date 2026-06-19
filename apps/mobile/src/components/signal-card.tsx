import { Signal, SignalStatus } from '@quant-os/shared-types';
import React, { useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  PanResponder,
  Dimensions,
} from 'react-native';

import { Colors, Radius, Spacing } from '../theme';

import { StatusBadge } from './status-badge';

const SCREEN_WIDTH = Dimensions.get('window').width;
const SWIPE_THRESHOLD = SCREEN_WIDTH * 0.3;

interface SignalCardProps {
  signal: Signal;
  onPress: () => void;
  onApprove?: () => void;
  onSkip?: () => void;
}

function timeAgo(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function SignalCard({ signal, onPress, onApprove, onSkip }: SignalCardProps) {
  const isPending = signal.status === SignalStatus.PendingReview;
  const translateX = useRef(new Animated.Value(0)).current;
  const actionOpacity = useRef(new Animated.Value(0)).current;

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gestureState) =>
        isPending && Math.abs(gestureState.dx) > 10 && Math.abs(gestureState.dy) < 20,

      onPanResponderMove: (_, gestureState) => {
        translateX.setValue(gestureState.dx);
        actionOpacity.setValue(Math.min(Math.abs(gestureState.dx) / SWIPE_THRESHOLD, 1));
      },

      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dx > SWIPE_THRESHOLD) {
          // Swipe right → Approve
          Animated.timing(translateX, {
            toValue: SCREEN_WIDTH,
            duration: 200,
            useNativeDriver: true,
          }).start(() => {
            translateX.setValue(0);
            actionOpacity.setValue(0);
            onApprove?.();
          });
        } else if (gestureState.dx < -SWIPE_THRESHOLD) {
          // Swipe left → Skip
          Animated.timing(translateX, {
            toValue: -SCREEN_WIDTH,
            duration: 200,
            useNativeDriver: true,
          }).start(() => {
            translateX.setValue(0);
            actionOpacity.setValue(0);
            onSkip?.();
          });
        } else {
          // Snap back
          Animated.spring(translateX, {
            toValue: 0,
            useNativeDriver: true,
            tension: 100,
            friction: 8,
          }).start();
          Animated.timing(actionOpacity, {
            toValue: 0,
            duration: 150,
            useNativeDriver: true,
          }).start();
        }
      },
    })
  ).current;

  return (
    <View style={styles.wrapper}>
      {/* Swipe action hints (behind the card) */}
      {isPending && (
        <Animated.View style={[styles.actionHints, { opacity: actionOpacity }]}>
          <View style={[styles.actionHint, styles.approveHint]}>
            <Text style={styles.actionHintText}>✓ Approve</Text>
          </View>
          <View style={[styles.actionHint, styles.skipHint]}>
            <Text style={styles.actionHintText}>✕ Skip</Text>
          </View>
        </Animated.View>
      )}

      <Animated.View
        style={{ transform: [{ translateX }] }}
        {...(isPending ? panResponder.panHandlers : {})}
      >
        <TouchableOpacity
          onPress={onPress}
          activeOpacity={0.85}
          style={styles.card}
        >
          {/* Header row */}
          <View style={styles.headerRow}>
            <View style={styles.pairGroup}>
              <Text style={styles.pair}>{signal.pair}</Text>
              <Text style={styles.assetClass}>{signal.asset_class}</Text>
            </View>
            <StatusBadge status={signal.status} size="sm" />
          </View>

          {/* Direction + RR row */}
          <View style={styles.metaRow}>
            <View style={[
              styles.directionBadge,
              { backgroundColor: signal.direction === 'long' ? `${Colors.accentGreen}22` : `${Colors.accentOrange}22` }
            ]}>
              <Text style={[
                styles.directionText,
                { color: signal.direction === 'long' ? Colors.accentGreen : Colors.accentOrange }
              ]}>
                {signal.direction?.toUpperCase()}
              </Text>
            </View>

            <Text style={styles.rr}>
              RR {signal.planned_rr?.toFixed(1)}
              {signal.actual_rr != null ? ` → ${signal.actual_rr.toFixed(1)}` : ''}
            </Text>

            {signal.ai_confidence != null && (
              <View style={styles.confidencePill}>
                <Text style={styles.confidenceText}>
                  AI {Math.round(signal.ai_confidence)}%
                </Text>
              </View>
            )}
          </View>

          {/* Footer row */}
          <View style={styles.footerRow}>
            <Text style={styles.session}>{signal.session}</Text>
            <Text style={styles.timeAgo}>{timeAgo(signal.triggered_at)}</Text>
          </View>
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginHorizontal: Spacing.lg,
    marginBottom: Spacing.sm,
    position: 'relative',
  },
  actionHints: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderRadius: Radius.lg,
    overflow: 'hidden',
  },
  actionHint: {
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: Spacing.lg,
  },
  approveHint: {
    backgroundColor: Colors.accentGreen,
    alignItems: 'flex-start',
  },
  skipHint: {
    backgroundColor: Colors.accentOrange,
    alignItems: 'flex-end',
  },
  actionHintText: {
    color: Colors.bgBase,
    fontWeight: '700',
    fontSize: 14,
  },
  card: {
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pairGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  pair: {
    color: Colors.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  assetClass: {
    color: Colors.textSecondary,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  directionBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.sm,
  },
  directionText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  rr: {
    color: Colors.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  confidencePill: {
    backgroundColor: `${Colors.accentBlue}22`,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.sm,
    marginLeft: 'auto',
  },
  confidenceText: {
    color: Colors.accentBlue,
    fontSize: 11,
    fontWeight: '600',
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  session: {
    color: Colors.textSecondary,
    fontSize: 11,
    textTransform: 'capitalize',
  },
  timeAgo: {
    color: Colors.textSecondary,
    fontSize: 11,
  },
});
