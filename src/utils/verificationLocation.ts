import Geolocation from '@react-native-community/geolocation';

const MAX_FIX_AGE_MS = 15_000;
const MAX_ACCURACY_METERS = 100;

// A one-shot request can return the first coarse fix and stop. Keep listening
// briefly so a cold GPS has time to refine it, then always release the watch.
export const waitForVerificationLocation = (
  timeoutMs = 12_000,
): Promise<[number, number] | null> => new Promise((resolve) => {
  let watchId: number | null = null;
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const finish = (coordinate: [number, number] | null) => {
    if (finished) return;
    finished = true;
    if (timer) clearTimeout(timer);
    if (watchId !== null) Geolocation.clearWatch(watchId);
    resolve(coordinate);
  };

  const acceptPosition = (position: { coords?: { latitude?: number; longitude?: number; accuracy?: number }; timestamp?: number }) => {
    const latitude = Number(position.coords?.latitude);
    const longitude = Number(position.coords?.longitude);
    const accuracy = Number(position.coords?.accuracy);
    const timestamp = Number(position.timestamp);
    const ageMs = Date.now() - timestamp;
    if (
      !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > MAX_ACCURACY_METERS ||
      (timestamp > 0 && (ageMs > MAX_FIX_AGE_MS || ageMs < -5_000))
    ) return;

    finish([longitude, latitude]);
  };
  const handleError = (error: { code?: number }) => {
    // Cold GPS can emit a temporary POSITION_UNAVAILABLE or TIMEOUT
    // before its next fix. Only a permission denial ends this attempt.
    if (Number(error?.code) === 1) finish(null);
  };
  const options = {
    enableHighAccuracy: true,
    maximumAge: 0,
    distanceFilter: 0,
    interval: 1000,
    fastestInterval: 500,
    timeout: timeoutMs,
  };

  timer = setTimeout(() => finish(null), timeoutMs);
  try {
    watchId = Geolocation.watchPosition(acceptPosition, handleError, options);
  } catch {
    finish(null);
    return;
  }
  if (finished) {
    Geolocation.clearWatch(watchId);
    return;
  }

  // A one-shot request helps when the existing watcher suppresses stationary
  // updates. The network provider can also return a fresh accurate fix while
  // GPS is still waiting. Either callback must pass the same validation.
  try {
    Geolocation.getCurrentPosition(acceptPosition, handleError, options);
  } catch {
    // Keep the watcher and network request active.
  }
  if (!finished) {
    try {
      Geolocation.getCurrentPosition(acceptPosition, handleError, {
        ...options,
        enableHighAccuracy: false,
      });
    } catch {
      // Keep the watcher and GPS request active until the bounded timeout.
    }
  }
});
