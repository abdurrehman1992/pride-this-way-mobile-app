import TourCardHeader, { tourCardStyles } from "../../components/MyTour/TourCardHeader";
import ActionTouchable from "../../components/common/ActionTouchable";
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    FlatList,
    RefreshControl,
    Platform,
    ActivityIndicator,
} from 'react-native';
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
    CreatedTourLocationIcon,
    DownArrow,
    IconPlus,
    IconUp,
    MapIconMain,
    PrideEvent,
    PodcastEvent,
} from '../../constants/icons';
import { isPodcastEvent } from '../../utils/eventHelpers';
import TopHeader from '../../components/Home/TopHeader';
import { TAB_FOCUS_WORK_DELAY_MS } from '../../constants/navigation';
import LoadingCards from '../../components/common/LoadingCards';
import TourIntro from '../../components/MyTour/TourIntro';
import LocationModal from '../../components/modals/LocationModal';
import PreferenceModal from '../../components/modals/PreferenceModal';
import NameTourModal from '../../components/modals/NameTourModal';
import { COLORS } from '../../constants/colors';
import { FONT_FAMILY, FONT_SIZE } from '../../constants/fonts';
import { MyTourStackParamList } from '../../types/types';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { CustomAlert } from '../../utils/CustomAlert';
import { showError, showInfo, showSuccess } from '../../components/common/AppToast';
import {
    deleteUserTour,
    fetchUserTours,
    fetchUserTourById,
    fetchPlacesByIds,
    fetchEventsByIds,
    fetchRecommendedRoutes,
    fetchRoutesByIds,
    fetchTourTags,
    saveUserTour,
    rescheduleOtherActiveTours,
    searchLocationSuggestions,
    FirebaseEvent,
    FirebasePlace,
    FirebaseTag,
    RecommendedRoute,
    SavedTour,
} from '../../services/myTourService';
import { useSelector } from 'react-redux';
import { RootState } from '../../Redux/store';
import { useFavorites } from '../../context/FavoritesContext';
import { getCurrentPosition, requestLocationPermission } from '../../utils/location';
import { getNativeTourLocationStatus } from '../../utils/nativeTourLocation';
import { showLocationRequiredAlert } from '../../utils/locationRequiredAlert';
import { checkInternetConnection } from '../../utils/networkStatus';
import { showInternetRequiredAlert } from '../../utils/internetRequiredAlert';

type NavigationProp = NativeStackNavigationProp<MyTourStackParamList, 'MyTour'>;

type RouteCardState = RecommendedRoute & {
    cardId: string;
    isOpen: boolean;
    displayName: string;
    cityLabel: string;
        extraPlaces: FirebasePlace[];
        removedPlaceIds: string[];
        tourId?: string;
        status?: string;
        scheduledDate?: string | null;
    isSavedTour?: boolean;
    savedTour?: SavedTour;
    updatedAt?: string;
    createdAt?: string;
};

type TourFilter = 'All' | 'Current' | 'Saved' | 'Completed' | 'Favorites';

type TourStatusUpdate = {
    tourId?: string;
    routeId?: string;
    status?: string;
    updatedAt?: string;
};

const TOUR_FILTERS: TourFilter[] = ['All', 'Current', 'Saved', 'Completed', 'Favorites'];
const VALID_TOUR_STATUSES = new Set(['active', 'completed', 'paused', 'scheduled', 'saved']);
const TOUR_START_FIX_MAX_AGE_MS = 15_000;
const TOUR_START_FIX_MAX_ACCURACY_METERS = 100;
const withTourActionTimeout = <T,>(operation: Promise<T>, timeoutMs: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Tour action timed out')), timeoutMs);
        operation.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });

const buildPlaceProgressFromSavedTour = (savedTour: SavedTour) =>
    savedTour.all_places.reduce<
        Record<
            string,
            {
                visited: boolean;
                visitedAt?: string | null;
                proofImageUri?: string | null;
                pointsEarned?: number;
                addedByUser?: boolean;
            }
        >
    >((acc, item) => {
        acc[item.place_id] = {
            visited: item.visited,
            visitedAt: item.visitedAt,
            proofImageUri: item.proofImageUri,
            pointsEarned: item.pointsEarned,
            addedByUser: item.addedByUser,
        };
        return acc;
    }, {});

const applyTourStatusUpdate = (
    item: RouteCardState,
    update?: TourStatusUpdate
): RouteCardState => {
    if (!update) return item;
    const matchesTour = update.tourId
        ? item.tourId === update.tourId
        : Boolean(update.routeId && item.route.id === update.routeId);
    if (!matchesTour) return item;
    return {
        ...item,
        status: (update.status as RouteCardState['status']) || item.status,
        updatedAt: update.updatedAt || new Date().toISOString(),
    };
};

const normalizeTourCards = (cards: RouteCardState[]) => {
    const normalized = cards.filter(
        (card) => Boolean(card.status) && VALID_TOUR_STATUSES.has(card.status!)
    );
    const byKey = new Map<string, RouteCardState>();

    normalized.forEach((card) => {
        const key = card.tourId || `${card.route.id}:${card.displayName}`;
        const existing = byKey.get(key);

        if (!existing) {
            byKey.set(key, card);
            return;
        }

        if (card.tourId && !existing.tourId) {
            byKey.set(key, card);
            return;
        }

        const existingTime = existing.updatedAt || existing.createdAt || '';
        const nextTime = card.updatedAt || card.createdAt || '';
        if (nextTime > existingTime) {
            byKey.set(key, card);
        }
    });

    return Array.from(byKey.values());
};

