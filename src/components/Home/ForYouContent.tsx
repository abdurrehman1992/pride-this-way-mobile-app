import ActionTouchable from "../common/ActionTouchable";
import LoadingCards from '../common/LoadingCards';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Image,
  ActivityIndicator,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import CustomSearchInput from './CustomSearchInput';
import PlacesArroundCard from '../../components/Home/PlacesArroundCard';
import RecommendedForYou from '../../components/Home/RecommendedForYou';
import LocationModal from '../../components/modals/LocationModal';
import PreferenceModal from '../../components/modals/PreferenceModal';
import { COLORS } from '../../constants/colors';
import { FONT_FAMILY, FONT_SIZE } from '../../constants/fonts';
import { DetailBackground, FilterIcon } from '../../constants/images';
import {
  getRecommendations,
  AIRecommendations,
  AIPlace,
  getPlaceOpenStatus,
  resolveGoogleGroundedImageUrl,
  sanitizeImageUrl,
} from '../../services/aiService';
import { buildRecommendationQueryKey } from '../../utils/recommendationQuery';
import { searchLocationSuggestions } from '../../services/myTourService';

type Props = {
  location: string;
  prefs: string[];
  preferenceOptions: string[];
  onReset?: () => void;
};

const RECOMMENDATION_PAGE_SIZE = 8;
const PHOTO_BATCH_SIZE = 3;
const LOAD_MORE_PHOTO_WAIT_MS = 1_800;

