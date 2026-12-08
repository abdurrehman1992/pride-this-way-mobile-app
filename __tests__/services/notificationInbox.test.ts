import AsyncStorage from '@react-native-async-storage/async-storage';
import { recordInboxNotification, subscribeToLocalInbox } from '../../src/services/notificationInbox';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

test('keeps inbox writes ordered, deduplicated, and scoped to the signed-in account', async () => {
  await AsyncStorage.clear();
  const onItems = jest.fn();
  const unsubscribe = subscribeToLocalInbox('user-a', onItems);
  const first = { id: 'push-1', title: 'Tour update', body: 'Open your tour.', createdAt: 100 };
  const second = { id: 'visit-1', title: 'Visit completed', body: 'Museum', createdAt: 200 };

  await Promise.all([
    recordInboxNotification('user-a', first),
    recordInboxNotification('user-a', second),
    recordInboxNotification('user-a', first),
    recordInboxNotification('user-b', { ...second, id: 'other-visit' }),
  ]);

  expect(onItems).toHaveBeenLastCalledWith([second, first]);
  expect(JSON.parse((await AsyncStorage.getItem('notification-inbox:user-b'))!))
    .toEqual([{ ...second, id: 'other-visit' }]);
  unsubscribe();
});
