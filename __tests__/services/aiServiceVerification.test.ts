import { loadImage } from 'react-native-nitro-image';
import { checkInternetConnection } from '../../src/utils/networkStatus';
import {
  prefetchCapturedVerificationImage,
  prefetchPlaceVerificationReference,
  verifyPlaceImageMatch,
} from '../../src/services/aiService';

jest.mock('@env', () => ({
  GEMINI_API_KEY: 'test-key',
  GEMINI_TOKEN: '',
  GEMINI_ENDPOINT: '',
}), { virtual: true });
jest.mock('@react-native-firebase/auth', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('@react-native-firebase/firestore', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('react-native-nitro-image', () => ({ loadImage: jest.fn() }));
jest.mock('../../src/utils/networkStatus', () => ({
  checkInternetConnection: jest.fn(),
}));

const mockLoadImage = loadImage as jest.Mock;
const mockCheckInternetConnection = checkInternetConnection as jest.Mock;

const image = () => ({
  width: 640,
  height: 480,
  toEncodedImageDataAsync: jest.fn().mockResolvedValue({
    buffer: new Uint8Array([255, 216, 255, 217]).buffer,
  }),
  dispose: jest.fn(),
});

const geminiResponse = (
  confidence: number,
  matched = true,
  photoIssue?: string,
) => ({
  ok: true,
  text: async () => JSON.stringify({
    candidates: [{
      content: {
        parts: [{ text: JSON.stringify({ matched, confidence, photoIssue, reason: 'Image assessment' }) }],
      },
    }],
  }),
});

describe('place photo verification', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadImage.mockImplementation(async () => image());
    mockCheckInternetConnection.mockResolvedValue(true);
  });

  it('reuses prepared images and keeps the visual and GPS checks', async () => {
    const referenceUrl = 'https://example.com/reference-a.jpg';
    const captureUri = 'file:///tmp/capture-a.png';
    prefetchPlaceVerificationReference(referenceUrl);
    prefetchCapturedVerificationImage(captureUri);
    const fetchMock = jest.fn().mockResolvedValue(geminiResponse(86));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await verifyPlaceImageMatch({
      title: 'Test destination',
      imageUrl: referenceUrl,
      captureDistanceMeters: 25,
      verificationRadius: 100,
    }, captureUri, { connectivityChecked: true });

    expect(result.matched).toBe(true);
    expect(mockLoadImage).toHaveBeenCalledTimes(2);
    expect(mockCheckInternetConnection).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://generativelanguage.googleapis.com/v1/models/gemini-3.5-flash-lite:generateContent',
    );
    const requestBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(requestBody.contents[0].parts.filter((part: any) => part.inline_data)).toHaveLength(2);
    const requestParts = requestBody.contents[0].parts;
    expect(requestParts[requestParts.length - 1].inline_data.mime_type).toBe('image/jpeg');

    const outOfRange = await verifyPlaceImageMatch({
      title: 'Test destination',
      captureDistanceMeters: 101,
      verificationRadius: 100,
    }, captureUri, { connectivityChecked: true });
    expect(outOfRange.matched).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not accept a low-confidence image', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(geminiResponse(79)) as typeof fetch;

    const result = await verifyPlaceImageMatch({ title: 'Test destination' },
      'file:///tmp/capture-b.jpg', { connectivityChecked: true });

    expect(result.matched).toBe(false);
    expect(result.confidence).toBe(79);
    expect(result.photoIssue).toBeUndefined();
  });

  it.each(['blurry', 'missing_identifiers', 'rejected', undefined])(
    'exposes location fallback only for an eligible photo issue (%s)',
    async (photoIssue) => {
      globalThis.fetch = jest.fn().mockResolvedValue(
        geminiResponse(40, false, photoIssue),
      ) as typeof fetch;

      const result = await verifyPlaceImageMatch(
        { title: 'Test destination', captureDistanceMeters: 25 },
        'file:///tmp/fallback-classification.jpg',
        { connectivityChecked: true },
      );

      expect(result.matched).toBe(false);
      expect(result.photoIssue).toBe(photoIssue === 'rejected' ? undefined : photoIssue);
    },
  );

  it('keeps the photo retryable when the device is offline', async () => {
    mockCheckInternetConnection.mockResolvedValue(false);
    const fetchMock = jest.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await verifyPlaceImageMatch(
      { title: 'Test destination' }, 'file:///tmp/capture-offline.jpg',
    );

    expect(result.matched).toBe(false);
    expect(result.retryable).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('makes one request, then reuses the same photo only after a manual retry', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'busy' })
      .mockResolvedValueOnce(geminiResponse(86));
    globalThis.fetch = fetchMock as typeof fetch;
    const photo = 'file:///tmp/capture-for-manual-retry.jpg';

    const firstResult = await verifyPlaceImageMatch(
      { title: 'Test destination' }, photo, { connectivityChecked: true },
    );
    expect(firstResult.matched).toBe(false);
    expect(firstResult.retryable).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const retryResult = await verifyPlaceImageMatch(
      { title: 'Test destination' }, photo, { connectivityChecked: true },
    );
    expect(retryResult.matched).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].body).toBe(fetchMock.mock.calls[0][1].body);
    expect(mockLoadImage).toHaveBeenCalledTimes(1);
  });

  it('stops after 30 seconds and offers a manual retry when the model stalls', async () => {
    jest.useFakeTimers();
    try {
      // Simulate a native fetch that ignores the abort signal entirely.
      const fetchMock = jest.fn().mockImplementation(() => new Promise(() => {}));
      globalThis.fetch = fetchMock as typeof fetch;

      const verification = verifyPlaceImageMatch(
        { title: 'Test destination' },
        'file:///tmp/capture-when-model-stalls.jpg',
        { connectivityChecked: true },
      );
      await jest.advanceTimersByTimeAsync(30_000);

      const result = await verification;
      expect(result.matched).toBe(false);
      expect(result.retryable).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('accepts a slow successful response without asking for a retry', async () => {
    jest.useFakeTimers();
    try {
      const fetchMock = jest.fn().mockImplementation(() =>
        new Promise((resolve) => {
          setTimeout(() => resolve(geminiResponse(86)), 25_000);
        }),
      );
      globalThis.fetch = fetchMock as typeof fetch;

      const verification = verifyPlaceImageMatch(
        { title: 'Test destination' },
        'file:///tmp/capture-slow-but-successful.jpg',
        { connectivityChecked: true },
      );
      await jest.advanceTimersByTimeAsync(25_000);

      const result = await verification;
      expect(result.matched).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('times out if the server sends headers but never finishes the body', async () => {
    jest.useFakeTimers();
    try {
      const fetchMock = jest.fn().mockResolvedValue({
        ok: true,
        text: () => new Promise(() => {}),
      });
      globalThis.fetch = fetchMock as typeof fetch;

      const verification = verifyPlaceImageMatch(
        { title: 'Test destination' },
        'file:///tmp/capture-with-stalled-body.jpg',
        { connectivityChecked: true },
      );
      await jest.advanceTimersByTimeAsync(30_000);

      const result = await verification;
      expect(result.retryable).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('offers a retry for a connection failure without sending a second request', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new TypeError('Network request failed'));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await verifyPlaceImageMatch(
      { title: 'Test destination' },
      'file:///tmp/capture-with-network-error.jpg',
      { connectivityChecked: true },
    );
    expect(result.matched).toBe(false);
    expect(result.retryable).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('identifies an API usage limit without automatically retrying', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }),
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await verifyPlaceImageMatch(
      { title: 'Test destination' },
      'file:///tmp/capture-when-limited.jpg',
      { connectivityChecked: true },
    );
    expect(result.matched).toBe(false);
    expect(result.retryable).toBe(true);
    expect(result.reason).toMatch(/usage limit/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('omits an oversized raw reference instead of uploading it to Gemini', async () => {
    mockLoadImage.mockImplementation(({ url }) =>
      url ? Promise.reject(new Error('Native URL decode failed')) : Promise.resolve(image()),
    );
    const remoteArrayBuffer = jest.fn();
    const fetchMock = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: () => '1000000' },
        arrayBuffer: remoteArrayBuffer,
      })
      .mockResolvedValueOnce(geminiResponse(86));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await verifyPlaceImageMatch({
      title: 'Test destination',
      imageUrl: 'https://example.com/oversized-reference.jpg',
    }, 'file:///tmp/capture-with-oversized-reference.jpg', { connectivityChecked: true });

    expect(result.matched).toBe(true);
    expect(remoteArrayBuffer).not.toHaveBeenCalled();
    const requestBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(requestBody.contents[0].parts.filter((part: any) => part.inline_data)).toHaveLength(1);
  });

  it('requests a compact Cloudinary JPEG when native URL decoding fails', async () => {
    mockLoadImage.mockImplementation(({ url }) =>
      url ? Promise.reject(new Error('Native URL decode failed')) : Promise.resolve(image()),
    );
    const fetchMock = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: () => '4' },
        arrayBuffer: async () => new Uint8Array([255, 216, 255, 217]).buffer,
      })
      .mockResolvedValueOnce(geminiResponse(86));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await verifyPlaceImageMatch({
      title: 'Test destination',
      imageUrl: 'https://res.cloudinary.com/example/image/upload/v123/entrance.png',
    }, 'file:///tmp/capture-with-cloudinary-reference.jpg', { connectivityChecked: true });

    expect(result.matched).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://res.cloudinary.com/example/image/upload/c_limit,h_640,w_640,q_58,f_jpg/v123/entrance.png',
    );
    const requestBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(requestBody.contents[0].parts.filter((part: any) => part.inline_data)).toHaveLength(2);
  });

  it('continues with the captured image when a reference download stalls', async () => {
    jest.useFakeTimers();
    try {
      mockLoadImage.mockImplementation(({ url }) =>
        url ? new Promise(() => {}) : Promise.resolve(image()),
      );
      const fetchMock = jest.fn().mockResolvedValue(geminiResponse(86));
      globalThis.fetch = fetchMock as typeof fetch;

      const verification = verifyPlaceImageMatch({
        title: 'Test destination',
        imageUrl: 'https://example.com/stalled-reference.jpg',
      }, 'file:///tmp/capture-with-stalled-reference.jpg', { connectivityChecked: true });

      await jest.advanceTimersByTimeAsync(3_000);
      expect((await verification).matched).toBe(true);
      const requestBody = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(requestBody.contents[0].parts.filter((part: any) => part.inline_data)).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('ends verification if captured photo preparation stalls', async () => {
    jest.useFakeTimers();
    try {
      mockLoadImage.mockImplementation(() => new Promise(() => {}));
      const fetchMock = jest.fn();
      globalThis.fetch = fetchMock as typeof fetch;

      const verification = verifyPlaceImageMatch(
        { title: 'Test destination' },
        'file:///tmp/stalled-capture.jpg',
        { connectivityChecked: true },
      );

      await jest.advanceTimersByTimeAsync(10_000);
      const result = await verification;
      expect(result.matched).toBe(false);
      expect(result.reason).toMatch(/photo took too long/i);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('reloads a new capture when the camera reuses a temporary path', () => {
    const captureUri = 'file:///tmp/reused-capture.jpg';
    prefetchCapturedVerificationImage(captureUri);
    prefetchCapturedVerificationImage(captureUri);

    expect(mockLoadImage).toHaveBeenCalledTimes(2);
  });
});
