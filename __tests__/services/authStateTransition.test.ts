const mockAuthState = {
  currentUser: null as { uid: string } | null,
  onAuthStateChanged: jest.fn(),
  signOut: jest.fn().mockResolvedValue(undefined),
};
const mockDocument = {
  onSnapshot: jest.fn(),
  get: jest.fn(),
};

jest.mock('@react-native-firebase/auth', () => ({
  __esModule: true,
  default: () => mockAuthState,
}));
jest.mock('@react-native-firebase/firestore', () => ({
  __esModule: true,
  default: () => ({ collection: () => ({ doc: () => mockDocument }) }),
}));
jest.mock('../../src/utils/nativeTourLocation', () => ({
  stopNativeTourLocation: jest.fn(),
}));
jest.mock('../../src/services/pushNotificationService', () => ({
  unregisterPushToken: jest.fn(),
}));
jest.mock('../../src/services/tourTrackingService', () => ({
  stopTourTrackingForSignOut: jest.fn(),
}));

describe('auth state transition during signup', () => {
  it('does not sign out for an early missing profile or a stale cached snapshot', async () => {
    let authChanged: ((user: any) => void) | undefined;
    let profileChanged: ((snapshot: any) => Promise<void>) | undefined;
    mockAuthState.onAuthStateChanged.mockImplementation((listener) => {
      authChanged = listener;
      return jest.fn();
    });
    mockDocument.onSnapshot.mockImplementation((listener) => {
      profileChanged = listener;
      return jest.fn();
    });
    mockAuthState.signOut.mockClear();

    const { subscribeToAuthState } = require('../../src/services/authService');
    const sessions: any[] = [];
    let pending = true;
    const unsubscribe = subscribeToAuthState(
      (session: any) => sessions.push(session),
      () => pending
    );

    const user = {
      uid: 'new-user',
      email: 'new@example.com',
      displayName: 'New User',
      getIdToken: jest.fn().mockResolvedValue('token'),
    };
    authChanged?.(user);
    await profileChanged?.({ exists: () => false });
    expect(mockAuthState.signOut).not.toHaveBeenCalled();
    expect(sessions).toHaveLength(0);

    pending = false;
    mockDocument.get.mockResolvedValue({
      exists: () => true,
      data: () => ({ uid: user.uid, name: 'New User', email: user.email }),
    });
    await profileChanged?.({ exists: () => false });

    expect(mockAuthState.signOut).not.toHaveBeenCalled();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].user.id).toBe(user.uid);
    unsubscribe();
  });

  it('signs out when the profile is genuinely absent after auth settles', async () => {
    let authChanged: ((user: any) => void) | undefined;
    let profileChanged: ((snapshot: any) => Promise<void>) | undefined;
    mockAuthState.onAuthStateChanged.mockImplementation((listener) => {
      authChanged = listener;
      return jest.fn();
    });
    mockDocument.onSnapshot.mockImplementation((listener) => {
      profileChanged = listener;
      return jest.fn();
    });
    mockDocument.get.mockResolvedValue({ exists: () => false });
    mockAuthState.signOut.mockClear();

    const { subscribeToAuthState } = require('../../src/services/authService');
    const unsubscribe = subscribeToAuthState(jest.fn(), () => false);
    authChanged?.({ uid: 'missing-profile' });
    await profileChanged?.({ exists: () => false });

    expect(mockAuthState.signOut).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});

describe('logout', () => {
  it('signs out even when tracking cleanup never resolves', async () => {
    jest.useFakeTimers();
    try {
      const { logoutUser } = require('../../src/services/authService');
      const { stopTourTrackingForSignOut } = require('../../src/services/tourTrackingService');
      const { stopNativeTourLocation } = require('../../src/utils/nativeTourLocation');
      const { unregisterPushToken } = require('../../src/services/pushNotificationService');

      mockAuthState.currentUser = { uid: 'signed-in-user' };
      mockAuthState.signOut.mockClear();
      stopTourTrackingForSignOut.mockImplementation(() => new Promise(() => {}));
      stopNativeTourLocation.mockResolvedValue(undefined);
      unregisterPushToken.mockResolvedValue(undefined);

      const request = logoutUser();
      await jest.advanceTimersByTimeAsync(2000);
      await request;

      expect(mockAuthState.signOut).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
      mockAuthState.currentUser = null;
    }
  });
});
