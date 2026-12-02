import ActionTouchable from '../../components/common/ActionTouchable';
import { canAddTourLocation } from '../../utils/tourLocationValidation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';

import ForgeTopHeader from '../../components/common/ForgeTopHeader';
import LoadingCards from '../../components/common/LoadingCards';
import CustomSearchInput from '../../components/Home/CustomSearchInput';
import PlacesArroundCard from '../../components/Home/PlacesArroundCard';
import { COLORS } from '../../constants/colors';
import { FONT_FAMILY, FONT_SIZE } from '../../constants/fonts';
import { fetchPlacesForLocation, FirebasePlace } from '../../services/myTourService';
import { showInfo, showSuccess } from '../../components/common/AppToast';

type RouteParams = {
  routeId?: string;
  cityLabel?: string;
  fromScreen?: 'MyTour' | 'MyTourStart' | 'TourSuggestion';
  routeName?: string;
  tourName?: string;
  extraPlaceIds?: string[];
  existingPlaceIds?: string[];
  removedPlaceIds?: string[];
  tourId?: string;
  isEdited?: boolean;
};

const SINGLE_CARD_FEEDBACK_MS = 250;
const EMPTY_PLACE_IDS: string[] = [];

type LocationSelectionCardProps = {
  item: FirebasePlace;
  isAlreadyAdded: boolean;
  isPending: boolean;
  isAdding: boolean;
  isMultiSelect: boolean;
  interactionDisabled: boolean;
  onSelect: (item: FirebasePlace) => void | Promise<void>;
};

const LocationSelectionCard = React.memo(({
  item,
  isAlreadyAdded,
  isPending,
  isAdding,
  isMultiSelect,
  interactionDisabled,
  onSelect,
}: LocationSelectionCardProps) => {
  const [touchPending, setTouchPending] = useState(false);
  const selectedAtTouch = useRef(isPending);
  const didPress = useRef(false);
  const cancelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (cancelTimer.current) clearTimeout(cancelTimer.current);
  }, []);

  useEffect(() => {
    if (touchPending && (isPending !== selectedAtTouch.current || isAdding)) {
      setTouchPending(false);
    }
  }, [isAdding, isPending, touchPending]);

  const handlePressIn = () => {
    if (isAlreadyAdded || interactionDisabled) return;
    if (cancelTimer.current) clearTimeout(cancelTimer.current);
    selectedAtTouch.current = isPending;
    didPress.current = false;
    setTouchPending(true);
  };

  const handlePressOut = () => {
    if (didPress.current) return;
    // A scroll or cancelled touch must not leave the spinner on the card.
    cancelTimer.current = setTimeout(() => setTouchPending(false), 150);
  };

  const handlePress = () => {
    didPress.current = true;
    if (cancelTimer.current) clearTimeout(cancelTimer.current);
    if (interactionDisabled) {
      setTouchPending(false);
      return;
    }
    if (isAlreadyAdded) {
      showInfo('Location already added', `${item.name} is already in your tour.`);
      return;
    }
    return onSelect(item);
  };

  const showingSpinner = isAdding || touchPending;
  const showingBadge = isAlreadyAdded || isPending || showingSpinner;
  const badgeText = isAlreadyAdded
    ? 'Already added'
    : isAdding
      ? 'Adding...'
      : touchPending
        ? isMultiSelect ? (selectedAtTouch.current ? 'Removing...' : 'Selecting...') : 'Adding...'
        : 'Selected';

  return (
    <View style={[styles.selectableCard, showingBadge && styles.selectedCard]}>
      <PlacesArroundCard
        id={item.id}
        title={item.name}
        description={item.description || item.address || 'Location'}
        rating={String(item.rating || 0)}
        image={item.imageUrl || 'https://picsum.photos/200'}
        location={[item.city_name, item.country].filter(Boolean).join(', ')}
        category="Place"
        showPressLoader={false}
        showFavorite={false}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={handlePress}
      />
      {showingBadge ? (
        <View style={styles.selectedBadge} pointerEvents="none">
          {showingSpinner ? <ActivityIndicator color={COLORS.WHITE} size="small" /> : null}
          <Text style={styles.selectedBadgeText}>{badgeText}</Text>
        </View>
      ) : null}
    </View>
  );
});

