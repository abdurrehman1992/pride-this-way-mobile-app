import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';

type NativeLocationStatus = {
  type?: 'update' | 'unavailable';
  tracking?: boolean;
  locationEnabled?: boolean;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  speed?: number;
  timestamp?: number;
  taskRemovedWhileTracking?: boolean;
  taskRemovedAt?: number;
  taskRemovedTourId?: string;
};

export type NativeLocationSample = Required<Pick<
  NativeLocationStatus,
  'latitude' | 'longitude' | 'accuracy' | 'speed' | 'timestamp'
>>;

const nativeModule = NativeModules.TourLocation;
const localNotificationModule = NativeModules.TourLocalNotification;

export const isNativeTourLocationAvailable = Platform.OS === 'android' && Boolean(nativeModule);

export const startNativeTourLocation = async (
  tourId?: string | null,
): Promise<boolean> => {
  if (!isNativeTourLocationAvailable) return false;
  try {
    if (tourId && typeof nativeModule.setActiveTourId === 'function') {
      await nativeModule.setActiveTourId(tourId);
    }
    await nativeModule.startTracking();
    return true;
  } catch {
    return false;
  }
};

export const clearNativeTourTaskRemoval = async (): Promise<void> => {
  if (
    !isNativeTourLocationAvailable ||
    typeof nativeModule.clearTaskRemovalState !== 'function'
  ) {
    return;
  }
  try {
    await nativeModule.clearTaskRemovalState();
  } catch {
    // Reconciliation is idempotent and can safely run again next launch.
  }
};

export const stopNativeTourLocation = async (): Promise<void> => {
  if (!isNativeTourLocationAvailable) return;
  try {
    await nativeModule.stopTracking();
  } catch {
    // The service may already have stopped during process teardown.
  }
};

export const setTourNotificationDestination = async (destination: {
  id: string;
  latitude: number;
  longitude: number;
  title: string;
}): Promise<void> => {
  if (Platform.OS === 'android' && typeof nativeModule?.setNotificationDestination === 'function') {
    await nativeModule.setNotificationDestination(
      destination.id,
      destination.latitude,
      destination.longitude,
      destination.title,
    ).catch(() => undefined);
  }
};

export const clearTourNotificationDestination = async (): Promise<void> => {
  if (Platform.OS === 'android' && typeof nativeModule?.clearNotificationDestination === 'function') {
    await nativeModule.clearNotificationDestination().catch(() => undefined);
  }
};

export const checkTourNotificationProximity = async (fix: {
  coordinate: [number, number];
  accuracy: number;
  timestamp: number;
}): Promise<void> => {
  if (Platform.OS !== 'android' || typeof nativeModule?.checkNotificationDestination !== 'function') {
    return;
  }
  await nativeModule.checkNotificationDestination(
    fix.coordinate[1],
    fix.coordinate[0],
    fix.accuracy,
    fix.timestamp,
  ).catch(() => undefined);
};

export const showDestinationReadyNotification = async (title: string): Promise<void> => {
  if (Platform.OS !== 'ios' || typeof localNotificationModule?.showNotification !== 'function') {
    return;
  }
  await localNotificationModule
    .showNotification(
      'You can verify your visit',
      `${title} is within 100 meters. You can scan and verify it now.`,
    )
    .catch(() => undefined);
};

export const showMissedStopNotification = async (title: string, body: string): Promise<void> => {
  if (Platform.OS === 'android') {
    await nativeModule?.showMissedStopAlert?.(title, body).catch(() => undefined);
  } else if (Platform.OS === 'ios') {
    await localNotificationModule?.showMissedStop?.(title, body).catch(() => undefined);
  }
};

export const getNativeTourLocationStatus = async (): Promise<NativeLocationStatus | null> => {
  if (!isNativeTourLocationAvailable) return null;
  try {
    return await nativeModule.getStatus();
  } catch {
    return null;
  }
};

export const getNativeTourLocationSamples = async (
  sinceTimestamp: number,
): Promise<NativeLocationSample[]> => {
  if (!isNativeTourLocationAvailable || typeof nativeModule?.getRecentLocations !== 'function') return [];
  try {
    const samples = await nativeModule.getRecentLocations(sinceTimestamp);
    return Array.isArray(samples) ? samples : [];
  } catch {
    return [];
  }
};

export type NativeTrackingSession = {
  tourId: string;
  userId: string;
  sampleIntervalMs: number;
  sampleMinDistanceMeters: number;
  heartbeatIntervalMs: number;
  maxAccuracyMeters: number;
  backgroundGpsIntervalMs: number;
  backgroundGpsMinDistanceMeters: number;
};

// Firestore upload from the native service (TourTrackingUploader.kt). False on
// iOS and on Android builds made before the uploader existed.
export const isNativeTrackingAvailable =
  isNativeTourLocationAvailable && typeof nativeModule?.startTrackingSession === 'function';

export const startNativeTrackingSession = async (
  session: NativeTrackingSession,
): Promise<boolean> => {
  if (!isNativeTrackingAvailable) return false;
  try {
    await nativeModule.startTrackingSession(session);
    return true;
  } catch {
    return false;
  }
};

export const stopNativeTrackingSession = async (reason: string): Promise<void> => {
  if (!isNativeTrackingAvailable) return;
  try {
    await nativeModule.stopTrackingSession(reason);
  } catch {
    // Nothing to stop.
  }
};

export const subscribeToNativeTourLocation = (
  listener: (status: NativeLocationStatus) => void,
) => {
  if (!isNativeTourLocationAvailable) return { remove: () => undefined };
  return DeviceEventEmitter.addListener('TourLocationEvent', listener);
};
