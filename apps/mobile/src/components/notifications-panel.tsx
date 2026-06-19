/**
 * Notifications panel — shared between the old tab and the new modal drawer.
 */
import React from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';

import { useAppStore, AppNotification, selectUnreadCount } from '../stores/app.store';
import { Colors, Radius, Spacing } from '../theme';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function notifIcon(type: AppNotification['type']): string {
  switch (type) {
    case 'signal_new': return '⚡';
    case 'signal_ai_analyzed': return '🤖';
    case 'strategy_degrading': return '⚠️';
    case 'strategy_status_changed': return '🔄';
    case 'exit_analyzed': return '📊';
    default: return 'ℹ️';
  }
}

function notifAccentColor(type: AppNotification['type']): string {
  switch (type) {
    case 'signal_new': return Colors.accentBlue;
    case 'signal_ai_analyzed': return Colors.accentBlue;
    case 'strategy_degrading': return Colors.accentOrange;
    case 'strategy_status_changed': return Colors.accentYellow;
    case 'exit_analyzed': return Colors.accentGreen;
    default: return Colors.textSecondary;
  }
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

// ─── Row ─────────────────────────────────────────────────────────────────────

function NotificationRow({
  notification,
  onPress,
}: {
  notification: AppNotification;
  onPress: () => void;
}) {
  const accent = notifAccentColor(notification.type);

  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      style={[styles.row, !notification.read && styles.rowUnread]}
    >
      <View style={[styles.iconContainer, { backgroundColor: `${accent}22` }]}>
        <Text style={styles.icon}>{notifIcon(notification.type)}</Text>
      </View>

      <View style={styles.content}>
        <View style={styles.titleRow}>
          <Text style={styles.title} numberOfLines={1}>
            {notification.title}
          </Text>
          {!notification.read && <View style={[styles.unreadDot, { backgroundColor: accent }]} />}
        </View>
        <Text style={styles.body} numberOfLines={2}>
          {notification.body}
        </Text>
        <Text style={styles.time}>{timeAgo(notification.timestamp)}</Text>
      </View>
    </TouchableOpacity>
  );
}

// ─── Panel ───────────────────────────────────────────────────────────────────

export function NotificationsPanel() {
  const notifications = useAppStore((s) => s.notifications);
  const unreadCount = useAppStore(selectUnreadCount);
  const markRead = useAppStore((s) => s.markRead);
  const markAllRead = useAppStore((s) => s.markAllRead);
  const clearNotifications = useAppStore((s) => s.clearNotifications);

  return (
    <View style={styles.container}>
      {notifications.length > 0 && (
        <View style={styles.actionBar}>
          {unreadCount > 0 && (
            <TouchableOpacity onPress={markAllRead} style={styles.actionButton}>
              <Text style={styles.actionButtonText}>Mark all read</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={clearNotifications} style={styles.actionButton}>
            <Text style={[styles.actionButtonText, { color: Colors.accentOrange }]}>
              Clear all
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        data={notifications}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyIcon}>🔔</Text>
            <Text style={styles.emptyText}>No notifications yet</Text>
            <Text style={styles.emptySubtext}>
              Signal alerts and strategy updates will appear here
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <NotificationRow
            notification={item}
            onPress={() => markRead(item.id)}
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  actionBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDefault,
  },
  actionButton: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
  },
  actionButtonText: {
    color: Colors.accentBlue,
    fontSize: 13,
    fontWeight: '600',
  },
  list: {
    padding: Spacing.lg,
    gap: Spacing.sm,
    paddingBottom: Spacing.xxl,
  },
  row: {
    flexDirection: 'row',
    backgroundColor: Colors.bgSurface,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.borderDefault,
    padding: Spacing.md,
    gap: Spacing.md,
    alignItems: 'flex-start',
  },
  rowUnread: {
    borderColor: `${Colors.accentBlue}44`,
    backgroundColor: `${Colors.accentBlue}08`,
  },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  icon: {
    fontSize: 18,
  },
  content: {
    flex: 1,
    gap: 3,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  title: {
    color: Colors.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    flexShrink: 0,
  },
  body: {
    color: Colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  time: {
    color: Colors.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  empty: {
    paddingTop: 80,
    alignItems: 'center',
    gap: Spacing.sm,
  },
  emptyIcon: {
    fontSize: 40,
    marginBottom: Spacing.sm,
  },
  emptyText: {
    color: Colors.textPrimary,
    fontSize: 16,
    fontWeight: '600',
  },
  emptySubtext: {
    color: Colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    paddingHorizontal: Spacing.xxl,
  },
});
