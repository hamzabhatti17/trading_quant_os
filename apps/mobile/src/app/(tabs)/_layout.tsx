import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Modal, SafeAreaView } from 'react-native';

import { NotificationsPanel } from '../../components/notifications-panel';
import { useAppStore, selectUnreadCount } from '../../stores/app.store';
import { Colors } from '../../theme';

// ─── Badge component ─────────────────────────────────────────────────────────

function TabBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <View style={styles.badge}>
      <Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text>
    </View>
  );
}

// ─── Bell icon with badge (header right) ─────────────────────────────────────

function BellButton({ onPress }: { onPress: () => void }) {
  const unreadCount = useAppStore(selectUnreadCount);
  return (
    <TouchableOpacity onPress={onPress} style={styles.bellButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
      <View>
        <Ionicons name="notifications-outline" size={22} color={Colors.textPrimary} />
        <TabBadge count={unreadCount} />
      </View>
    </TouchableOpacity>
  );
}

// ─── Tab layout ──────────────────────────────────────────────────────────────

export default function TabLayout() {
  const pendingSignalsCount = useAppStore((s) => s.pendingSignalsCount);
  const [notifVisible, setNotifVisible] = useState(false);

  return (
    <>
      <Tabs
        screenOptions={{
          tabBarStyle: {
            backgroundColor: Colors.bgSurface,
            borderTopColor: Colors.borderDefault,
            borderTopWidth: 1,
            height: 60,
            paddingBottom: 8,
            paddingTop: 6,
          },
          tabBarActiveTintColor: Colors.accentBlue,
          tabBarInactiveTintColor: Colors.textSecondary,
          tabBarLabelStyle: {
            fontSize: 11,
            fontWeight: '600',
            marginTop: 2,
          },
          headerStyle: { backgroundColor: Colors.bgSurface },
          headerTintColor: Colors.textPrimary,
          headerTitleStyle: { fontWeight: '700', color: Colors.textPrimary },
          headerShadowVisible: false,
          // Bell icon on every tab header
          headerRight: () => <BellButton onPress={() => setNotifVisible(true)} />,
        }}
      >
        {/* ── Signals tab ── */}
        <Tabs.Screen
          name="signals"
          options={{
            title: 'Signals',
            tabBarIcon: ({ color, size }) => (
              <View>
                <Ionicons name="flash" size={size} color={color} />
                <TabBadge count={pendingSignalsCount} />
              </View>
            ),
            headerTitle: 'Signals',
            headerRight: () => (
              <View style={styles.signalsHeaderRight}>
                <Text style={styles.headerSubtext}>
                  {pendingSignalsCount > 0 ? `${pendingSignalsCount} pending` : 'All clear'}
                </Text>
                <BellButton onPress={() => setNotifVisible(true)} />
              </View>
            ),
          }}
        />

        {/* ── Strategies tab ── */}
        <Tabs.Screen
          name="strategies"
          options={{
            title: 'Strategies',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="layers" size={size} color={color} />
            ),
            headerTitle: 'Strategies',
          }}
        />

        {/* ── Performance tab ── */}
        <Tabs.Screen
          name="performance"
          options={{
            title: 'Performance',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="bar-chart" size={size} color={color} />
            ),
            headerTitle: 'Performance',
          }}
        />

        {/* ── Notifications tab ── */}
        <Tabs.Screen
          name="notifications"
          options={{
            title: 'Alerts',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="notifications" size={size} color={color} />
            ),
            headerTitle: 'System Alerts',
          }}
        />

        {/* ── More tab ── */}
        <Tabs.Screen
          name="more"
          options={{
            title: 'More',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="ellipsis-horizontal" size={size} color={color} />
            ),
            headerTitle: 'Settings & Status',
          }}
        />
      </Tabs>


      {/* Notifications modal drawer */}
      <Modal
        visible={notifVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setNotifVisible(false)}
      >
        <SafeAreaView style={styles.notifModal}>
          <View style={styles.notifHeader}>
            <Text style={styles.notifTitle}>Notifications</Text>
            <TouchableOpacity
              onPress={() => setNotifVisible(false)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
          </View>
          <NotificationsPanel />
        </SafeAreaView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    top: -4,
    right: -8,
    backgroundColor: Colors.accentOrange,
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 3,
  },
  badgeText: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '800',
    lineHeight: 12,
  },
  bellButton: {
    marginRight: 16,
    padding: 2,
  },
  signalsHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerSubtext: {
    color: Colors.textSecondary,
    fontSize: 12,
  },
  notifModal: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  notifHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDefault,
    backgroundColor: Colors.bgSurface,
  },
  notifTitle: {
    color: Colors.textPrimary,
    fontSize: 18,
    fontWeight: '700',
  },
});
