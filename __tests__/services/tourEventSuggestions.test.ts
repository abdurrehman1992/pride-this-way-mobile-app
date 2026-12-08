import firestore from '@react-native-firebase/firestore';
import { fetchUpcomingEventSuggestions } from '../../src/services/myTourService';

jest.mock('@react-native-firebase/firestore', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('../../src/services/mapboxSearch', () => ({
  searchPlaceSuggestions: jest.fn(),
}));

describe('tour event suggestions', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 11, 2, 12));
    const localEvent = { city_name: 'Lahore', startDate: '2026-12-04' };
    const events = {
      linked: { ...localEvent, startDate: '2026-12-05' },
      tagged: { ...localEvent, tag_ids: ['Food'] },
      today: { ...localEvent, startDate: '2026-12-02' },
      alreadyStarted: { ...localEvent, startDate: '2026-12-02', startTime: '09:00' },
      ongoing: {
        ...localEvent, startDate: '2026-12-02', startTime: '11:30',
        endDate: '2026-12-10', endTime: '00:30',
      },
      ended: {
        ...localEvent, startDate: '2026-12-01', startTime: '09:00',
        endDate: '2026-12-02', endTime: '11:00',
      },
      inactive: { ...localEvent, isActive: false },
      farFuture: { ...localEvent, startDate: '2027-04-01' },
      wrongCity: { ...localEvent, city_name: 'Karachi', tag_ids: ['Food'] },
    };

    (firestore as unknown as jest.Mock).mockReturnValue({
      collection: (name: string) => ({
        get: async () => ({
          docs: Object.entries(name === 'events' ? events : { food: { name: 'Food' } })
            .map(([id, data]) => ({ id, data: () => data })),
        }),
      }),
    });
  });

  afterEach(() => jest.useRealTimers());

  it('ranks upcoming events linked to the route before tag matches', async () => {
    const events = await fetchUpcomingEventSuggestions({
      locationLabel: 'Lahore, Punjab, Pakistan',
      tagIds: ['food'],
      routeEventIds: ['linked', 'wrongCity', 'inactive', 'farFuture', 'alreadyStarted'],
    });

    expect(events.map(event => event.id)).toEqual(['linked', 'tagged']);
  });

  it('offers ongoing and upcoming events in the selected city when there are no matches', async () => {
    const events = await fetchUpcomingEventSuggestions({
      locationLabel: 'Lahore, Punjab, Pakistan',
      tagIds: ['unmatched'],
    });

    expect(events.map(event => event.id)).toEqual(['today', 'ongoing', 'tagged', 'linked']);
  });
});
