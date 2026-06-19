import { SignalStatus, StrategyStatus } from '@quant-os/shared-types';
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

import { Colors, Radius } from '../theme';

type BadgeStatus = SignalStatus | StrategyStatus | string;

function getStatusColor(status: BadgeStatus): { bg: string; text: string } {
  switch (status) {
    // Signal statuses
    case SignalStatus.Generated:
    case SignalStatus.AIAnalyzed:
      return { bg: `${Colors.accentBlue}22`, text: Colors.accentBlue };
    case SignalStatus.PendingReview:
      return { bg: `${Colors.accentYellow}22`, text: Colors.accentYellow };
    case SignalStatus.Approved:
    case SignalStatus.Executed:
      return { bg: `${Colors.accentGreen}22`, text: Colors.accentGreen };
    case SignalStatus.ClosedWin:
      return { bg: `${Colors.accentGreen}22`, text: Colors.accentGreen };
    case SignalStatus.ClosedLoss:
      return { bg: `${Colors.accentOrange}22`, text: Colors.accentOrange };
    case SignalStatus.ClosedEarlyExit:
    case SignalStatus.ClosedBreakeven:
      return { bg: `${Colors.accentYellow}22`, text: Colors.accentYellow };
    case SignalStatus.Expired:
    case SignalStatus.Rejected:
    case SignalStatus.NotTakenMissed:
    case SignalStatus.NotTakenSkipped:
      return { bg: `${Colors.textSecondary}22`, text: Colors.textSecondary };

    // Strategy statuses
    case StrategyStatus.Active:
      return { bg: `${Colors.accentGreen}22`, text: Colors.accentGreen };
    case StrategyStatus.Degrading:
      return { bg: `${Colors.accentOrange}22`, text: Colors.accentOrange };
    case StrategyStatus.UnderReview:
      return { bg: `${Colors.accentYellow}22`, text: Colors.accentYellow };
    case StrategyStatus.ForwardTesting:
    case StrategyStatus.LiveApproved:
      return { bg: `${Colors.accentBlue}22`, text: Colors.accentBlue };
    case StrategyStatus.Retired:
      return { bg: `${Colors.textSecondary}22`, text: Colors.textSecondary };

    default:
      return { bg: `${Colors.textSecondary}22`, text: Colors.textSecondary };
  }
}

interface StatusBadgeProps {
  status: BadgeStatus;
  size?: 'sm' | 'md';
}

export function StatusBadge({ status, size = 'md' }: StatusBadgeProps) {
  const { bg, text } = getStatusColor(status);
  const isSmall = size === 'sm';

  return (
    <View style={[styles.badge, { backgroundColor: bg }, isSmall && styles.badgeSm]}>
      <Text style={[styles.text, { color: text }, isSmall && styles.textSm]}>
        {status}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.sm,
    alignSelf: 'flex-start',
  },
  badgeSm: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  text: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  textSm: {
    fontSize: 10,
  },
});
