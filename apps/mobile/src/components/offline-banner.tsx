import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

import { Colors, Spacing } from '../theme';

interface OfflineBannerProps {
  onRetry?: () => void;
}

export function OfflineBanner({ onRetry }: OfflineBannerProps) {
  return (
    <View style={styles.container}>
      <Text style={styles.text}>⚠ Offline — API unreachable</Text>
      {onRetry && (
        <TouchableOpacity onPress={onRetry} style={styles.button}>
          <Text style={styles.buttonText}>Retry</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: Colors.accentOrange,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  text: {
    color: Colors.bgBase,
    fontSize: 13,
    fontWeight: '600',
  },
  button: {
    backgroundColor: Colors.bgBase,
    paddingHorizontal: Spacing.md,
    paddingVertical: 4,
    borderRadius: 6,
  },
  buttonText: {
    color: Colors.accentOrange,
    fontSize: 12,
    fontWeight: '700',
  },
});