const MyTour = () => {
    const route = useRoute<any>();
    const navigation = useNavigation<NavigationProp>();
    const bottomHeight = useBottomTabBarHeight();
    const insets = useSafeAreaInsets();
    const authUser = useSelector((state: RootState) => state.auth.user);
    const userId = authUser?.id;
    const { addToFavorites, removeFromFavorites, isFavorite } = useFavorites();

    const [savedTourCards, setSavedTourCards] = useState<RouteCardState[]>([]);
    const listRef = useRef<FlatList<RouteCardState>>(null);
    const savedTourCardsRef = useRef<RouteCardState[]>([]);
    const [expandedLocations, setExpandedLocations] = useState<Record<string, boolean>>({});
    const [initialLoad, setInitialLoad] = useState(true);
    // Only a successful, server-confirmed empty list is allowed to render
    // TourIntro. A stale cache or failed refresh must never claim there are
    // no tours when the user already has one.
    const [hasConfirmedNoTours, setHasConfirmedNoTours] = useState(false);
    const hasConfirmedNoToursRef = useRef(false);
    const [refreshing, setRefreshing] = useState(false);

    useEffect(() => {
        savedTourCardsRef.current = savedTourCards;
    }, [savedTourCards]);
    useEffect(() => {
        hasConfirmedNoToursRef.current = hasConfirmedNoTours;
    }, [hasConfirmedNoTours]);
    const [activeFilter, setActiveFilter] = useState<TourFilter>('All');
    const selectFilter = (filter: TourFilter) => {
        if (filter === activeFilter) return;
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
        setActiveFilter(filter);
    };

    const [modals, setModals] = useState({
        location: false,
        preference: false,
        name: false,
    });
    const localStatusOverrides = useRef<Map<string, { status: string; updatedAt: string }>>(
        new Map()
    );
    // A route and title can belong to multiple saved tours. Suppress only the
    // exact deleted document while an in-flight refresh finishes.
    const deletedTourIds = useRef<Set<string>>(new Set());
    const latestTourLoad = useRef(0);
    const [tags, setTags] = useState<FirebaseTag[]>([]);
    const [selectedPrefs, setSelectedPrefs] = useState<string[]>([]);
    const [tourName, setTourName] = useState('');
    const [locationSearch, setLocationSearch] = useState('');
    const locationQuery = locationSearch.trim().replace(/\s+/g, ' ');
    const [selectedLocation, setSelectedLocation] = useState('');
    const [locationSuggestions, setLocationSuggestions] = useState<string[]>([]);
    const [loadingSuggestions, setLoadingSuggestions] = useState(false);
    const [loadingRoutes, setLoadingRoutes] = useState(false);
    const [transitioningToSuggestion, setTransitioningToSuggestion] = useState(false);
    const routeRequestId = useRef(0);
    const routeRequestInFlight = useRef(false);
    const tourNavigationInFlightRef = useRef(false);
    const [pendingRecommendations, setPendingRecommendations] = useState<RecommendedRoute[]>([]);
    const pendingRecommendationsRef = useRef<RecommendedRoute[]>([]);
    const tourSuggestionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingSuggestionNavigationRef = useRef<MyTourStackParamList['TourSuggestion'] | null>(null);
    const modalHandoffRef = useRef<{ from: 'location' | 'preference'; to: 'location' | 'preference' | 'name' } | null>(null);
    const modalHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const tagNames = useMemo(() => tags.map((tag) => tag.name), [tags]);
    const openModal = (key: keyof typeof modals) =>
        setModals((prev) => ({ ...prev, [key]: true }));
    const closeModal = (key: keyof typeof modals) =>
        setModals((prev) => ({ ...prev, [key]: false }));

    const finishModalHandoff = (from: 'location' | 'preference') => {
        const handoff = modalHandoffRef.current;
        if (!handoff || handoff.from !== from) return;
        modalHandoffRef.current = null;
        if (modalHandoffTimerRef.current) clearTimeout(modalHandoffTimerRef.current);
        modalHandoffTimerRef.current = null;
        setModals({ location: handoff.to === 'location', preference: handoff.to === 'preference', name: handoff.to === 'name' });
    };

    const handoffModal = (from: 'location' | 'preference', to: 'location' | 'preference' | 'name') => {
        modalHandoffRef.current = { from, to };
        setModals({ location: false, preference: false, name: false });
        if (Platform.OS === 'android') {
            if (modalHandoffTimerRef.current) clearTimeout(modalHandoffTimerRef.current);
            modalHandoffTimerRef.current = setTimeout(() => finishModalHandoff(from), 320);
        }
    };

    const togglePreference = useCallback((item: string) => {
        setSelectedPrefs((prev) =>
            prev.includes(item) ? prev.filter((i) => i !== item) : [...prev, item]
        );
    }, []);

    useEffect(() => {
        return () => {
            routeRequestId.current += 1;
            if (tourSuggestionTimerRef.current) {
                clearTimeout(tourSuggestionTimerRef.current);
            }
            if (modalHandoffTimerRef.current) {
                clearTimeout(modalHandoffTimerRef.current);
            }
        };
    }, []);

    useFocusEffect(useCallback(() => {
        tourNavigationInFlightRef.current = false;
        setTransitioningToSuggestion(false);
    }, []));

    const cancelRouteRequest = () => {
        routeRequestId.current += 1;
        routeRequestInFlight.current = false;
        setLoadingRoutes(false);
    };

    useEffect(() => {
        fetchTourTags()
            .then(setTags)
            .catch(() => setTags([]));
    }, []);

    useEffect(() => {
        if (!modals.location) return;
        if (locationQuery.length < 2) {
            setLocationSuggestions([]);
            setLoadingSuggestions(false);
            return;
        }
        let cancelled = false;
        setLoadingSuggestions(true);
        const timeout = setTimeout(() => {
            searchLocationSuggestions(locationQuery)
                .then((results) => {
                    if (!cancelled) setLocationSuggestions(results.map((item) => item.label));
                })
                .catch(() => {
                    if (!cancelled) setLocationSuggestions([]);
                })
                .finally(() => {
                    if (!cancelled) setLoadingSuggestions(false);
                });
        }, 350);
        return () => {
            cancelled = true;
            clearTimeout(timeout);
        };
    }, [locationQuery, modals.location]);

    const handleOpenNameModal = async (chosenPrefs: string[] = selectedPrefs) => {
        if (routeRequestInFlight.current) return;
        setSelectedPrefs(chosenPrefs);
        const requestId = ++routeRequestId.current;
        routeRequestInFlight.current = true;
        setLoadingRoutes(true);
        try {
            const recommendations = await fetchRecommendedRoutes({
                locationLabel: selectedLocation || locationSearch,
                selectedTagIds: tags.filter((tag) => chosenPrefs.includes(tag.name)).map((tag) => tag.id),
                userId,
                availableTags: tags,
            });
            if (requestId !== routeRequestId.current) return;
            if (recommendations.length === 0) {
                setPendingRecommendations([]);
                pendingRecommendationsRef.current = [];
                closeModal('preference');
                showError('No Suggestions', 'We couldn\'t find a tour matching that location.');
                return;
            }
            setPendingRecommendations(recommendations);
            pendingRecommendationsRef.current = recommendations;
            const suggestedName = recommendations[0]?.route?.name?.trim();
            setTourName(suggestedName || '');
            handoffModal('preference', 'name');
        } catch (error) {
            if (requestId !== routeRequestId.current) return;
            const message =
                error instanceof Error ? error.message : 'Unable to load recommendations.';
            showError('Could not load tours', message);
        } finally {
            if (requestId === routeRequestId.current) {
                routeRequestInFlight.current = false;
                setLoadingRoutes(false);
            }
        }
    };

    const createTourFromRecommendations = (nameOverride?: string) => {
        if (tourNavigationInFlightRef.current) return;
        const recommendationsSnapshot = pendingRecommendationsRef.current.length > 0
            ? pendingRecommendationsRef.current
            : pendingRecommendations;
        if (recommendationsSnapshot.length === 0) {
            closeModal('name');
            showError('No Suggestions', 'Please select your location and preferences again.');
            return;
        }
        const tourNameSnapshot = nameOverride?.trim() || recommendationsSnapshot[0]?.route?.name || '';
        const cityLabel =
            [recommendationsSnapshot[0]?.route?.city_name, recommendationsSnapshot[0]?.route?.country]
                .filter(Boolean)
                .join(', ') ||
            selectedLocation ||
            locationSearch;

        tourNavigationInFlightRef.current = true;
        pendingSuggestionNavigationRef.current = {
            tourName: tourNameSnapshot,
            cityLabel,
            recommendations: recommendationsSnapshot,
            selectedTagIds: tags.filter((tag) => selectedPrefs.includes(tag.name)).map((tag) => tag.id),
        };
        setTransitioningToSuggestion(true);
        closeModal('name');
        if (Platform.OS === 'android') {
            if (tourSuggestionTimerRef.current) clearTimeout(tourSuggestionTimerRef.current);
            tourSuggestionTimerRef.current = setTimeout(finishSuggestionNavigation, 320);
        }
    };

    const finishSuggestionNavigation = () => {
        const nextParams = pendingSuggestionNavigationRef.current;
        if (!nextParams) return;
        pendingSuggestionNavigationRef.current = null;
        if (tourSuggestionTimerRef.current) clearTimeout(tourSuggestionTimerRef.current);
        tourSuggestionTimerRef.current = null;
        requestAnimationFrame(() => {
            try {
                navigation.push('TourSuggestion', nextParams);
                setPendingRecommendations([]);
                pendingRecommendationsRef.current = [];
                setSelectedPrefs([]);
                setTourName('');
                setLocationSearch('');
                setSelectedLocation('');
                setLocationSuggestions([]);
            } catch (error) {
                tourNavigationInFlightRef.current = false;
                setTransitioningToSuggestion(false);
                openModal('name');
                showError('Could not open tour', error instanceof Error ? error.message : 'Please try again.');
            }
        });
    };

    const handleNameConfirm = (nextName?: string) => {
        createTourFromRecommendations(nextName ?? tourName);
    };

    const handleUpdateLater = () => {
        createTourFromRecommendations();
    };

    const addedRouteId = route.params?.routeId;
    const addedPlaceId = route.params?.addedPlaceId;
    const tourUpdate = route.params?.tourUpdate as TourStatusUpdate | undefined;

    const loadSavedTours = useCallback(async () => {
        const loadId = ++latestTourLoad.current;
        // Keep an already confirmed empty state steady on tab revisits. A new
        // save supplies an optimistic card before this focus refresh runs.
        if (savedTourCardsRef.current.length === 0 && !hasConfirmedNoToursRef.current) {
            setInitialLoad(true);
        }

        if (!userId) {
            setSavedTourCards([]);
            setHasConfirmedNoTours(true);
            setInitialLoad(false);
            return;
        }

        try {
            const tours = await fetchUserTours(userId, { serverOnly: true });
            if (loadId !== latestTourLoad.current) return;
            if (!tours || tours.length === 0) {
                setSavedTourCards([]);
                setHasConfirmedNoTours(true);
                return;
            }

            setHasConfirmedNoTours(false);

            const allPlaceIds = Array.from(new Set(
                tours.flatMap((t) => (t.all_places || [])
                    .map((p) => p.place_id)
                    .filter((id): id is string => Boolean(id)))
            ));
            // Extract event IDs from all_places (new merged structure)
            const allEventIds = Array.from(
                new Set(
                    tours.flatMap((t) => {
                        const eventIdsFromPlaces = (t.all_places || [])
                            .filter((item: any) => item.event_id)
                            .map((item: any) => item.event_id);
                        const topLevelIds = Array.isArray(t.event_ids) ? t.event_ids : [];
                        return [...eventIdsFromPlaces, ...topLevelIds]
                            .filter((id): id is string => Boolean(id));
                    })
                )
            );

            const routeIds = Array.from(new Set(tours.map((t) => t.route_id).filter(Boolean)));
            const [globalPlaces, globalEvents, routes] = await Promise.all([
                allPlaceIds.length > 0 ? fetchPlacesByIds(allPlaceIds) : Promise.resolve([]),
                allEventIds.length > 0 ? fetchEventsByIds(allEventIds) : Promise.resolve([]),
                fetchRoutesByIds(routeIds).catch(() => []),
            ]);

            const placesMap = new Map((globalPlaces || []).map((p) => [p.id, p]));
            const eventsMap = new Map((globalEvents || []).map((e) => [e.id, e]));
            const routesMap = new Map(routes.map((routeEntry) => [routeEntry.id, routeEntry]));

                // Fallback: if any tour references event IDs that weren't returned
                // by the global fetch (e.g. eventual consistency), fetch missing ones
                const missingEventIds = new Set<string>();
                tours.forEach((t) => {
                    const tourEventIds = [
                        ...(t.all_places || [])
                            .filter((item: any) => item.event_id)
                            .map((item: any) => item.event_id),
                        ...(Array.isArray(t.event_ids) ? t.event_ids : []),
                    ];
                    tourEventIds.forEach((id) => {
                        if (!eventsMap.has(id)) missingEventIds.add(id);
                    });
                });

                if (missingEventIds.size > 0) {
                    try {
                        const fetchedMissing = await fetchEventsByIds(Array.from(missingEventIds));
                        (fetchedMissing || []).forEach((e) => eventsMap.set(e.id, e));
                    } catch (err) {
                        console.warn('DEBUG MyTour - failed to fetch missing events', err);
                    }
                }

            const cards = tours
                .filter((tour) => !deletedTourIds.current.has(tour.id))
                .map((tour) => {
                const fallbackRoute: RecommendedRoute = {
                    route: routesMap.get(tour.route_id) || {
                        id: tour.route_id,
                        name: tour.title || 'Custom Tour',
                        city_name: tour.city_name || '',
                        country: tour.country || '',
                        dateRange: {},
                    },
                    places: [],
                    events: [],
                    favoritePlace: null,
                    favoritePlaces: [],
                    matchedTagCount: 0,
                };

                const tourPlaces = [...(tour.all_places || [])]
                    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
                    .map((p) => p.place_id ? placesMap.get(p.place_id) : undefined)
                    .filter((p): p is FirebasePlace => !!p);

                const extraPlaces = tourPlaces.filter((place) =>
                    tour.all_places?.some(
                        (item) => item.place_id === place.id && item.addedByUser
                    )
                );

                // Prefer top-level `event_ids` (user-added) and fall back to embedded
                // event refs in `all_places`. Use a Set to avoid duplicates.
                const tourEventIds = Array.from(
                    new Set([
                        ...(Array.isArray(tour.event_ids) ? tour.event_ids : []),
                        ...(tour.all_places || [])
                            .filter((item: any) => item.event_id)
                            .map((item: any) => item.event_id),
                    ])
                );

                const tourEvents = tourEventIds
                    .map((eventId) => eventsMap.get(eventId))
                    .filter((event): event is FirebaseEvent => Boolean(event));

                return {
                    ...fallbackRoute,
                    events: tourEvents,
                    cardId: `saved-${tour.id}`,
                    isOpen: false,
                    displayName: tour.title || fallbackRoute.route.name,
                    cityLabel:
                        [tour.city_name, tour.country].filter(Boolean).join(', ') ||
                        [fallbackRoute.route.city_name, fallbackRoute.route.country]
                            .filter(Boolean)
                            .join(', '),
                    extraPlaces,
                    removedPlaceIds: [],
                    tourId: tour.id,
                    status: tour.status,
                    scheduledDate: tour.scheduledDate || null,
                    isSavedTour: true,
                    savedTour: tour,
                    updatedAt: tour.updatedAt || tour.createdAt || '',
                    createdAt: tour.createdAt || tour.updatedAt || '',
                    places: tourPlaces,
                } satisfies RouteCardState;
                });

            const reconciled = cards.map((card) => {
                if (!card.tourId) return card;
                const override = localStatusOverrides.current.get(card.tourId);
                if (!override) return card;
                if (override.updatedAt <= (card.updatedAt || '')) {
                    localStatusOverrides.current.delete(card.tourId);
                    return card;
                }
                return { ...card, status: override.status, updatedAt: override.updatedAt };
            });

            if (loadId === latestTourLoad.current) {
                setSavedTourCards(normalizeTourCards(reconciled));
            }
        } catch (error) {
            console.error('loadSavedTours failed:', error);
        } finally {
            if (loadId === latestTourLoad.current) setInitialLoad(false);
        }
    }, [userId]);

    useFocusEffect(
        useCallback(() => {
            const timeout = setTimeout(loadSavedTours, TAB_FOCUS_WORK_DELAY_MS);
            return () => clearTimeout(timeout);
        }, [loadSavedTours])
    );

    useEffect(() => {
        if (!tourUpdate?.status) return;
        const updatedAt = tourUpdate.updatedAt || new Date().toISOString();
        if (tourUpdate.tourId) {
            localStatusOverrides.current.set(tourUpdate.tourId, {
                status: tourUpdate.status,
                updatedAt,
            });
        }
        setSavedTourCards((prev) =>
            normalizeTourCards(prev.map((item) => applyTourStatusUpdate(item, tourUpdate)))
        );
    }, [tourUpdate]);

    const pendingCreate = route.params?.pendingCreate as
        | {
            tourId: string;
            status: 'active' | 'saved';
            scheduledDate: string | null;
            createdAt: string;
            tourName: string;
            recommendations: RecommendedRoute[];
        }
        | undefined;

    useEffect(() => {
        if (!pendingCreate?.recommendations?.length) return;

        const { tourId, status, scheduledDate, createdAt, tourName: name, recommendations } = pendingCreate;
        const cityLabel =
            [recommendations[0]?.route?.city_name, recommendations[0]?.route?.country]
                .filter(Boolean)
                .join(', ') || '';

        const optimisticCards: RouteCardState[] = recommendations.map((item, idx) => ({
            ...item,
            cardId: `optimistic-${createdAt}-${idx}`,
            isOpen: false,
            displayName: name || item.route.name,
            cityLabel,
            extraPlaces: [],
            removedPlaceIds: [],
            tourId,
            status,
            scheduledDate,
            isSavedTour: true,
            updatedAt: createdAt,
            createdAt,
        }));

        setSavedTourCards((prev) => normalizeTourCards([...optimisticCards, ...prev]));
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
        setActiveFilter(status === 'saved' ? 'Saved' : 'Current');

        navigation.setParams({ pendingCreate: undefined } as any);

        const retryTimer = setTimeout(() => {
            loadSavedTours();
        }, 1500);

        return () => clearTimeout(retryTimer);
    }, [pendingCreate, navigation, loadSavedTours]);

    const handleRefresh = useCallback(async () => {
        setRefreshing(true);
        try {
            await loadSavedTours();
        } finally {
            setRefreshing(false);
        }
    }, [loadSavedTours]);

    useEffect(() => {
        if (!addedRouteId || !addedPlaceId) return;

        fetchPlacesByIds([addedPlaceId]).then((places) => {
            const addedPlace = places[0];
            if (!addedPlace) {
                navigation.setParams({ addedPlaceId: undefined, timestamp: undefined } as any);
                return;
            }

            setSavedTourCards((prev) =>
                normalizeTourCards(prev.map((item) => {
                    if (item.route.id !== addedRouteId) return item;
                    if (
                        item.places.some((place) => place.id === addedPlace.id) ||
                        item.extraPlaces.some((place) => place.id === addedPlace.id)
                    ) {
                        showInfo('Location already exists in this route');
                        return item;
                    }
                    return {
                        ...item,
                        extraPlaces: [...item.extraPlaces, addedPlace],
                        isOpen: true,
                    };
                }))
            );
            navigation.setParams({ addedPlaceId: undefined, timestamp: undefined } as any);
        });
    }, [addedPlaceId, addedRouteId, navigation, route.params?.timestamp]);

    const allRoutePlaces = (tour: RouteCardState) => {
        // A saved tour's `places` comes from its persisted `all_places` list.
        // Do not merge the route's current favourite/fallback places here: those
        // are recommendation-time suggestions and can reintroduce locations the
        // user removed before saving (or locations never added to this tour).
        if (tour.isSavedTour) {
            const seen = new Set<string>();
            return tour.places.filter((place) => {
                if (seen.has(place.id)) return false;
                seen.add(place.id);
                return true;
            });
        }

        const favoritePlaces =
            tour.favoritePlaces.length > 0
                ? tour.favoritePlaces
                : tour.favoritePlace
                    ? [tour.favoritePlace]
                    : [];
        const merged = [...tour.places, ...tour.extraPlaces, ...favoritePlaces].filter(
            (place) => !tour.removedPlaceIds.includes(place.id)
        );
        const seen = new Set<string>();
        return merged.filter((place) => {
            if (seen.has(place.id)) return false;
            seen.add(place.id);
            return true;
        });
    };

    const toggleTour = (cardId: string) => {
        setSavedTourCards((prev) =>
            normalizeTourCards(
                prev.map((card) =>
                    card.cardId === cardId ? { ...card, isOpen: !card.isOpen } : card
                )
            )
        );
    };

    const toggleLocationDetails = useCallback((key: string) => {
        setExpandedLocations((prev) => ({
            ...prev,
            [key]: !prev[key],
        }));
    }, []);

    const deleteTour = useCallback((tour: RouteCardState) => {
        const isInProgress = tour.status === 'active' || tour.status === 'paused';
        const message = isInProgress
            ? 'This will end your current tour and remove it. This cannot be undone.'
            : 'This will remove this tour. This cannot be undone.';

        CustomAlert.alert('Delete Tour?', message, [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Delete',
                style: 'destructive',
                onPress: async () => {
                    try {
                        if (tour.tourId) {
                            if (!(await checkInternetConnection())) {
                                setTimeout(() => showError(
                                    'Internet Required',
                                    'Connect to the internet, then try deleting this tour again.',
                                ), 250);
                                return;
                            }

                            // Do not update the list or show success until the
                            // server confirms that the tour document is gone.
                            await deleteUserTour(tour.tourId, { userId: userId || undefined });
                        }

                        if (tour.tourId) deletedTourIds.current.add(tour.tourId);
                        setSavedTourCards((prev) =>
                            normalizeTourCards(
                                prev.filter((card) =>
                                    tour.tourId
                                        ? card.tourId !== tour.tourId
                                        : card.cardId !== tour.cardId
                                )
                            )
                        );
                        setTimeout(() => showInfo('Tour Removed', 'This tour has been removed.'), 250);
                        if (tour.tourId) loadSavedTours();
                    } catch (error) {
                        const errorMessage = error instanceof Error ? error.message : '';
                        const isConnectionFailure =
                            /timed out|network|internet|unavailable|offline/i.test(errorMessage);
                        setTimeout(() => showError(
                            isConnectionFailure ? 'Internet Connection Problem' : 'Delete Failed',
                            isConnectionFailure
                                ? 'We could not confirm the deletion. Check your internet connection and try again.'
                                : errorMessage || 'Unable to remove this tour right now.',
                        ), 250);
                    }
                },
            },
        ]);
    }, [loadSavedTours, userId]);

    const handleStartTour = async (tour: RouteCardState) => {
        let initialLocation: {
            latitude: number;
            longitude: number;
            accuracy: number;
            timestamp: number;
        } | undefined;
        if (tour.status !== 'completed') {
            const online = await withTourActionTimeout(
                checkInternetConnection(),
                5_000,
            ).catch(() => false);
            if (!online) {
                // Starting/resuming has not changed tour state yet, so the
                // user may cancel this prompt. A fresh native connectivity
                // check runs again on every Start/Resume tap.
                showInternetRequiredAlert({ blocking: false });
                return;
            }

            const permissionReady = await requestLocationPermission(true);
            if (!permissionReady) {
                showLocationRequiredAlert();
                return;
            }

            // A permission grant and an enabled GPS switch do not prove that
            // this is the user's current position. Require a fresh, accurate
            // fix before starting so a cached/emulator location cannot silently
            // anchor the tour to a different city.
            try {
                const nativeStatus = await getNativeTourLocationStatus();
                if (nativeStatus?.locationEnabled === false) {
                    showLocationRequiredAlert();
                    return;
                }

                const position = await withTourActionTimeout(getCurrentPosition({
                    enableHighAccuracy: true,
                    timeout: 10_000,
                    maximumAge: 0,
                    distanceFilter: 0,
                }), 12_000);
                const { latitude, longitude, accuracy } = position.coords || {};
                const timestamp = Number(position.timestamp);
                const age = Date.now() - timestamp;
                if (
                    !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
                    !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
                    !Number.isFinite(accuracy) || accuracy <= 0 ||
                    accuracy > TOUR_START_FIX_MAX_ACCURACY_METERS ||
                    !Number.isFinite(timestamp) || age < -5_000 ||
                    age > TOUR_START_FIX_MAX_AGE_MS
                ) {
                    // Do not anchor the tour to a stale or low-quality fix.
                    // The active screen will keep waiting for a valid GPS update.
                } else {
                    initialLocation = { latitude, longitude, accuracy, timestamp };
                }
            } catch {
                // A slow first GPS fix should not be mistaken for disabled
                // location. The active screen continues tracking and waiting.
            }
        }

        const now = new Date().toISOString();

        if (tour.status !== 'completed' && userId) {
            let latestTours: SavedTour[];
            try {
                latestTours = await withTourActionTimeout(
                    fetchUserTours(userId, { serverOnly: true }),
                    8_000,
                );
            } catch {
                showError('Unable to Check Active Tours', 'Please check your connection and try again.');
                return;
            }

            const conflicting = latestTours.find((other) =>
                (other.status === 'active' || other.status === 'paused') &&
                (tour.tourId ? other.id !== tour.tourId : other.id !== tour.cardId)
            );
            if (conflicting) {
                // Repair duplicate active records left by older/racing starts
                // only when no other paused tour is in progress. A paused tour
                // must be ended/deleted before another tour can be opened.
                const conflictingPausedTour = latestTours.some((other) =>
                    other.status === 'paused' &&
                    (tour.tourId ? other.id !== tour.tourId : other.id !== tour.cardId)
                );
                if (
                    tour.status === 'active' &&
                    tour.tourId &&
                    conflicting.status === 'active' &&
                    !conflictingPausedTour
                ) {
                    try {
                        await rescheduleOtherActiveTours({
                            userId,
                            excludeTourId: tour.tourId,
                            scheduledDate: now,
                        });
                    } catch {
                        showError('Unable to Fix Active Tours', 'Please check your connection and try again.');
                        return;
                    }
                    const scheduledAt = now;
                    latestTours
                        .filter((other) => other.status === 'active' && other.id !== tour.tourId)
                        .forEach((other) => {
                            localStatusOverrides.current.set(other.id, {
                                status: 'scheduled',
                                updatedAt: scheduledAt,
                            });
                        });
                    setSavedTourCards((previous) =>
                        previous.map((item) =>
                            item.tourId && item.tourId !== tour.tourId &&
                            latestTours.some((other) => other.id === item.tourId && other.status === 'active')
                                ? { ...item, status: 'scheduled', scheduledDate: scheduledAt, updatedAt: scheduledAt }
                                : item
                        )
                    );
                } else {
                    CustomAlert.alert(
                        'Another Tour In Progress',
                        `Another tour (“${conflicting.title || 'Your saved tour'}”) is ${conflicting.status}. End or delete it before starting this one.`,
                        [{ text: 'OK' }]
                    );
                    return;
                }
            }
        }

        if (tour.status !== 'completed') {
            if (tour.tourId) {
                localStatusOverrides.current.set(tour.tourId, { status: 'active', updatedAt: now });
            }
            setSavedTourCards((prev) =>
                prev.map((item) =>
                    item.cardId === tour.cardId
                        ? { ...item, status: 'active', updatedAt: now, scheduledDate: null }
                        : item
                )
            );
            selectFilter('Current');
        }

        navigation.navigate('MyTourStart', {
            routeId: tour.route.id,
            routeName: tour.displayName,
            tourName: tour.displayName,
            cityLabel: tour.cityLabel,
            extraPlaceIds: tour.extraPlaces.map((place) => place.id),
            removedPlaceIds: tour.removedPlaceIds,
            tourId: tour.tourId || undefined,
            initialSavedTour: tour.savedTour,
            initialLocation,
            initialRouteDetails: tour.savedTour ? {
                route: tour.route,
                places: tour.places,
                events: tour.events,
                favoritePlace: tour.favoritePlace,
                favoritePlaces: tour.favoritePlaces,
                matchedTagCount: tour.matchedTagCount,
            } : undefined,
            autoStart: tour.status !== 'completed',
            // Synchronous hint for TabNavigator's tabPress guard so the
            // alert fires on the very first tab tap after opening an
            // active or resumed tour. The effect in MyTourStart keeps this
            // param in sync as tourStarted toggles afterwards.
            tourActive: tour.status !== 'completed',
            isEdited:
                Boolean(tour.isSavedTour) ||
                tour.extraPlaces.length > 0 ||
                tour.removedPlaceIds.length > 0,
        });

        if (!userId || tour.status === 'completed') return;

        (async () => {
            try {
                const existingSavedTour = tour.tourId
                    ? await fetchUserTourById(tour.tourId)
                    : null;
                const allPlaces = allRoutePlaces(tour);
                let placesToPersist = allPlaces;
                let placeProgress = {};

                let eventsToPersist = tour.events;

                if (existingSavedTour) {
                    placeProgress = buildPlaceProgressFromSavedTour(existingSavedTour);
                    const persistedPlaces = await fetchPlacesByIds(
                        existingSavedTour.all_places.map((item) => item.place_id)
                    );
                    const persistedPlaceMap = new Map(
                        persistedPlaces.map((place) => [place.id, place])
                    );
                    const orderedPersistedPlaces = existingSavedTour.all_places
                        .map((item) => persistedPlaceMap.get(item.place_id))
                        .filter((place): place is FirebasePlace => Boolean(place));
                    placesToPersist =
                        orderedPersistedPlaces.length > 0 ? orderedPersistedPlaces : allPlaces;

                    // Extract events from all_places (new structure) instead of legacy event_ids
                    if (eventsToPersist.length === 0) {
                        const eventIds = (existingSavedTour.all_places || [])
                            .filter((item: any) => item.event_id)
                            .map((item: any) => item.event_id);
                        if (eventIds.length > 0) {
                            eventsToPersist = await fetchEventsByIds(eventIds);
                        } else if ((existingSavedTour.event_ids?.length || 0) > 0) {
                            // Fallback to legacy event_ids if no events in all_places
                            eventsToPersist = await fetchEventsByIds(existingSavedTour.event_ids);
                        }
                    }
                }

                await saveUserTour({
                    tourId: tour.tourId || null,
                    userId,
                    userName: authUser?.name || '',
                    userEmail: authUser?.email || '',
                    route: tour.route,
                    title: tour.displayName,
                    places: placesToPersist,
                    events: eventsToPersist,
                    placeProgress,
                    currentStopIndex: existingSavedTour?.currentStopIndex || 0,
                    isEdited:
                        existingSavedTour?.isEdited ||
                        Boolean(tour.isSavedTour) ||
                        tour.extraPlaces.length > 0 ||
                        tour.removedPlaceIds.length > 0,
                    status: 'active',
                    startedAt: existingSavedTour?.startedAt || now,
                    completedAt: null,
                    scheduledDate: null,
                });
            } catch (error) {
                const message =
                    error instanceof Error ? error.message : 'Unable to start this tour right now.';
                showError('Start Tour Failed', message);
            }
        })();
    };

    const handleEndTour = (tour: RouteCardState) => {
        CustomAlert.alert(
            'End Tour?',
            "You won't be able to resume this tour. You'll keep the points for the stops you've already visited.",
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'End Tour',
                    style: 'destructive',
                    onPress: () => {
                        const now = new Date().toISOString();
                        if (tour.tourId) {
                            localStatusOverrides.current.set(tour.tourId, {
                                status: 'completed',
                                updatedAt: now,
                            });
                        }
                        setSavedTourCards((prev) =>
                            prev.map((item) =>
                                item.cardId === tour.cardId
                                    ? { ...item, status: 'completed', updatedAt: now }
                                    : item
                            )
                        );

                        if (!userId || !tour.tourId) return;

                        return (async () => {
                            try {
                                const existingSavedTour = await fetchUserTourById(tour.tourId!);
                                if (!existingSavedTour) return;
                                const placeProgress = buildPlaceProgressFromSavedTour(existingSavedTour);
                                const persistedPlaces = await fetchPlacesByIds(
                                    existingSavedTour.all_places.map((item) => item.place_id)
                                );
                                const persistedPlaceMap = new Map(
                                    persistedPlaces.map((place) => [place.id, place])
                                );
                                const orderedPlaces = existingSavedTour.all_places
                                    .map((item) => persistedPlaceMap.get(item.place_id))
                                    .filter((p): p is FirebasePlace => Boolean(p));

                                let eventsToPersist = tour.events;
                                if (eventsToPersist.length === 0) {
                                    const eventIds = (existingSavedTour.all_places || [])
                                        .filter((item: any) => item.event_id)
                                        .map((item: any) => item.event_id);
                                    if (eventIds.length > 0) {
                                        eventsToPersist = await fetchEventsByIds(eventIds);
                                    } else if ((existingSavedTour.event_ids?.length || 0) > 0) {
                                        // Fallback to legacy event_ids if no events in all_places
                                        eventsToPersist = await fetchEventsByIds(
                                            existingSavedTour.event_ids
                                        );
                                    }
                                }

                                const allPlacesAndEvents = [
                                    ...(orderedPlaces.length > 0 ? orderedPlaces : allRoutePlaces(tour)).map((p, idx) => ({
                                        place_id: p.id,
                                        visited: Boolean(placeProgress?.[p.id]?.visited),
                                        visitedAt: placeProgress?.[p.id]?.visitedAt || null,
                                        pointsEarned: Number(placeProgress?.[p.id]?.pointsEarned || 0),
                                        proofImageUri: placeProgress?.[p.id]?.proofImageUri || null,
                                        addedByUser: Boolean(placeProgress?.[p.id]?.addedByUser),
                                        order: idx + 1,
                                    })),
                                    ...(eventsToPersist || []).map((e, idx) => ({
                                        event_id: e.id,
                                        visited: false,
                                        visitedAt: null,
                                        pointsEarned: 0,
                                        proofImageUri: null,
                                        addedByUser: false,
                                        order: (orderedPlaces.length > 0 ? orderedPlaces.length : allRoutePlaces(tour).length) + idx + 1,
                                    })),
                                ];

                                await saveUserTour({
                                    tourId: tour.tourId,
                                    userId,
                                    userName: authUser?.name || '',
                                    userEmail: authUser?.email || '',
                                    route: tour.route,
                                    title: tour.displayName,
                                    places: orderedPlaces.length > 0 ? orderedPlaces : allRoutePlaces(tour),
                                    events: eventsToPersist,
                                    placeProgress,
                                    currentStopIndex: existingSavedTour.currentStopIndex,
                                    isEdited: existingSavedTour.isEdited,
                                    status: 'completed',
                                    startedAt: existingSavedTour.startedAt,
                                    completedAt: now,
                                    allPlacesAndEvents,
                                    scheduledDate: null,
                                });
                            } catch (error) {
                                const message =
                                    error instanceof Error
                                        ? error.message
                                        : 'Unable to end this tour right now.';
                                showError('End Tour Failed', message);
                            }
                        })();
                    },
                },
            ]
        );
    };

    const handleToggleFavorite = async (tour: RouteCardState) => {
        const favoriteId = tour.tourId || tour.route.id;
        if (isFavorite(favoriteId)) {
            try {
                const removeRequest = removeFromFavorites(favoriteId, 'Route');
                requestAnimationFrame(() => {
                    showInfo('Removed from Favorites', `${tour.displayName} removed successfully`);
                });
                await removeRequest;
            } catch {
                showError('Favorites Update Failed', 'Unable to remove this tour right now.');
            }
            return;
        }

        try {
            const addRequest = addToFavorites({
                id: favoriteId,
                title: tour.displayName,
                description: tour.cityLabel || 'Tour',
                image:
                    tour.places[0]?.imageUrl ||
                    tour.favoritePlace?.imageUrl ||
                    tour.events[0]?.coverImage ||
                    '',
                category: 'Route',
                routeName: 'MyTourStart',
                routeParams: {
                    routeId: tour.route.id,
                    routeName: tour.displayName,
                    tourName: tour.displayName,
                    cityLabel: tour.cityLabel,
                    extraPlaceIds: tour.extraPlaces.map((place) => place.id),
                    removedPlaceIds: tour.removedPlaceIds,
                    tourId: tour.tourId,
                    isEdited:
                        Boolean(tour.isSavedTour) ||
                        tour.extraPlaces.length > 0 ||
                        tour.removedPlaceIds.length > 0,
                },
                city_name: tour.route.city_name,
                country: tour.route.country,
            });
            requestAnimationFrame(() => {
                showSuccess('Added to Favorites', `${tour.displayName} added successfully`);
            });
            await addRequest;
        } catch {
            showError('Favorites Update Failed', 'Unable to add this tour right now.');
        }
    };

    const allCards = useMemo(() => {
        const statusPriority = (status?: string) => {
            if (status === 'active') return 0;
            if (status === 'paused') return 1;
            if (status === 'scheduled') return 2;
            if (status === 'completed') return 3;
            return 4;
        };

        return [...savedTourCards].sort((a, b) => {
            const statusDiff = statusPriority(a.status) - statusPriority(b.status);
            if (statusDiff !== 0) return statusDiff;
            const aTime = a.updatedAt || a.createdAt || '';
            const bTime = b.updatedAt || b.createdAt || '';
            return bTime.localeCompare(aTime);
        });
    }, [savedTourCards]);

    const visibleCards = useMemo(() => {
        switch (activeFilter) {
            case 'Current':
                return allCards.filter(
                    (tour) => tour.status === 'active' || tour.status === 'paused'
                );
            case 'Saved':
                return allCards.filter((tour) => tour.status === 'saved');
            case 'Completed':
                return allCards.filter((tour) => tour.status === 'completed');
            case 'Favorites':
                return allCards.filter((tour) =>
                    isFavorite(tour.tourId || tour.route.id)
                );
            default:
                // "All" must include scheduled tours as well. Hiding them
                // here made the screen look empty while tour records still
                // existed, leaving the tabs visible with no cards.
                return allCards;
        }
    }, [activeFilter, allCards, isFavorite]);

    const goToCreateTour = () => navigation.navigate('CreateTour');

    const getTourStatusBadge = (tour: RouteCardState): { label: string; color: string } | null => {
        if (tour.status === 'paused') return { label: 'Paused', color: '#F59E0B' };
        if (tour.status === 'saved') return { label: 'Saved', color: COLORS.BUTTON_COLOR };
        if (tour.status === 'active') return { label: 'Active', color: COLORS.TEXT_GREEN };
        if (tour.status === 'completed')
            return { label: 'Completed', color: COLORS.TEXT_GREEN };
        return null;
    };

    const getStartBtnLabel = (tour: RouteCardState): string => {
        if (tour.status === 'paused') return 'Resume Tour';
        if (tour.status === 'completed') return 'View Tour';
        return 'Start Tour';
    };

    const renderFilteredEmptyState = () => {
        const messageMap: Record<TourFilter, string> = {
            All: 'No tours available yet. Create a new tour to get started.',
            Current: 'No active tours right now.',
            Saved: 'No saved tours yet.',
            Completed: 'No completed tours yet.',
            Favorites: 'No favorite tours yet. Tap the heart on a tour to add it here.',
        };
        return (
            <View style={styles.filteredEmptyWrap}>
                <MapIconMain width={150} height={96} />
                <Text style={styles.filteredEmptyTitle}>{messageMap[activeFilter]}</Text>
            </View>
        );
    };

    const renderTourCard = (tour: RouteCardState) => {
        const locations = allRoutePlaces(tour);
        const previewImage =
            tour.places[0]?.imageUrl ||
            tour.favoritePlace?.imageUrl ||
            tour.events[0]?.coverImage ||
            '';
        const badge = getTourStatusBadge(tour);

        return (
            <View key={tour.cardId} style={tourCardStyles.tourCard}>
                <TourCardHeader
                    title={tour.displayName}
                    previewImage={previewImage}
                    locationCount={locations.length}
                    badge={badge}
                    favorite={isFavorite(tour.tourId || tour.route.id)}
                    expanded={tour.isOpen}
                    openLabel={getStartBtnLabel(tour)}
                    onOpen={() => handleStartTour(tour)}
                    onFavorite={() => handleToggleFavorite(tour)}
                    onToggle={() => toggleTour(tour.cardId)}
                    onDelete={() => deleteTour(tour)}
                />

                {tour.isOpen && (
                    <View style={styles.cardBottom}>
                        <View style={styles.locationHeader}>
                            <Text style={styles.locationTitle}>Locations</Text>

                            {/* Saved tours should only be started/resumed here.
                                Keep this action commented for a future edit flow. */}
                            {/* {tour.status !== 'completed' ? (
                                <ActionTouchable
                                    style={styles.addLocBtn}
                                    onPress={() =>
                                        navigation.navigate('AddLocations', {
                                            routeId: tour.route.id,
                                            cityLabel: tour.cityLabel,
                                            fromScreen: 'MyTour',
                                            existingPlaceIds: locations.map((location) => location.id),
                                        })
                                    }
                                >
                                    <IconPlus width={11} height={11} />
                                    <Text style={styles.addLocation}>Add Locations</Text>
                                </ActionTouchable>
                            ) : null} */}
                        </View>

                        {locations.map((loc) => {
                            const detailKey = `${tour.cardId}:${loc.id}`;
                            const isExpanded = Boolean(expandedLocations[detailKey]);
                            const hasDetails = Boolean(loc.address || loc.description);

                            return (
                                <View key={loc.id} style={styles.locationCard}>
                                    <View style={styles.locationRow}>
                                        <View style={styles.locationLeft}>
                                            <CreatedTourLocationIcon width={20} height={20} />
                                            <Text style={styles.locationText}>{loc.name}</Text>
                                        </View>
                                        {hasDetails ? (
                                            <ActionTouchable
                                                hitSlop={8}
                                                style={styles.locationToggle}
                                                onPress={() => toggleLocationDetails(detailKey)}
                                            >
                                                {isExpanded ? (
                                                    <IconUp width={16} height={16} />
                                                ) : (
                                                    <DownArrow width={16} height={16} />
                                                )}
                                            </ActionTouchable>
                                        ) : null}
                                    </View>
                                    {isExpanded ? (
                                        <View style={styles.locationDetails}>
                                            {loc.address ? (
                                                <Text style={styles.locationMetaText}>
                                                    {loc.address}
                                                </Text>
                                            ) : null}
                                            {loc.description ? (
                                                <Text style={styles.locationDescription}>
                                                    {loc.description}
                                                </Text>
                                            ) : null}
                                        </View>
                                    ) : null}
                                </View>
                            );
                        })}

                        {tour.events && tour.events.length > 0 ? (
                            <>
                                <Text style={styles.eventsTitle}>Events</Text>
                                {tour.events.map((event) => {
                                    const detailKey = `${tour.cardId}:event:${event.id}`;
                                    const isExpanded = Boolean(expandedLocations[detailKey]);
                                    const eventDate = event.startDate
                                        ? new Date(event.startDate).toLocaleDateString()
                                        : '';
                                    const eventTime = event.startTime || '';
                                    const locationLine = [
                                        event.city_name,
                                        event.country,
                                    ]
                                        .filter(Boolean)
                                        .join(', ');
                                    const hasDetails = Boolean(
                                        event.description ||
                                        event.address ||
                                        locationLine ||
                                        eventDate ||
                                        eventTime ||
                                        event.endDate
                                    );

                                    return (
                                        <View key={event.id} style={styles.locationCard}>
                                            <View style={styles.locationRow}>
                                                <View style={styles.locationLeft}>
                                                    {isPodcastEvent(event) ? (
                                                        <PodcastEvent width={20} height={20} />
                                                    ) : (
                                                        <PrideEvent width={20} height={20} />
                                                    )}
                                                    <Text style={styles.locationText}>
                                                        {event.title}
                                                    </Text>
                                                </View>
                                                {hasDetails ? (
                                                    <ActionTouchable
                                                        hitSlop={8}
                                                        style={styles.locationToggle}
                                                        onPress={() =>
                                                            toggleLocationDetails(detailKey)
                                                        }
                                                    >
                                                        {isExpanded ? (
                                                            <IconUp width={16} height={16} />
                                                        ) : (
                                                            <DownArrow width={16} height={16} />
                                                        )}
                                                    </ActionTouchable>
                                                ) : null}
                                            </View>
                                            {isExpanded ? (
                                                <View style={styles.locationDetails}>
                                                    {eventDate || eventTime ? (
                                                        <Text style={styles.locationMetaText}>
                                                            {eventDate}
                                                            {eventTime ? ` • ${eventTime}` : ''}
                                                            {event.endDate &&
                                                            event.endDate !== event.startDate
                                                                ? ` – ${new Date(event.endDate).toLocaleDateString()}`
                                                                : ''}
                                                        </Text>
                                                    ) : null}
                                                    {locationLine ? (
                                                        <Text style={styles.locationMetaText}>
                                                            {locationLine}
                                                        </Text>
                                                    ) : null}
                                                    {event.address ? (
                                                        <Text style={styles.locationMetaText}>
                                                            {event.address}
                                                        </Text>
                                                    ) : null}
                                                    {event.description ? (
                                                        <Text style={styles.locationDescription}>
                                                            {event.description}
                                                        </Text>
                                                    ) : null}
                                                </View>
                                            ) : null}
                                        </View>
                                    );
                                })}
                            </>
                        ) : null}
                        {tour.status === 'active' || tour.status === 'paused' ? (
                            <View style={styles.actionRow}>
                                <ActionTouchable
                                    style={styles.cardEndBtn}
                                    onPress={() => handleEndTour(tour)}
                                >
                                    <Text style={styles.cardEndBtnText}>End Tour</Text>
                                </ActionTouchable>
                            </View>
                        ) : null}
                    </View>
                )}
            </View>
        );
    };

    const footerPadding = Math.max(insets.bottom, 10);

    return (
        <View style={styles.container}>
            <TopHeader title="My Tours" />

            {initialLoad ? (
                <View style={styles.loaderWrap}>
                    <LoadingCards count={3} />
                </View>
            ) : allCards.length === 0 && hasConfirmedNoTours ? (
                <TourIntro
                    onCreate={() => openModal('location')}
                    refreshing={refreshing}
                    onRefresh={handleRefresh}
                    bottomInset={bottomHeight + 40}
                />
            ) : (
                <View style={styles.mainContent}>
                    <ScrollView
                        horizontal
                        style={styles.filtersScroll}
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.filterRow}
                    >
                        {TOUR_FILTERS.map((item) => (
                            <ActionTouchable
                                key={item}
                                style={[
                                    styles.filterChip,
                                    activeFilter === item && styles.filterChipActive,
                                ]}
                                onPress={() => selectFilter(item)}
                            >
                                <Text
                                    style={[
                                        styles.filterChipText,
                                        activeFilter === item && styles.filterChipTextActive,
                                    ]}
                                >
                                    {item}
                                </Text>
                            </ActionTouchable>
                        ))}
                    </ScrollView>

                    <FlatList
                        ref={listRef}
                        style={styles.listScroll}
                        data={visibleCards}
                        keyExtractor={(item) => item.cardId}
                        renderItem={({ item }) => renderTourCard(item)}
                        ListEmptyComponent={renderFilteredEmptyState}
                        showsVerticalScrollIndicator={false}
                        contentContainerStyle={styles.tourList}
                        initialNumToRender={4}
                        maxToRenderPerBatch={4}
                        windowSize={5}
                        refreshControl={
                            <RefreshControl
                                refreshing={refreshing}
                                onRefresh={handleRefresh}
                                tintColor={COLORS.BUTTON_COLOR}
                            />
                        }
                    />

                    <ActionTouchable
                        activeOpacity={0.85}
                        onPress={goToCreateTour}
                        style={[
                            styles.fab,
                            { bottom: footerPadding },
                        ]}
                    >
                        <IconPlus width={12} height={12} />
                        <Text style={styles.fabText}>Create Tour</Text>
                    </ActionTouchable>
                </View>
            )}

            <LocationModal
                visible={modals.location}
                title="Select Your Location"
                locations={locationSuggestions}
                cityOnlyResults
                searchValue={locationSearch}
                onSearchChange={setLocationSearch}
                loadingSuggestions={loadingSuggestions}
                onClose={() => closeModal('location')}
                onDismiss={() => finishModalHandoff('location')}
                onNext={(location) => {
                    setSelectedLocation(location);
                    handoffModal('location', 'preference');
                }}
            />

            <PreferenceModal
                visible={modals.preference}
                loading={loadingRoutes}
                deferSelection
                preferences={tagNames}
                selectedPrefs={selectedPrefs}
                togglePreference={togglePreference}
                clearAll={() => setSelectedPrefs([])}
                onClose={(chosenPrefs) => {
                    setSelectedPrefs(chosenPrefs);
                    cancelRouteRequest();
                    closeModal('preference');
                }}
                onDismiss={() => finishModalHandoff('preference')}
                mode="myTour"
                showTwoButtons
                secondaryLabel="Back"
                primaryLabel="Next"
                onSecondary={(chosenPrefs) => {
                    setSelectedPrefs(chosenPrefs);
                    cancelRouteRequest();
                    handoffModal('preference', 'location');
                }}
                onPrimary={handleOpenNameModal}
            />

            <NameTourModal
                visible={modals.name}
                tourName={tourName}
                setTourName={setTourName}
                onClose={() => closeModal('name')}
                onConfirm={(nextName) => handleNameConfirm(nextName)}
                onUpdateLater={handleUpdateLater}
                onDismiss={finishSuggestionNavigation}
            />

            {transitioningToSuggestion ? (
                <View style={styles.transitionOverlay}>
                    <ActivityIndicator size="large" color={COLORS.BUTTON_COLOR} />
                    <Text style={styles.transitionText}>Opening your tour…</Text>
                </View>
            ) : null}

        </View>
    );
};

