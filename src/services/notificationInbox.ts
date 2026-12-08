import AsyncStorage from '@react-native-async-storage/async-storage';

export type InboxNotification = {
  id: string;
  title: string;
  body: string;
  createdAt: number;
};

const LIMIT = 60;
const listeners = new Map<string, Set<(items: InboxNotification[]) => void>>();
let pendingWrite: Promise<void> = Promise.resolve();

export const mergeInboxNotifications = (...lists: InboxNotification[][]) =>
  [...new Map(lists.flat().map(item => [item.id, item])).values()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, LIMIT);

export const parseInboxNotifications = (value: unknown): InboxNotification[] =>
  Array.isArray(value) ? value.filter((item): item is InboxNotification =>
    typeof item?.id === 'string' && typeof item.title === 'string' &&
    typeof item.body === 'string' && typeof item.createdAt === 'number' &&
    Number.isFinite(item.createdAt) && Math.abs(item.createdAt) <= 8.64e15,
  ) : [];

const inboxKey = (userId: string) => `notification-inbox:${userId}`;

const readInbox = async (userId: string) => {
  const raw = await AsyncStorage.getItem(inboxKey(userId));
  if (!raw) return [];
  try {
    return parseInboxNotifications(JSON.parse(raw));
  } catch {
    return [];
  }
};

export const recordInboxNotification = (
  userId: string | undefined,
  item: Omit<InboxNotification, 'createdAt'> & { createdAt?: number },
): Promise<void> => {
  if (!userId) return Promise.resolve();
  pendingWrite = pendingWrite.then(async () => {
    const items = mergeInboxNotifications(await readInbox(userId), [{
      ...item,
      createdAt: item.createdAt ?? Date.now(),
    }]);
    await AsyncStorage.setItem(inboxKey(userId), JSON.stringify(items));
    listeners.get(userId)?.forEach(listener => listener(items));
  }).catch(error => console.warn('[Notifications] Could not save inbox item', error));
  return pendingWrite;
};

export const subscribeToLocalInbox = (userId: string, onItems: (items: InboxNotification[]) => void) => {
  let callbacks = listeners.get(userId);
  if (!callbacks) {
    callbacks = new Set();
    listeners.set(userId, callbacks);
  }
  let receivedUpdate = false;
  const listener = (items: InboxNotification[]) => {
    receivedUpdate = true;
    onItems(items);
  };
  callbacks.add(listener);
  void readInbox(userId).then(items => {
    if (!receivedUpdate && callbacks.has(listener)) listener(items);
  }).catch(() => {
    if (!receivedUpdate && callbacks.has(listener)) listener([]);
  });
  return () => {
    callbacks.delete(listener);
    if (!callbacks.size) listeners.delete(userId);
  };
};
