import firestore from '@react-native-firebase/firestore';
import {
  fetchEventsByIds,
  fetchPlacesByIds,
  fetchRoutesByIds,
  fetchToursByIds,
  subscribeToDrawerRewards,
} from '../../src/services/myTourService';

jest.mock('@react-native-firebase/firestore', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('../../src/services/mapboxSearch', () => ({
  searchPlaceSuggestions: jest.fn(),
}));

describe('saved item lookups', () => {
  const records: Record<string, Record<string, Record<string, unknown>>> = {
    places: { place1: { name: 'Lahore Museum' }, place2: { name: 'Food Street' } },
    events: { event1: { title: 'Pride Event' } },
    routes: { route1: { name: 'City Tour' } },
    tours: { tour1: { title: 'City Tour', route_id: 'route1', status: 'saved' } },
  };
  let reads: string[];

  beforeEach(() => {
    reads = [];
    (firestore as unknown as jest.Mock).mockImplementation(() => ({
      collection: (name: string) => ({
        get: () => { throw new Error(`Unexpected full ${name} collection read`); },
        doc: (id: string) => ({
          get: async () => {
            reads.push(`${name}/${id}`);
            const data = records[name]?.[id];
            return { id, exists: Boolean(data), data: () => data };
          },
        }),
      }),
    }));
  });

  it('loads only requested place documents and skips duplicate or missing IDs', async () => {
    const places = await fetchPlacesByIds(['place1', 'place1', 'missing', 'place2']);

    expect(reads).toEqual(['places/place1', 'places/missing', 'places/place2']);
    expect(places.map((place) => place.name)).toEqual(['Lahore Museum', 'Food Street']);
  });

  it('resolves event, route, and tour details by their IDs', async () => {
    const [events, routes, tours] = await Promise.all([
      fetchEventsByIds(['event1']),
      fetchRoutesByIds(['route1']),
      fetchToursByIds(['tour1']),
    ]);

    expect(events[0].title).toBe('Pride Event');
    expect(routes[0].name).toBe('City Tour');
    expect(tours[0].id).toBe('tour1');
    expect(reads).toEqual(['events/event1', 'routes/route1', 'tours/tour1']);
  });
});

it('updates both drawer totals when a verified visit is saved', () => {
  const onSnapshot = jest.fn();
  const where = jest.fn(() => ({ onSnapshot }));
  (firestore as unknown as jest.Mock).mockReturnValue({
    collection: jest.fn(() => ({ where })),
  });
  const onChange = jest.fn();
  subscribeToDrawerRewards('user-1', onChange);

  expect(where).toHaveBeenCalledWith('user_id', '==', 'user-1');
  const emit = onSnapshot.mock.calls[0][1];
  const snapshot = (visited: boolean) => ({
    empty: false,
    metadata: { fromCache: false, hasPendingWrites: false },
    docs: [{
      id: 'tour-1',
      data: () => ({
        all_places: [
          { place_id: 'place-1', visited, pointsEarned: 10 },
          { event_id: 'event-1', attended: true, pointsEarned: 0 },
        ],
      }),
    }],
  });
  emit(snapshot(false));
  emit(snapshot(true));

  expect(onChange.mock.calls).toEqual([
    [{ rewardPoints: 0, visitedPlacesCount: 0 }],
    [{ rewardPoints: 10, visitedPlacesCount: 1 }],
  ]);
});
