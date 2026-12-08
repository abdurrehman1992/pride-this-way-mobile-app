import firestore from '@react-native-firebase/firestore';
import { getRecommendations, resolveGoogleGroundedImageUrl } from '../../src/services/aiService';

jest.mock('@env', () => ({
  GEMINI_API_KEY: 'test-key',
  GOOGLE_PLACES_FUNCTION_URL: 'https://example.com/legacy-places',
}), { virtual: true });
jest.mock('@react-native-firebase/auth', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('@react-native-firebase/firestore', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('react-native-nitro-image', () => ({ loadImage: jest.fn() }));
jest.mock('../../src/utils/networkStatus', () => ({ checkInternetConnection: jest.fn() }));

const origin = { latitude: 31.50678, longitude: 74.30123 };
const source = { title: 'example.com', uri: 'https://example.com/local-cafe' };

const geminiResponse = (places: unknown[]) => ({
  ok: true,
  json: async () => ({
    candidates: [{
      content: { parts: [{ text: JSON.stringify({ places }) }] },
      groundingMetadata: { groundingChunks: [{ web: source }] },
    }],
  }),
} as Response);

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(globalThis, 'fetch');
});

afterEach(() => jest.restoreAllMocks());

test('loads Gemini suggestions and sourced ratings without the Firebase catalog', async () => {
  jest.mocked(globalThis.fetch).mockResolvedValueOnce(geminiResponse([
    {
      title: 'Local Cafe',
      description: 'Coffee shop with a courtyard.',
      address: 'Main Road',
      rating: 4.2,
      ratingCount: 11,
      ratingSource: source.title,
      imageUrl: 'https://example.com/model-invented.jpg',
      coordinates: { ...origin, latitude: 31.52 },
    },
    { title: 'Park', rating: 4.9, coordinates: origin },
    { title: 'Far Cafe', coordinates: { ...origin, latitude: 31.75 } },
    { title: 'Local Cafe', coordinates: origin },
  ]));

  const result = await getRecommendations('Lahore, Pakistan', ['Food'], origin);
  expect(result.placesAroundYou.map(place => place.title)).toEqual(['Park', 'Local Cafe']);
  expect(result.recommendedForYou.map(place => place.title)).toEqual(['Local Cafe', 'Park']);
  expect(result.recommendedForYou[0]).toMatchObject({
    description: 'Coffee shop with a courtyard.',
    address: 'Main Road',
    rating: '4.2',
    ratingCount: 11,
    ratingSource: source,
    aiSuggested: true,
  });
  expect(result.recommendedForYou[0].imageUrl).toBeUndefined();
  expect(result.placesAroundYou[0].rating).toBe('');
  expect(firestore).not.toHaveBeenCalled();
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  const [endpoint, options] = jest.mocked(globalThis.fetch).mock.calls[0];
  expect(endpoint).toContain('generativelanguage.googleapis.com');
  expect(options?.body).toContain('31.51, 74.30');
  expect(options?.body).not.toContain('31.50678');
  expect(JSON.parse(String(options?.body)).tools).toEqual([{ google_search: {} }]);
});

test('widens the nearby radius to show more suggestions even when eight places are close', async () => {
  jest.mocked(globalThis.fetch).mockResolvedValueOnce(geminiResponse(
    Array.from({ length: 24 }, (_, index) => ({
      title: `Place ${index}`,
      coordinates: { ...origin, latitude: index < 8 ? 31.51 : 31.57 },
    })),
  ));
  const result = await getRecommendations('Lahore', [], origin);
  expect(result.radiusKm).toBe(10);
  expect(result.placesAroundYou).toHaveLength(24);
  expect(firestore).not.toHaveBeenCalled();
});

test('retries with basic Gemini suggestions when Google Search grounding is unavailable', async () => {
  const fetchMock = jest.mocked(globalThis.fetch)
    .mockResolvedValueOnce({ ok: false, status: 403, text: async () => 'Grounding unavailable' } as Response)
    .mockResolvedValueOnce(geminiResponse([
      { title: 'Local Cafe', rating: 4.2, ratingSource: source.title, coordinates: origin },
    ]));

  const result = await getRecommendations('Lahore', [], origin);

  expect(result.recommendedForYou[0]).toMatchObject({ title: 'Local Cafe', rating: '' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
  expect(retryBody.tools).toBeUndefined();
  expect(retryBody.generationConfig.responseMimeType).toBe('application/json');
  expect(firestore).not.toHaveBeenCalled();
});

test('uses only image URLs from Gemini image grounding metadata', async () => {
  jest.mocked(globalThis.fetch).mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      candidates: [{
        content: { parts: [{ text: 'https://example.com/model-invented.jpg' }] },
        groundingMetadata: {
          groundingChunks: [{ image: { imageUri: 'https://example.com/grounded.jpg' } }],
        },
      }],
    }),
  } as Response);

  await expect(resolveGoogleGroundedImageUrl('Local Cafe', 'Lahore'))
    .resolves.toBe('https://example.com/grounded.jpg');
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  expect(firestore).not.toHaveBeenCalled();
});
