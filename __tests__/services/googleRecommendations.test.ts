import { getGoogleRecommendations } from '../../src/services/aiService';

jest.mock('@env', () => ({
  GEMINI_API_KEY: 'test-key',
}), { virtual: true });
jest.mock('@react-native-firebase/auth', () => ({
  __esModule: true,
  default: () => ({ currentUser: { getIdToken: async () => 'test-token' } }),
}));
jest.mock('@react-native-firebase/firestore', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('react-native-nitro-image', () => ({ loadImage: jest.fn() }));
jest.mock('../../src/utils/networkStatus', () => ({ checkInternetConnection: jest.fn() }));

afterEach(() => jest.restoreAllMocks());

test('Gemini selects the types while Google supplies the actual place content', async () => {
  const coordinates = { latitude: 31.5, longitude: 74.3 };
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"types":["park","invalid"]}' }] } }],
      }),
    } as Response)
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        result: {
          radiusKm: 10,
          places: [{
            id: 'park-id',
            displayName: { text: 'Neighbourhood Park' },
            editorialSummary: { text: 'A local public park.' },
            rating: 4.3,
            userRatingCount: 35,
            imageUrl: 'https://photos.example/park',
            location: coordinates,
            googleMapsUri: 'https://maps.google.com/example',
            photoAttributions: [{ displayName: 'Photo author' }],
          }],
        },
      }),
    } as Response);

  const result = await getGoogleRecommendations('https://test.example/googleNearbyPlaces', ['Outdoors'], coordinates);

  expect(fetchMock).toHaveBeenNthCalledWith(2, 'https://test.example/googleNearbyPlaces', expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
    body: JSON.stringify({ data: { ...coordinates, types: ['park'] } }),
  }));
  expect(result.radiusKm).toBe(10);
  expect(result.recommendedForYou[0]).toMatchObject({
    id: 'google:park-id',
    title: 'Neighbourhood Park',
    description: 'A local public park.',
    rating: '4.3',
    ratingCount: 35,
    imageUrl: 'https://photos.example/park',
    googleMaps: { uri: 'https://maps.google.com/example', photoAuthors: [{ displayName: 'Photo author' }] },
  });
});
