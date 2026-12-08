import firestore from '@react-native-firebase/firestore';
import { fetchRecommendedRoutes } from '../../src/services/myTourService';

jest.mock('@react-native-firebase/firestore', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('../../src/services/mapboxSearch', () => ({
  searchPlaceSuggestions: jest.fn(),
}));

const docs = (records: Record<string, Record<string, unknown>>) => ({
  docs: Object.entries(records).map(([id, data]) => ({ id, data: () => data })),
});

describe('tour recommendations', () => {
  beforeEach(() => {
    const collections: Record<string, Record<string, Record<string, unknown>>> = {
      routes: {
        short: {
          name: 'Short Food Tour', city_name: 'Lahore', country: 'Pakistan',
          tag_ids: ['Food'], totalStops: 2, selected_places: [{ place_id: 'stop1' }],
        },
        long: {
          name: 'Long Food Tour', city_name: 'Lahore', country: 'Pakistan',
          tag_ids: ['food-tag'], totalStops: 4, selected_places: [{ place_id: 'stop2' }],
        },
      },
      places: {
        stop1: { name: 'Museum', city_name: 'Lahore', rating: 4 },
        stop2: { name: 'Food Street', city_name: 'Lahore', rating: 4 },
        favorite: { name: 'Favorite Cafe', city_name: 'Lahore', rating: 3 },
        fallback: { name: 'Popular Place', city_name: 'Lahore', rating: 5 },
        otherCity: { name: 'Karachi Cafe', city_name: 'Karachi', rating: 5 },
      },
    };

    (firestore as unknown as jest.Mock).mockImplementation(() => ({
      collection: (name: string) => ({
        get: async () => {
          if (name === 'tags') throw new Error('Tags already supplied by the screen');
          return docs(collections[name] || {});
        },
        doc: () => ({
          collection: () => ({
            get: async () => docs({ favorite: { category: 'Place' } }),
          }),
        }),
      }),
    }));
  });

  it('keeps the top matching route and its city favorite', async () => {
    const result = await fetchRecommendedRoutes({
      locationLabel: 'Lahore, Pakistan',
      selectedTagIds: ['food-tag'],
      userId: 'user1',
      availableTags: [{ id: 'food-tag', name: 'Food' }],
    });

    expect(result).toHaveLength(1);
    expect(result[0].route.id).toBe('long');
    expect(result[0].places.map((place) => place.id)).toEqual(['stop2']);
    expect(result[0].favoritePlace?.id).toBe('favorite');
    expect(result[0].favoritePlaces.map((place) => place.id)).toEqual(['favorite']);
  });

  it('uses the highest rated city place when there is no favorite', async () => {
    const result = await fetchRecommendedRoutes({
      locationLabel: 'Lahore, Pakistan',
      selectedTagIds: ['food-tag'],
      availableTags: [{ id: 'food-tag', name: 'Food' }],
    });

    expect(result[0].favoritePlace?.id).toBe('fallback');
    expect(result[0].favoritePlaces).toEqual([]);
  });
});
