import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, AppState, NativeModules, SectionList, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSelector } from 'react-redux';
import ActionTouchable from '../../components/common/ActionTouchable';
import { COLORS } from '../../constants/colors';
import { FONT_FAMILY } from '../../constants/fonts';
import { EarnedPointIcon, LocationIcon, Notification, RedHeartIcon } from '../../constants/icons';
import type { RootState } from '../../Redux/store';
import { subscribeToTrackingNotifications } from '../../services/pushNotificationService';
import {
  mergeInboxNotifications,
  parseInboxNotifications,
  subscribeToLocalInbox,
  type InboxNotification,
} from '../../services/notificationInbox';

function NotificationRow({ item }: { item: InboxNotification }) {
  const isFavorite = item.id.startsWith('favorite:');
  const isVisit = item.id.startsWith('place-visit:') || item.id.startsWith('event-visit:');
  const isLocationAlert = /^(arrival|missed|native):/.test(item.id) || /^(Location tracking|Visit still pending|You can verify your visit)/i.test(item.title);
  const Icon = isFavorite ? RedHeartIcon : isVisit ? EarnedPointIcon : isLocationAlert ? LocationIcon : Notification;
  const time = new Date(item.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

  return (
    <View style={styles.notification}>
      <View style={[
        styles.iconTile,
        isFavorite && styles.favoriteTile,
        isVisit && styles.visitTile,
      ]}>
        <Icon width={20} height={20} />
      </View>
      <View style={styles.notificationContent}>
        <Text style={styles.notificationTitle}>{item.title}</Text>
        {!!item.body && <Text style={styles.notificationBody}>{item.body}</Text>}
        <Text style={styles.timestamp}>{time}</Text>
      </View>
    </View>
  );
}

function NotificationList({ userId }: { userId: string }) {
  const [remoteItems, setRemoteItems] = useState<InboxNotification[] | null>(null);
  const [localItems, setLocalItems] = useState<InboxNotification[] | null>(null);
  const [nativeItems, setNativeItems] = useState<InboxNotification[]>([]);

  useEffect(() => subscribeToTrackingNotifications(
    userId,
    setRemoteItems,
    () => setRemoteItems(items => items ?? []),
  ), [userId]);
  useEffect(() => subscribeToLocalInbox(userId, setLocalItems), [userId]);

  useFocusEffect(useCallback(() => {
    const nativeInbox = NativeModules.TourLocation;
    if (typeof nativeInbox?.getInboxNotifications !== 'function') return;
    let active = true;
    const loadNative = async () => {
      try {
        const raw = await nativeInbox.getInboxNotifications(userId);
        if (active) setNativeItems(parseInboxNotifications(JSON.parse(raw)));
      } catch {
        // App and server inbox items remain available.
      }
    };
    void loadNative();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void loadNative();
    }, 4_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [userId]));

  const notifications = useMemo(
    () => {
      const distinctLocalItems = (localItems ?? []).filter(item =>
        !item.id.startsWith('push:tracking:') ||
        !remoteItems?.some(remote => remote.title === item.title && remote.body === item.body &&
          Math.abs(remote.createdAt - item.createdAt) < 120_000),
      );
      return mergeInboxNotifications(distinctLocalItems, nativeItems, remoteItems ?? []);
    },
    [remoteItems, localItems, nativeItems],
  );

  if (!notifications.length && !localItems && !remoteItems) {
    return <ActivityIndicator style={styles.center} color={COLORS.BUTTON_COLOR} />;
  }

  if (!notifications.length) {
    return (
      <View style={styles.center}>
        <View style={[styles.iconTile, styles.emptyIcon]}>
          <Notification width={28} height={28} />
        </View>
        <Text style={styles.emptyTitle}>No notifications yet</Text>
      </View>
    );
  }

  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const sections = new Map<string, { title: string; data: InboxNotification[] }>();
  for (const item of notifications) {
    const date = new Date(item.createdAt);
    const key = date.toDateString();
    const existing = sections.get(key);
    if (existing) {
      existing.data.push(item);
    } else {
      const title = key === today.toDateString() ? 'Today'
        : key === yesterday.toDateString() ? 'Yesterday'
          : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      sections.set(key, { title, data: [item] });
    }
  }

  return (
    <SectionList
      sections={[...sections.values()]}
      contentContainerStyle={styles.list}
      stickySectionHeadersEnabled={false}
      keyExtractor={(item) => item.id}
      renderSectionHeader={({ section }) => (
        <Text accessibilityRole="header" style={styles.sectionTitle}>{section.title}</Text>
      )}
      renderItem={({ item }) => <NotificationRow item={item} />}
    />
  );
}

export default function Notifications() {
  const navigation = useNavigation();
  const userId = useSelector((state: RootState) => state.auth.user?.id);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <ActionTouchable
          style={styles.back}
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={navigation.goBack}
        >
          <View style={styles.backChevron} />
        </ActionTouchable>
        <Text accessibilityRole="header" style={styles.title}>Notifications</Text>
      </View>
      <View style={styles.content}>
        {userId ? <NotificationList key={userId} userId={userId} /> : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F4F7FB',
  },
  header: {
    minHeight: 70,
    paddingHorizontal: 20,
    paddingVertical: 10,
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
    backgroundColor: COLORS.WHITE,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#DCE5EF',
  },
  back: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#ECF3FA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backChevron: {
    width: 10,
    height: 10,
    borderLeftWidth: 2,
    borderBottomWidth: 2,
    borderColor: COLORS.PRIMARY,
    transform: [{ rotate: '45deg' }],
    marginLeft: 4,
  },
  title: {
    color: COLORS.PRIMARY,
    fontSize: 26,
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
  },
  content: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: 22,
    marginBottom: 14,
  },
  emptyTitle: {
    color: COLORS.PRIMARY,
    fontSize: 18,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
  },
  list: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 20,
  },
  sectionTitle: {
    color: '#4F6278',
    fontSize: 14,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
    marginTop: 14,
    marginBottom: 8,
    marginHorizontal: 4,
  },
  notification: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: COLORS.WHITE,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E0E8F1',
    padding: 14,
    marginBottom: 8,
    gap: 12,
  },
  iconTile: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: '#EAF3FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  favoriteTile: {
    backgroundColor: '#FDECF1',
  },
  visitTile: {
    backgroundColor: '#E9F7EE',
  },
  notificationContent: {
    flex: 1,
    gap: 4,
  },
  notificationTitle: {
    color: COLORS.TEXT_PRIMARY,
    fontSize: 16,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
  },
  notificationBody: {
    color: COLORS.TEXT_SECONDARY,
    fontSize: 14,
    lineHeight: 20,
    fontFamily: FONT_FAMILY.InterTight_Regular,
  },
  timestamp: {
    color: '#64748B',
    fontSize: 12,
    fontFamily: FONT_FAMILY.InterTight_Medium,
    marginTop: 2,
  },
});
