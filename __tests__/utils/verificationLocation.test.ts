import Geolocation from '@react-native-community/geolocation';
import { waitForVerificationLocation } from '../../src/utils/verificationLocation';

jest.mock('@react-native-community/geolocation', () => ({
  watchPosition: jest.fn(),
  getCurrentPosition: jest.fn(),
  clearWatch: jest.fn(),
}));

const watchPosition = Geolocation.watchPosition as jest.Mock;
const getCurrentPosition = Geolocation.getCurrentPosition as jest.Mock;
const clearWatch = Geolocation.clearWatch as jest.Mock;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  getCurrentPosition.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.useRealTimers();
});

it('waits through a coarse fix and accepts the next accurate fix', async () => {
  let onPosition: (position: any) => void = () => {};
  watchPosition.mockImplementation((success) => {
    onPosition = success;
    return 7;
  });

  const result = waitForVerificationLocation();
  onPosition({ coords: { longitude: 74.3, latitude: 31.5, accuracy: 180 }, timestamp: Date.now() });
  expect(clearWatch).not.toHaveBeenCalled();

  onPosition({ coords: { longitude: 74.3, latitude: 31.5, accuracy: 18 }, timestamp: Date.now() });
  await expect(result).resolves.toEqual([74.3, 31.5]);
  expect(clearWatch).toHaveBeenCalledWith(7);
  expect(jest.getTimerCount()).toBe(0);
});

it('accepts a fresh one-shot fix when the watcher has not updated', async () => {
  watchPosition.mockReturnValue(10);
  let onPosition: (position: any) => void = () => {};
  getCurrentPosition.mockImplementation((success) => {
    onPosition = success;
    return Promise.resolve();
  });

  const result = waitForVerificationLocation();
  onPosition({ coords: { longitude: 74.3, latitude: 31.5, accuracy: 12 }, timestamp: Date.now() });

  await expect(result).resolves.toEqual([74.3, 31.5]);
  expect(clearWatch).toHaveBeenCalledWith(10);
});

it('uses a fresh network-assisted fix when GPS has not updated', async () => {
  watchPosition.mockReturnValue(11);
  let networkPosition: (position: any) => void = () => {};
  getCurrentPosition.mockImplementation((success, _error, options) => {
    if (options.enableHighAccuracy === false) networkPosition = success;
  });

  const result = waitForVerificationLocation();
  networkPosition({
    coords: { longitude: 74.3, latitude: 31.5, accuracy: 45 },
    timestamp: Date.now(),
  });

  await expect(result).resolves.toEqual([74.3, 31.5]);
  expect(getCurrentPosition).toHaveBeenCalledTimes(2);
  expect(clearWatch).toHaveBeenCalledWith(11);
});

it('ignores transient GPS errors and stops after the bounded wait', async () => {
  let onError: (error: any) => void = () => {};
  watchPosition.mockImplementation((_success, error) => {
    onError = error;
    return 8;
  });

  const result = waitForVerificationLocation();
  onError({ code: 2 });
  await jest.advanceTimersByTimeAsync(12_000);

  await expect(result).resolves.toBeNull();
  expect(clearWatch).toHaveBeenCalledWith(8);
});

it('rejects an old fix even when its accuracy is good', async () => {
  let onPosition: (position: any) => void = () => {};
  watchPosition.mockImplementation((success) => {
    onPosition = success;
    return 9;
  });

  const result = waitForVerificationLocation();
  onPosition({ coords: { longitude: 74.3, latitude: 31.5, accuracy: 10 }, timestamp: Date.now() - 60_000 });
  expect(clearWatch).not.toHaveBeenCalled();

  onPosition({ coords: { longitude: 74.3, latitude: 31.5, accuracy: 10 }, timestamp: Date.now() });
  await expect(result).resolves.toEqual([74.3, 31.5]);
  expect(clearWatch).toHaveBeenCalledWith(9);
});