export default MyTour;

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#F9F9F9',
    },
    transitionOverlay: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: '#F9F9F9',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10,
    },
    transitionText: {
        marginTop: 14,
        color: COLORS.TEXT_PRIMARY,
        fontSize: FONT_SIZE.TEXT,
        fontFamily: FONT_FAMILY.InterTight_Medium,
    },
    loaderWrap: {
        flex: 1,
        paddingHorizontal: 23,
        paddingTop: 24,
    },
    mainContent: {
        flex: 1,
    },
    listScroll: {
        flex: 1,
    },
    filtersScroll: {
        flexGrow: 0,
    },
    tourList: {
        paddingHorizontal: 23,
        paddingTop: 8,
        paddingBottom: 64,
    },
    fab: {
        position: 'absolute',
        right: 20,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 16,
        height: 40,
        borderRadius: 20,
        backgroundColor: COLORS.BUTTON_COLOR,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.18,
        shadowRadius: 6,
        elevation: 5,
    },
    fabText: {
        color: COLORS.WHITE,
        fontSize: FONT_SIZE.SMALL_TEXT,
        fontFamily: FONT_FAMILY.InterTight_SemiBold,
    },
    filteredEmptyWrap: {
        flex: 1,
        minHeight: 420,
        paddingHorizontal: 23,
        paddingTop: 24,
        paddingBottom: 32,
        alignItems: 'center',
        justifyContent: 'center',
    },
    filteredEmptyTitle: {
        marginTop: 18,
        fontSize: FONT_SIZE.LARGE_TEXT,
        fontFamily: FONT_FAMILY.InterTight_Medium,
        color: COLORS.TEXT_SECONDARY,
        textAlign: 'center',
    },
    filterRow: {
        paddingHorizontal: 23,
        paddingTop: 18,
        paddingBottom: 8,
        gap: 10,
    },
    filterChip: {
        height: 46,
        minWidth: 88,
        paddingHorizontal: 20,
        borderRadius: 23,
        backgroundColor: COLORS.WHITE,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: '#E6E6E6',
    },
    filterChipActive: {
        backgroundColor: COLORS.BUTTON_COLOR,
        borderColor: COLORS.BUTTON_COLOR,
    },
    filterChipText: {
        fontSize: FONT_SIZE.TEXT,
        fontFamily: FONT_FAMILY.InterTight_Medium,
        color: COLORS.TEXT_PRIMARY,
    },
    filterChipTextActive: {
        color: COLORS.WHITE,
    },

    actionRow: {
        marginTop: 10,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
    },

    cardEndBtn: {
        height: 36,
        paddingHorizontal: 16,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: COLORS.LOGOUT_TEXT,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: COLORS.LOUGOUT_COLOR,
    },
    cardEndBtnText: {
        color: COLORS.LOGOUT_TEXT,
        fontSize: FONT_SIZE.TEXT,
        fontFamily: FONT_FAMILY.InterTight_SemiBold,
    },
    cardBottom: {
        marginHorizontal: 16,
        marginBottom: 16,
        paddingHorizontal: 12,
        paddingVertical: 18,
        borderRadius: 12,
        backgroundColor: '#95D8EA20',
    },
    locationHeader: {
        marginBottom: 10,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    locationTitle: {
        fontSize: FONT_SIZE.TEXT,
        fontFamily: FONT_FAMILY.Poppins_SemiBold,
        color: COLORS.TEXT_PRIMARY,
    },
    addLocBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    addLocation: {
        fontSize: FONT_SIZE.SMALL_TEXT,
        fontFamily: FONT_FAMILY.InterTight_Medium,
        color: COLORS.BUTTON_COLOR,
    },
    locationCard: {
        paddingVertical: 6,
    },
    locationRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    locationLeft: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
    },
    locationText: {
        flex: 1,
        fontSize: FONT_SIZE.TEXT,
        fontFamily: FONT_FAMILY.InterTight_Regular,
        color: COLORS.TEXT_PRIMARY,
    },
    locationToggle: {
        width: 20,
        height: 20,
        alignItems: 'center',
        justifyContent: 'center',
    },
    locationDetails: {
        marginTop: 8,
        marginLeft: 29,
        gap: 4,
    },
    locationMetaText: {
        fontSize: FONT_SIZE.PILL_TEXT,
        fontFamily: FONT_FAMILY.InterTight_Medium,
        color: COLORS.TEXT_PRIMARY,
        lineHeight: 18,
    },
    locationDescription: {
        fontSize: FONT_SIZE.PILL_TEXT,
        fontFamily: FONT_FAMILY.InterTight_Regular,
        color: COLORS.TEXT_SECONDARY,
        lineHeight: 18,
    },
    eventsTitle: {
        marginTop: 10,
        marginBottom: 6,
        fontSize: FONT_SIZE.TEXT,
        fontFamily: FONT_FAMILY.Poppins_SemiBold,
        color: COLORS.TEXT_PRIMARY,
    },

});