const ForYouContent: React.FC<Props> = ({ location, prefs, preferenceOptions, onReset }) => {
  const navigation = useNavigation<any>();
  const [visibleCount, setVisibleCount] = useState(RECOMMENDATION_PAGE_SIZE);
  const [loadingMore, setLoadingMore] = useState(false);
  const [showAllPlaces, setShowAllPlaces] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [selectedLocation, setSelectedLocation] = useState<string | null>(
    location || null,
  );
  const [selectedPrefs, setSelectedPrefs] = useState<string[]>(prefs);
  const [modals, setModals] = useState({
    location: false,
    preference: false,
  });
  const [draftLocation, setDraftLocation] = useState('');
  const [draftPreferences, setDraftPreferences] = useState<string[]>([]);
  const [data, setData] = useState<AIRecommendations | null>(null);
  const [loading, setLoading] = useState(Boolean(location));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [errorReason, setErrorReason] = useState('');
  const lastRequestKeyRef = useRef<string | null>(null);
  const loadedQueryKeyRef = useRef<string | null>(null);
  const pendingQueryKeyRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const [placePhotos, setPlacePhotos] = useState<Record<string, string>>({});
  const photoRequestsRef = useRef(new Map<string, Promise<string | undefined>>());
  const [now, setNow] = useState(() => new Date());

  const hasFilters = selectedLocation || selectedPrefs.length > 0;

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  const loadRecommendations = useCallback(async (loc: string, preferences: string[], force = false) => {
    const queryKey = buildRecommendationQueryKey(loc, preferences);
    if (!loc || pendingQueryKeyRef.current === queryKey ||
      (!force && lastRequestKeyRef.current === queryKey)) return;

    const requestId = ++requestIdRef.current;
    lastRequestKeyRef.current = queryKey;
    pendingQueryKeyRef.current = queryKey;
    const keepResults = loadedQueryKeyRef.current === queryKey;
    setLoading(!keepResults);
    setRefreshing(force);
    setLoadingMore(false);
    setError(false);
    setErrorReason('');
    if (!keepResults) {
      loadedQueryKeyRef.current = null;
      setData(null);
      setVisibleCount(RECOMMENDATION_PAGE_SIZE);
      setShowAllPlaces(false);
    }

    try {
      const cities = await searchLocationSuggestions(loc);
      if (requestId !== requestIdRef.current) return;
      const selectedCity = cities.find(city => city.label.toLowerCase() === loc.trim().toLowerCase())
        ?? cities[0];
      const coordinates = selectedCity?.coordinates;
      if (!coordinates || !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) {
        setErrorReason('Could not find the selected city. Choose a city from the location list and try again.');
        setError(true);
        return;
      }

      const [longitude, latitude] = coordinates;
      const result = await getRecommendations(selectedCity.label, preferences, { latitude, longitude });
      if (requestId === requestIdRef.current) {
        loadedQueryKeyRef.current = queryKey;
        if (force) photoRequestsRef.current.clear();
        setData(result);
      }
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      setErrorReason(error instanceof Error ? error.message : 'Could not load nearby places. Please try again.');
      setError(true);
    } finally {
      if (requestId === requestIdRef.current) {
        pendingQueryKeyRef.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const nextLocation = location || null;
    const nextPrefs = [...prefs].sort();
    const currentKey = buildRecommendationQueryKey(selectedLocation || '', [...selectedPrefs].sort());
    const nextKey = buildRecommendationQueryKey(nextLocation || '', nextPrefs);
    if (currentKey === nextKey) return;
    setSelectedLocation(nextLocation);
    setSelectedPrefs(prefs);
  }, [location, prefs]);

  useEffect(() => {
    if (!selectedLocation) {
      requestIdRef.current += 1;
      lastRequestKeyRef.current = null;
      loadedQueryKeyRef.current = null;
      pendingQueryKeyRef.current = null;
      setLoading(false);
      setRefreshing(false);
      setData(null);
      setError(false);
      return;
    }
    void loadRecommendations(selectedLocation, selectedPrefs);
  }, [loadRecommendations, selectedLocation, selectedPrefs]);

  const openLocationModal = () => {
    setDraftLocation(selectedLocation || '');
    setDraftPreferences(selectedPrefs);
    setModals({ location: true, preference: false });
  };

  const closeModals = () => {
    setModals({ location: false, preference: false });
  };

  const handleLocationNext = (loc: string) => {
    setDraftLocation(loc);
    setModals({ location: false, preference: true });
  };

  const handleApplyPreferences = (newPrefs: string[]) => {
    setSelectedLocation(draftLocation);
    setSelectedPrefs(Array.from(new Set(newPrefs)));
    closeModals();
  };

  const resetFilters = () => {
    requestIdRef.current += 1;
    setSelectedLocation(null);
    setSelectedPrefs([]);
    setData(null);
    if (onReset) onReset();
  };

  const togglePref = (item: string) => {
    setDraftPreferences(prev =>
      prev.includes(item) ? prev.filter(i => i !== item) : [...prev, item],
    );
  };

  const filteredPlaces = useMemo(() => {
    const query = searchText.toLowerCase();
    return (data?.placesAroundYou ?? []).filter(item => item.title.toLowerCase().includes(query));
  }, [data, searchText]);

  const filteredRecommended = useMemo(() => {
    const query = searchText.toLowerCase();
    return (data?.recommendedForYou ?? []).filter(item => item.title.toLowerCase().includes(query));
  }, [data, searchText]);

  const displayedData = useMemo(
    () => filteredRecommended.slice(0, visibleCount),
    [filteredRecommended, visibleCount],
  );
  const displayedPlaces = useMemo(
    () => showAllPlaces ? filteredPlaces : filteredPlaces.slice(0, RECOMMENDATION_PAGE_SIZE),
    [filteredPlaces, showAllPlaces],
  );

  const requestPhoto = useCallback((place: AIPlace) => {
    const cached = photoRequestsRef.current.get(place.id);
    if (cached) return cached;
    const request = resolveGoogleGroundedImageUrl(place.title, place.location);
    photoRequestsRef.current.set(place.id, request);
    return request;
  }, []);

  useEffect(() => {
    if (!loadingMore) return;
    let cancelled = false;
    const nextCount = Math.min(visibleCount + RECOMMENDATION_PAGE_SIZE, filteredRecommended.length);
    const firstPhotos = filteredRecommended.slice(visibleCount, nextCount)
      .filter(place => !place.googleMaps && !sanitizeImageUrl(place.imageUrl))
      .slice(0, PHOTO_BATCH_SIZE);

    const revealPage = () => {
      if (cancelled) return;
      cancelled = true;
      setVisibleCount(nextCount);
      setLoadingMore(false);
    };
    const timer = setTimeout(revealPage, LOAD_MORE_PHOTO_WAIT_MS);
    void Promise.allSettled(firstPhotos.map(requestPhoto)).then(revealPage);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filteredRecommended, loadingMore, requestPhoto, visibleCount]);

  useEffect(() => {
    let cancelled = false;
    const places = new Map(
      [...displayedPlaces, ...displayedData].map(place => [place.id, place]),
    );
    const missing = [...places.values()].filter(place => !place.googleMaps && !sanitizeImageUrl(place.imageUrl));

    const loadPhotos = async () => {
      for (let index = 0; index < missing.length && !cancelled; index += PHOTO_BATCH_SIZE) {
        await Promise.all(missing.slice(index, index + PHOTO_BATCH_SIZE).map(async place => {
          const url = await requestPhoto(place);
          if (!cancelled && url) {
            setPlacePhotos(previous => ({ ...previous, [place.id]: url }));
          }
        }));
      }
    };

    void loadPhotos();
    return () => { cancelled = true; };
  }, [displayedData, displayedPlaces, requestPhoto]);

  const photoFor = (item: AIPlace) => sanitizeImageUrl(item.imageUrl) || placePhotos[item.id];

  const renderRecommendedItem = ({ item }: { item: AIPlace }) => (
    <RecommendedForYou
      id={item.id}
      title={item.title}
      description={item.description}
      rating={item.rating}
      distance={[item.googleMaps ? "Google Maps" : item.aiSuggested ? "AI suggestion" : "", item.distance].filter(Boolean).join(" · ")}
      image={photoFor(item)}
      fallbackImage={item.fallbackImageUrl || DetailBackground}
      showFavorite={!item.googleMaps}
      category={item.category || 'Place'}
      originalPlace={(item as any).originalPlace}
      onPress={() =>
        navigation.navigate('RecommendationDetials', {
          item: {
            ...item,
            image: photoFor(item),
            imageUrl: photoFor(item),
          },
        })
      }
    />
  );

  return (
    <View style={styles.container}>
      <FlatList
        data={displayedData}
        keyExtractor={item => item.id}
        style={styles.feed}
        contentContainerStyle={styles.feedContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator
        refreshing={refreshing}
        onRefresh={selectedLocation ? () => loadRecommendations(selectedLocation, selectedPrefs, true) : undefined}
        renderItem={renderRecommendedItem}
        ListEmptyComponent={!loading && data && filteredPlaces.length === 0 ? (
          <Text style={styles.errorReasonText}>
            {searchText ? 'No places match your search.' : `No places found within ${data.radiusKm ?? 20} km in the selected city.`}
          </Text>
        ) : null}
        ListFooterComponent={!loading && displayedData.length < filteredRecommended.length ? (
          <ActionTouchable
            style={[styles.headerAction, styles.loadMore]}
            disabled={loadingMore}
            showLoader={false}
            accessibilityLabel={loadingMore ? 'Loading more places' : 'Show more places'}
            accessibilityState={{ busy: loadingMore }}
            onPress={() => setLoadingMore(true)}
          >
            {loadingMore
              ? <ActivityIndicator size="small" color={COLORS.BUTTON_COLOR} />
              : <Text style={styles.seeAllText}>Show more places</Text>}
          </ActionTouchable>
        ) : null}
        ListHeaderComponent={
          <>
            <View style={styles.search}>
              <CustomSearchInput
                value={searchText}
                onChangeText={(text: string) => {
                  setLoadingMore(false);
                  setSearchText(text);
                }}
                rightIcon={
                  <ActionTouchable onPress={openLocationModal}>
                    <Image source={FilterIcon} style={styles.filterIcon} />
                  </ActionTouchable>
                }
              />
            </View>
            {hasFilters && (
              <View style={styles.filterSection}>
                <View style={styles.filterHeader}>
                  <Text style={styles.filterTitle}>Selected City & Preferences</Text>
                  <ActionTouchable onPress={resetFilters}>
                    <Text style={styles.reset}>Reset</Text>
                  </ActionTouchable>
                </View>
                <View style={styles.filterRow}>
                  {selectedLocation && (
                    <View style={styles.chip}>
                      <Text style={styles.chipText}>{selectedLocation}</Text>
                      <ActionTouchable onPress={() => {
                        setSelectedLocation(null);
                      }}>
                        <Text style={styles.remove}>✕</Text>
                      </ActionTouchable>
                    </View>
                  )}

                  {selectedPrefs.map(item => (
                    <View key={item} style={styles.chip}>
                      <Text style={styles.chipText}>{item}</Text>
                      <ActionTouchable
                        onPress={() =>
                          setSelectedPrefs(prev => prev.filter(i => i !== item))
                        }
                      >
                        <Text style={styles.remove}>✕</Text>
                      </ActionTouchable>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {loading && (
              <View style={styles.loadingWrap}>
                <View style={styles.loadingStatus}>
                  <ActivityIndicator size="small" color={COLORS.BUTTON_COLOR} />
                  <Text style={styles.loadingText}>
                    Finding the best spots for you…
                  </Text>
                </View>
                <LoadingCards count={2} variant="image" />
              </View>
            )}

            {error && !loading && (
              <View style={styles.errorWrap}>
                <Text style={styles.errorText}>{data ? 'Couldn’t refresh recommendations.' : 'Couldn’t load recommendations.'}</Text>
                <Text style={styles.errorReasonText}>
                  {errorReason || 'Please check your connection and try again.'}
                </Text>
                <ActionTouchable
                  style={styles.retryBtn}
                  disabled={loading}
                  onPress={() => loadRecommendations(selectedLocation || '', selectedPrefs, true)}
                >
                  <Text style={styles.retryText}>Retry</Text>
                </ActionTouchable>
              </View>
            )}

            {!loading && Boolean(filteredPlaces.length || filteredRecommended.length) && (
              <>
                <View>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionHeaderText} numberOfLines={2}>
                      Places Around You{data?.radiusKm ? ` · ${data.radiusKm} km` : ''}
                    </Text>
                    <ActionTouchable
                      onPress={() => setShowAllPlaces(!showAllPlaces)}
                      style={styles.headerAction}
                    >
                      <Text style={styles.seeAllText}>
                        {showAllPlaces ? 'Show Less' : 'See All'}
                      </Text>
                    </ActionTouchable>
                  </View>

                  <FlatList
                    data={displayedPlaces}
                    horizontal
                    keyExtractor={item => item.id}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.listContainer}
                    renderItem={({ item }) => {
                      const availability = getPlaceOpenStatus(item, now);
                      const statusColor = availability.isOpen === true
                        ? COLORS.TEXT_GREEN
                        : availability.isOpen === false
                          ? COLORS.LOGOUT_TEXT
                          : COLORS.TEXT_SECONDARY;
                      return <PlacesArroundCard
                        id={item.id}
                        title={item.title}
                        description={item.description}
                        rating={item.rating}
                        image={photoFor(item)}
                        fallbackImage={DetailBackground}
                        showFavorite={!item.googleMaps}
                        location={item.googleMaps ? `Google Maps · ${item.distance}` : item.aiSuggested ? `AI suggestion · ${item.distance}` : item.distance || item.location || selectedLocation || ''}
                        time={availability.label}
                        timeColor={statusColor}
                        category={item.category || 'Event'}
                        width={295}
                        onPress={() =>
                          navigation.navigate('RecommendationDetials', {
                            item: {
                              ...item,
                              image: photoFor(item),
                              imageUrl: photoFor(item),
                              location: item.location || selectedLocation || '',
                              address: item.address || item.location || selectedLocation || '',
                              openText: availability.label,
                              isOpen: availability.isOpen,
                              distance: item.distance,
                            },
                          })
                        }
                      />
                    }}
                  />
                </View>
                <View style={styles.recommendedSection}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionHeaderText} numberOfLines={2}>
                      Recommended For You
                    </Text>
                  </View>
                </View>
              </>
            )}
          </>
        }
      />
      <LocationModal
        visible={modals.location}
        onClose={closeModals}
        onNext={handleLocationNext}
      />

      <PreferenceModal
        visible={modals.preference}
        preferences={preferenceOptions}
        selectedPrefs={draftPreferences}
        togglePreference={togglePref}
        clearAll={() => setDraftPreferences([])}
        onClose={closeModals}
        onPrimary={handleApplyPreferences}
        onSecondary={closeModals}
        mode="forYou"
      />
    </View>
  );
};

export default ForYouContent;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.BACKGROUND,
  },

  feed: {
    flex: 1,
  },
  feedContent: {
    paddingBottom: 32,
  },
  loadMore: {
    alignSelf: 'center',
    marginVertical: 16,
  },

  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    marginHorizontal: 24,
    marginBottom: 22,
  },

  sectionHeaderText: {
    flex: 1,
    flexShrink: 1,
    fontSize: 18,
    color: COLORS.TEXT_PRIMARY,
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
  },

  headerAction: {
    flexShrink: 0,
    minHeight: 28,
    justifyContent: 'center',
  },

  seeAllText: {
    fontSize: FONT_SIZE.TEXT,
    color: COLORS.BUTTON_COLOR,
    fontFamily: FONT_FAMILY.InterTight_Medium,
  },


  recommendedSection: {
    marginTop: 30,
  },

  filterIcon: {
    width: 20,
    height: 20,
  },

  listContainer: {
    paddingHorizontal: 24,
    gap: 14,
  },
  search: {
    marginHorizontal: 24,
  },
  filterSection: {
    marginHorizontal: 24,
    marginTop: 10,
    marginBottom: 8,
  },
  filterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  filterTitle: {
    color: COLORS.TEXT_PRIMARY,
    fontSize: FONT_SIZE.TEXT,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },

  chip: {
    flexDirection: 'row',
    backgroundColor: COLORS.BUTTON_COLOR,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 32,
  },

  chipText: {
    color: COLORS.WHITE,
    fontSize: FONT_SIZE.CARD_TEXT,
    fontFamily: FONT_FAMILY.InterTight_Medium,
  },

  remove: {
    color: COLORS.WHITE,
    fontSize: FONT_SIZE.CARD_TEXT,
  },

  reset: {
    color: COLORS.CLEAR_ALL,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
  },
  loadingWrap: {
    paddingVertical: 24,
    paddingHorizontal: 24,
    gap: 18,
  },
  loadingStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    color: COLORS.TEXT_SECONDARY,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    fontSize: FONT_SIZE.TEXT,
  },
  errorWrap: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 12,
  },
  errorText: {
    color: COLORS.TEXT_SECONDARY,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    fontSize: FONT_SIZE.TEXT,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  errorReasonText: {
    color: COLORS.TEXT_SECONDARY,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    fontSize: FONT_SIZE.CARD_TEXT,
    textAlign: 'center',
    paddingHorizontal: 34,
  },
  retryBtn: {
    paddingHorizontal: 30,
    paddingVertical: 10,
    backgroundColor: COLORS.BUTTON_COLOR,
    borderRadius: 24,
  },
  retryText: {
    color: COLORS.WHITE,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
    fontSize: FONT_SIZE.TEXT,
  },
});