const AddLocations = () => {
  const navigation = useNavigation<any>();
  const route = useRoute();
  const {
    routeId,
    cityLabel = '',
    fromScreen = 'MyTour',
    routeName,
    tourName,
    extraPlaceIds = EMPTY_PLACE_IDS,
    existingPlaceIds = EMPTY_PLACE_IDS,
    removedPlaceIds = EMPTY_PLACE_IDS,
    tourId,
  } = (route.params || {}) as RouteParams;

  const [searchText, setSearchText] = useState('');
  const [places, setPlaces] = useState<FirebasePlace[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingPlaceIds, setPendingPlaceIds] = useState<string[]>([]);
  const [submittingSelection, setSubmittingSelection] = useState(false);
  const [addingSinglePlaceId, setAddingSinglePlaceId] = useState<string | null>(null);
  const selectionSubmissionInFlight = useRef(false);
  const singleSelectionInFlight = useRef(false);
  const isMultiSelect = fromScreen === 'TourSuggestion';
  const existingPlaceIdSet = useMemo(
    () => new Set([...existingPlaceIds, ...extraPlaceIds]),
    [existingPlaceIds, extraPlaceIds]
  );
  const pendingPlaceIdSet = useMemo(
    () => new Set(pendingPlaceIds),
    [pendingPlaceIds]
  );
  const cardRenderState = useMemo(
    () => ({ pendingPlaceIds, submittingSelection, addingSinglePlaceId }),
    [pendingPlaceIds, submittingSelection, addingSinglePlaceId]
  );

  const togglePendingPlace = useCallback((placeId: string) => {
    if (selectionSubmissionInFlight.current) return;
    setPendingPlaceIds((current) =>
      current.includes(placeId)
        ? current.filter((id) => id !== placeId)
        : [...current, placeId]
    );
  }, []);

  const addSelectedLocations = async () => {
    if (pendingPlaceIds.length === 0 || selectionSubmissionInFlight.current) return;
    selectionSubmissionInFlight.current = true;
    setSubmittingSelection(true);
    let navigated = false;
    try {
      if (!(await canAddTourLocation())) return;

      navigation.navigate({
        name: 'TourSuggestion',
        params: {
          addedPlaceIds: [...pendingPlaceIds],
          timestamp: Date.now(),
        },
        merge: true,
        pop: true,
      });
      navigated = true;
    } finally {
      if (!navigated) {
        selectionSubmissionInFlight.current = false;
        setSubmittingSelection(false);
      }
    }
  };

  const addSingleLocation = useCallback(async (item: FirebasePlace) => {
    if (singleSelectionInFlight.current) return;
    singleSelectionInFlight.current = true;
    const startedAt = Date.now();
    setAddingSinglePlaceId(item.id);
    let navigated = false;
    try {
      if (!(await canAddTourLocation())) return;
      // Give React Native one visible frame for the in-card loader when the
      // connectivity check resolves before the next paint.
      const remainingFeedback = SINGLE_CARD_FEEDBACK_MS - (Date.now() - startedAt);
      if (remainingFeedback > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, remainingFeedback));
      }

      showSuccess('Location added', `${item.name} has been added to your tour.`);
      if (fromScreen === 'MyTourStart') {
        navigation.navigate({
          name: 'MyTourStart',
          params: {
            routeId,
            routeName,
            tourName,
            cityLabel,
            addedPlaceId: item.id,
            extraPlaceIds,
            removedPlaceIds,
            tourId,
            isEdited: true,
          },
          merge: true,
          pop: true,
        });
        navigated = true;
        return;
      }

      navigation.navigate({
        name: 'MyTour',
        params: {
          routeId,
          addedPlaceId: item.id,
          timestamp: Date.now(),
        },
        merge: true,
        pop: true,
      });
      navigated = true;
    } finally {
      if (!navigated) {
        singleSelectionInFlight.current = false;
        setAddingSinglePlaceId(null);
      }
    }
  }, [cityLabel, extraPlaceIds, fromScreen, navigation, removedPlaceIds, routeId, routeName, tourId, tourName]);

  const handleSelectPlace = useCallback((item: FirebasePlace) => {
    if (isMultiSelect) {
      togglePendingPlace(item.id);
      return;
    }
    return addSingleLocation(item);
  }, [addSingleLocation, isMultiSelect, togglePendingPlace]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    const timeout = setTimeout(async () => {
      try {
        if (!(await canAddTourLocation()) || cancelled) return;
        // Keep recommendations scoped to the selected tour city.
        const result = await fetchPlacesForLocation(cityLabel, searchText, { cityOnly: true });
        if (!cancelled) setPlaces(result);
      } catch {
        if (!cancelled) showInfo('Unable to load locations', 'Please check your internet connection and try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [cityLabel, searchText]);

  const title = useMemo(() => {
    if (!cityLabel) {
      return 'Recommendations';
    }

    return `Recommendations in ${cityLabel}`;
  }, [cityLabel]);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.keyboardAvoidingView}
      >
        <View style={styles.content}>
          <ForgeTopHeader title="Add Locations" />
          <View style={styles.searchSection}>
            <CustomSearchInput
              value={searchText}
              onChangeText={(text: string) => setSearchText(text)}
              onClear={() => setSearchText('')}
            />

            {cityLabel ? (
              <View style={styles.pill}>
                <Text style={styles.pillText}>{cityLabel}</Text>
              </View>
            ) : null}

            <Text style={styles.title}>{title}</Text>
            {isMultiSelect ? (
              <Text style={styles.selectionHint}>
                Select as many locations as you want, then add them together.
              </Text>
            ) : null}
          </View>

          {isMultiSelect ? (
            <View style={styles.selectionSummary}>
              <Text style={styles.selectionCount}>
                {pendingPlaceIds.length} selected
              </Text>
            </View>
          ) : null}

          {loading ? (
            <View style={styles.loaderWrap}>
              <LoadingCards count={3} />
            </View>
          ) : (
            <FlatList
              data={places}
              extraData={cardRenderState}
              keyExtractor={(item) => item.id}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[
                styles.listContainer,
                isMultiSelect && styles.multiSelectListContainer,
              ]}
              style={styles.list}
              renderItem={({ item }) => {
                const isAlreadyAdded = existingPlaceIdSet.has(item.id);
                const isPending = pendingPlaceIdSet.has(item.id);
                const isAdding = addingSinglePlaceId === item.id || (submittingSelection && isPending);

                return (
                  <LocationSelectionCard
                    item={item}
                    isAlreadyAdded={isAlreadyAdded}
                    isPending={isPending}
                    isAdding={isAdding}
                    isMultiSelect={isMultiSelect}
                    interactionDisabled={submittingSelection || Boolean(addingSinglePlaceId)}
                    onSelect={handleSelectPlace}
                  />
                );
              }}
              ListEmptyComponent={
                <View style={styles.emptyState}>
                  <Text style={styles.emptyText}>No places found for this search.</Text>
                </View>
              }
            />
          )}

          {isMultiSelect ? (
            <View style={styles.selectionFooter}>
              <ActionTouchable
                activeOpacity={0.85}
                disabled={pendingPlaceIds.length === 0 || submittingSelection}
                onPress={addSelectedLocations}
                showLoader={false}
                style={[
                  styles.addSelectedButton,
                  pendingPlaceIds.length === 0 && styles.addSelectedButtonDisabled,
                ]}
              >
                {submittingSelection ? <ActivityIndicator color={COLORS.WHITE} size="small" /> : null}
                <Text style={styles.addSelectedButtonText}>
                  {pendingPlaceIds.length === 1
                    ? 'Add 1 Location'
                    : `Add ${pendingPlaceIds.length} Locations`}
                </Text>
              </ActionTouchable>
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

export default AddLocations;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.SCREENS_BG,
  },
  keyboardAvoidingView: {
    flex: 1,
  },
  content: {
    flex: 1,
    marginTop: 24,
    marginHorizontal: 24,
  },
  searchSection: {
    marginTop: 10,
  },
  list: {
    flex: 1,
  },
  filterIcon: {
    width: 20,
    height: 20,
  },
  filterBtn: {
    height: 40,
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.BUTTON_COLOR,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    marginBottom: 10,
  },
  pillText: {
    color: COLORS.WHITE,
    fontSize: FONT_SIZE.CARD_TEXT,
    fontFamily: FONT_FAMILY.InterTight_Medium,
  },
  title: {
    fontSize: FONT_SIZE.LARGE_TEXT,
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
  },
  selectionHint: {
    color: COLORS.TEXT_SECONDARY,
    fontSize: FONT_SIZE.CARD_TEXT,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    marginTop: 4,
  },
  listContainer: {
    paddingTop: 16,
    paddingBottom: 10,
    gap: 14,
  },
  multiSelectListContainer: {
    // Reserve the fixed action footer plus the Android gesture area so the
    // final recommendation can scroll fully above the Add button.
    paddingBottom: 72,
  },
  selectableCard: {
    borderWidth: 1.5,
    borderColor: 'transparent',
    borderRadius: 14,
  },
  selectedCard: {
    borderColor: COLORS.BUTTON_COLOR,
  },
  selectedBadge: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: COLORS.BUTTON_COLOR,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
  },
  selectedBadgeText: {
    color: COLORS.WHITE,
    fontSize: FONT_SIZE.PILL_TEXT,
    fontFamily: FONT_FAMILY.InterTight_Medium,
  },
  selectionFooter: {
    backgroundColor: COLORS.SCREENS_BG,
    paddingTop: 8,
    paddingBottom: 12,
  },
  selectionSummary: {
    alignSelf: 'flex-end',
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 16,
    backgroundColor: '#E7F2FC',
  },
  selectionCount: {
    color: COLORS.TEXT_SECONDARY,
    fontSize: FONT_SIZE.PILL_TEXT,
    fontFamily: FONT_FAMILY.InterTight_Medium,
  },
  addSelectedButton: {
    alignItems: 'center',
    backgroundColor: COLORS.BUTTON_COLOR,
    borderRadius: 12,
    flexDirection: 'row',
    gap: 8,
    height: 48,
    justifyContent: 'center',
  },
  addSelectedButtonDisabled: {
    backgroundColor: COLORS.BUTTON_DISABLED,
  },
  addSelectedButtonText: {
    color: COLORS.WHITE,
    fontSize: FONT_SIZE.TEXT,
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
  },
  loaderWrap: {
    flex: 1,
    paddingTop: 16,
  },
  emptyState: {
    paddingTop: 40,
    alignItems: 'center',
  },
  emptyText: {
    color: COLORS.TEXT_SECONDARY,
    fontSize: FONT_SIZE.TEXT,
    fontFamily: FONT_FAMILY.InterTight_Regular,
  },
});
