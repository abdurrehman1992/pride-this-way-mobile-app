import { recordInboxNotification } from '../../services/notificationInbox';
import ActionTouchable from "../../components/common/ActionTouchable";
import React, { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import {
  Animated,
  AppState,
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  useWindowDimensions,
  ImageBackground,
  Platform,
  InteractionManager,
} from 'react-native';
import { CustomAlert } from '../../utils/CustomAlert';
import Mapbox, {
  type CircleLayerStyle,
  type LineLayerStyle,
  type SymbolLayerStyle,
} from '@rnmapbox/maps';
import Geolocation from '@react-native-community/geolocation';
import Config from 'react-native-config';
import axios from 'axios';
import Svg, { Path } from 'react-native-svg';
import type { FeatureCollection, LineString, Point } from 'geojson';
import {
  useRoute,
  useNavigation,
  useFocusEffect,
  useIsFocused,
  usePreventRemove,
} from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFavorites } from '../../context/FavoritesContext';
import { showError, showSuccess, showInfo } from '../../components/common/AppToast';
import {
  StarIcon,
  LocationIcon,
  HeartIcon,
  TimeIcon,
  ForkIcon,
  DeleteWhiteIcon,
  RedHeartIcon,
  BlueMapIcon,
  GrayMapIcon,
  WhiteHeart,
  WhiteFork,
} from '../../constants/icons';
import { isPodcastEvent } from '../../utils/eventHelpers';
import { COLORS } from '../../constants/colors';
import { FONT_FAMILY, FONT_SIZE } from '../../constants/fonts';
import ScanVerifyModal from '../../components/modals/ScanVerifyModal';
import TopHeader from '../../components/Home/TopHeader';
import EventDetailModal from '../../components/modals/EventDetailModal';
import {
  addUserVisitPoints,
  deleteUserTour,
  fetchEventsByIds,
  fetchPlacesByIds,
  fetchRouteDetails,
  fetchRoutesByIds,
  FirebaseEvent,
  FirebasePlace,
  FirebaseRoute,
  RecommendedRoute,
  SavedTour,
  fetchUserTourById,
  recordTourFavoritedPlace,
  saveUserTour,
  sortPlacesByIdOrder,
  removeTourPlaceFromUserAndRecord,
} from '../../services/myTourService';
import {
  distanceMetersBetween,
  buildLiveRoadGeometry,
  projectPointOnPolyline,
  splitPolylineAt,
  snapLocationToRoad,
  updateVisitBoundary,
  VISIT_RADIUS_METERS,
  type Coord,
} from '../../utils/routeProgress';
import {
  bearingAlongPolyline,
  bearingBetween,
  smoothHeading,
  trackOffRouteEvidence,
  isCrossingRoad,
  getNavigationCameraPadding,
} from '../../utils/navigationHeading';
import { checkInternetConnection, useInternetConnectivity } from '../../utils/networkStatus';
import { requestLocationPermission } from '../../utils/location';
import { waitForVerificationLocation } from '../../utils/verificationLocation';
import {
  getNativeTourLocationSamples,
  getNativeTourLocationStatus,
  checkTourNotificationProximity,
  clearTourNotificationDestination,
  setTourNotificationDestination,
  showDestinationReadyNotification,
  showMissedStopNotification,
  startNativeTourLocation,
  stopNativeTourLocation,
  subscribeToNativeTourLocation,
} from '../../utils/nativeTourLocation';
import {
  onTourScreenUnmounted,
  startTourTracking,
  stopTourTracking,
} from '../../services/tourTrackingService';
import { showLocationRequiredAlert } from '../../utils/locationRequiredAlert';
import { showInternetRequiredAlert } from '../../utils/internetRequiredAlert';
import { finishDrawerTourPause } from '../../utils/drawerTourPause';
import { verifyPlaceImageMatch } from '../../services/aiService';
import { initializeMapbox } from '../../services/mapboxConfig';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '../../Redux/store';
import { setUserPoints } from '../../Redux/slices/authSlice';
import NextStopBanner from '../../components/MyTourStart/NextStopBanner';
import NavigationSummaryCard from '../../components/MyTourStart/NavigationSummaryCard';
import RecenterButton from '../../components/MyTourStart/RecenterButton';
import UserHeadingMarker from '../../components/MyTourStart/UserHeadingMarker';
import { subscribeToDeviceHeading } from '../../utils/deviceHeading';

type TourStop = {
  id: string;
  title: string;
  coordinate: [number, number];
  place?: FirebasePlace;
  event?: FirebaseEvent;
  kind?: 'place' | 'event';
  eventStatus?: 'active' | 'expired' | 'completed';
  sortTime?: number;
};

type DirectionsResponse = {
  code?: string;
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: {
      coordinates?: [number, number][];
    };
  }>;
};

type RouteLegMetric = {
  distanceMeters: number;
  durationSeconds: number;
};

type RoadRoute = RouteLegMetric & {
  coordinates: Coord[];
  accessSegments: Coord[][];
};

type RouteSegmentResult = {
  road: Coord[];
  air: Coord[];
  accessSegments: Coord[][];
  metric: RouteLegMetric;
};

const routeLineLayerStyle: LineLayerStyle = {
  lineColor: '#2563EB',
  lineWidth: 4,
  lineOpacity: 0.95,
  lineCap: 'round',
  lineJoin: 'round',
};

const pendingRouteLineLayerStyle: LineLayerStyle = {
  ...routeLineLayerStyle,
  lineWidth: 2,
  lineGapWidth: 4,
};

const activeRouteOutlineStyle: LineLayerStyle = {
  ...pendingRouteLineLayerStyle,
  lineWidth: 3,
  lineGapWidth: 5,
  lineOpacity: 1,
};

const laterRouteOutlineStyle: LineLayerStyle = {
  ...pendingRouteLineLayerStyle,
  lineOpacity: 0.35,
};

const completedRouteCasingStyle: LineLayerStyle = {
  ...routeLineLayerStyle,
  lineColor: '#173A9E',
  lineWidth: 11,
  lineOpacity: 1,
};

const completedRouteFillStyle: LineLayerStyle = {
  ...routeLineLayerStyle,
  lineWidth: 8,
  lineOpacity: 1,
};

const approximateRouteLineLayerStyle: LineLayerStyle = {
  ...routeLineLayerStyle,
  lineColor: '#94A3B8',
  lineDasharray: [1.4, 1.6],
};

const laterApproximateRouteStyle: LineLayerStyle = {
  ...approximateRouteLineLayerStyle,
  lineOpacity: 0.35,
};

const accessConnectorDotLayerStyle: CircleLayerStyle = {
  circleColor: '#8B96A3',
  circleRadius: 3.25,
  circleOpacity: 0.95,
  circleStrokeColor: '#FFFFFF',
  circleStrokeWidth: 0.5,
};

const travelledOffRoadDotLayerStyle: CircleLayerStyle = {
  ...accessConnectorDotLayerStyle,
  circleRadius: 3.5,
};

const NEAREST_STOP_TOLERANCE_METERS = 1;


const distanceLabelStyle: SymbolLayerStyle = {
  textField: ['get', 'label'],
  textSize: 11,
  textColor: '#FFFFFF',
  textHaloColor: COLORS.BUTTON_COLOR,
  textHaloWidth: 2.5,
  textAnchor: 'center',
  textFont: ['DIN Pro Medium', 'Arial Unicode MS Regular'],
  textAllowOverlap: true,
  textIgnorePlacement: true,
};

// Stop name labels rendered as native Mapbox SymbolLayer (always visible at any zoom)
const stopNameLabelStyle: SymbolLayerStyle = {
  textField: ['get', 'name'],
  textSize: 12,
  textColor: '#FFFFFF',
  textHaloColor: COLORS.BUTTON_COLOR,
  textHaloWidth: 2.5,
  textAnchor: 'top',
  textOffset: [0, 1.0],
  textFont: ['DIN Pro Medium', 'Arial Unicode MS Regular'],
  textAllowOverlap: false,
  textMaxWidth: 10,
};

const visitedStopNameLabelStyle: SymbolLayerStyle = {
  ...stopNameLabelStyle,
  textHaloColor: '#9AA3AF',
};

// Keep the visit radius in one place so it can be tuned later.
const VISIT_DISTANCE_THRESHOLD_METERS = VISIT_RADIUS_METERS;
// The visual progress is updated locally for every GPS fix. A network
// reroute is only needed when the user has genuinely left the current road
// geometry; using the reported accuracy avoids reroute storms from noisy GPS.
const MIN_OFF_ROUTE_REROUTE_DISTANCE_METERS = 15;
const OFF_ROUTE_REROUTE_CONFIRMATION_COUNT = 2;
const BACKTRACK_REROUTE_DISTANCE_METERS = 25;
const WRONG_DIRECTION_REROUTE_DEGREES = 110;
const MIN_PERSISTED_TRAVELLED_METERS = 3;
const INTRACITY_ROUTE_DISTANCE_METERS = 50_000;
const LIVE_ROUTE_REOPTIMIZE_DISTANCE_METERS = 35;
const LIVE_ROUTE_REOPTIMIZE_MIN_INTERVAL_MS = 8_000;
// A brief reachability failure is common while a device changes between cell
// towers/Wi-Fi. Do not interrupt navigation for that transient state.
const OFFLINE_TOUR_ALERT_DELAY_MS = 8_000;
const STATIONARY_GPS_SPEED_METERS_PER_SECOND = 0.8;
const MAX_STATIONARY_GPS_JUMP_METERS = 28;

// Route data arrives asynchronously from Directions and, while a request is
// being replaced, an individual leg can briefly be absent. Keep every map
// render path defensive: an incomplete leg should mean "draw nothing yet",
// never a React render crash.
const isRenderableRouteSegment = (segment: unknown): segment is Coord[] =>
  Array.isArray(segment) &&
  segment.length >= 2 &&
  segment.every(
    (coordinate) =>
      Array.isArray(coordinate) &&
      coordinate.length >= 2 &&
      Number.isFinite(coordinate[0]) &&
      Number.isFinite(coordinate[1])
  );
const polylineDistanceMeters = (coordinates: Coord[]): number =>
  coordinates.slice(1).reduce(
    (sum, coordinate, index) =>
      sum + distanceMetersBetween(coordinates[index], coordinate),
    0,
  );
const ACCESS_DOT_SPACING_METERS = 3.5;
const makeAccessConnectorDots = (segments: Coord[][]): FeatureCollection<Point> => ({
  type: 'FeatureCollection',
  features: segments
    .filter(isRenderableRouteSegment)
    .flatMap((segment) => {
      const from = segment[0];
      const to = segment[segment.length - 1];
      const distance = distanceMetersBetween(from, to);
      const dotCount = Math.min(300, Math.max(2, Math.ceil(distance / ACCESS_DOT_SPACING_METERS)));
      return Array.from({ length: dotCount }, (_, index) => {
        const ratio = (index + 1) / (dotCount + 1);
        return {
          type: 'Feature' as const,
          properties: {},
          geometry: {
            type: 'Point' as const,
            coordinates: [
              from[0] + ratio * (to[0] - from[0]),
              from[1] + ratio * (to[1] - from[1]),
            ],
          },
        };
      });
    }),
});
const LIVE_ROUTE_REFRESH_MIN_INTERVAL_MS = 2_500;
const TOUR_OPEN_TIMEOUT_MS = 12_000;
const withTourOpenTimeout = <T,>(operation: Promise<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Tour took too long to open. Check your connection and try again.'));
    }, TOUR_OPEN_TIMEOUT_MS);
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
const ROUTE_RETRY_DELAY_MS = 1_500;
const MAX_AUTOMATIC_ROUTE_RETRIES = 1;
const isMissingTourDocumentError = (error: unknown): boolean => {
  const code = String((error as { code?: unknown })?.code || '');
  const message = error instanceof Error ? error.message : String(error || '');
  return code.includes('not-found') || message.includes('No document to update');
};
const MAX_ACCEPTED_GPS_ACCURACY_METERS = 100;
// A stop is complete only when both the visual proof and the live GPS check pass.
const ALLOW_ANY_IMAGE_FOR_TESTING = false;
const NAVIGATION_CAMERA_PITCH = 42;
const NAVIGATION_FOLLOW_ZOOM = 17.2;
const NAVIGATION_SUMMARY_HEIGHT = 176;
// Keep the user pin visually smooth without changing the raw GPS position
// used by navigation, route progress, or visit verification.
const USER_MARKER_SMOOTHING_FACTOR = 0.16;
const USER_MARKER_SMOOTHING_INTERVAL_MS = 100;
const NAVIGATION_BANNER_SAFE_HEIGHT = 108;
const NAVIGATION_ACCESS_CONNECTOR_MIN_METERS = 8;
const DETAIL_CARD_WIDTH = 260;
const DETAIL_CARD_HEIGHT = 255;
const MAX_INITIAL_FIX_AGE_MS = 15_000;
const VERIFICATION_GATE_FIX_MAX_AGE_MS = 60_000;
const VERIFICATION_MAP_FIX_MAX_AGE_MS = 60_000;

const headingDifferenceDegrees = (from: number, to: number) =>
  Math.abs(((to - from + 540) % 360) - 180);

const takePolylinePrefix = (coordinates: Coord[], maxDistanceMeters: number) => {
  if (coordinates.length < 2) return coordinates;
  const prefix: Coord[] = [coordinates[0]];
  let distance = 0;
  for (let index = 1; index < coordinates.length; index += 1) {
    const previous = coordinates[index - 1];
    const current = coordinates[index];
    distance += distanceMetersBetween(previous, current);
    prefix.push(current);
    if (distance >= maxDistanceMeters) break;
  }
  return prefix;
};

const isFreshGpsPosition = (position: any) => {
  const timestamp = Number(position?.timestamp);
  return !Number.isFinite(timestamp) || timestamp <= 0 || Date.now() - timestamp <= MAX_INITIAL_FIX_AGE_MS;
};

const getCurrentPositionAsync = async (timeout = 5000, maxAccuracyMeters?: number) =>
  new Promise<[number, number]>((resolve, reject) => {
    Geolocation.getCurrentPosition(
      (pos) => {
        if (!isFreshGpsPosition(pos)) {
          reject(new Error('Stale GPS position'));
          return;
        }
        if (maxAccuracyMeters !== undefined &&
          (!Number.isFinite(pos.coords.accuracy) || pos.coords.accuracy <= 0 ||
            pos.coords.accuracy > maxAccuracyMeters || !Number.isFinite(pos.timestamp) ||
            pos.timestamp <= 0 || pos.timestamp > Date.now() + 5_000)) {
          reject(new Error('GPS position is not accurate enough for verification'));
          return;
        }
        resolve([pos.coords.longitude, pos.coords.latitude]);
      },
      reject,
      { enableHighAccuracy: true, timeout, maximumAge: 0 }
    );
  });

type VerificationFailure = { verified: false; reason: string; retryable?: boolean };

const isVerifiedVisit = (progress?: { verifiedByGemini?: boolean; verifiedByLocation?: boolean }) =>
  progress?.verifiedByGemini === true || progress?.verifiedByLocation === true;

const getVerificationFailureMessage = (
  placeName: string,
  imageMatched: boolean,
  locationMatched: boolean,
  hasGpsFix: boolean,
): string => {
  if (!hasGpsFix) {
    return `We could not confirm your current location. Turn on precise location, move near ${placeName}, and take a clear photo of the place.`;
  }
  if (!imageMatched && !locationMatched) {
    return `Please be physically near ${placeName} and take a clear photo that shows its entrance, signboard, or another identifiable feature.`;
  }
  if (!imageMatched) {
    return `You are near ${placeName}, but the photo does not clearly match it. Take another clear photo of the actual place—avoid map screenshots, generic roads, or unrelated images.`;
  }
  return `Your photo matches ${placeName}, but you need to be physically near the location to confirm this stop.`;
};

const startOfCalendarDay = (date: Date) => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
};

const endOfCalendarDay = (date: Date) => {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
};

const isSameCalendarDay = (a: Date, b: Date) =>
  startOfCalendarDay(a).getTime() === startOfCalendarDay(b).getTime();

/** True when the event occurs on the given calendar day (supports multi-day events). */
const isEventScheduledOnDay = (event: FirebaseEvent, day: Date): boolean => {
  if (!event.startDate) {
    return false;
  }

  const dayStart = startOfCalendarDay(day);
  const dayEnd = endOfCalendarDay(day);
  const eventStart = startOfCalendarDay(new Date(event.startDate));
  const eventEnd = event.endDate
    ? endOfCalendarDay(new Date(event.endDate))
    : endOfCalendarDay(new Date(event.startDate));

  return eventStart <= dayEnd && eventEnd >= dayStart;
};

const isEventInPast = (event: FirebaseEvent, today: Date): boolean => {
  if (event.endDate) {
    return endOfCalendarDay(new Date(event.endDate)) < startOfCalendarDay(today);
  }
  if (event.startDate) {
    return endOfCalendarDay(new Date(event.startDate)) < startOfCalendarDay(today);
  }
  return false;
};

const parseEventSortTime = (event: FirebaseEvent): number => {
  if (!event.startDate) {
    return Number.MAX_SAFE_INTEGER;
  }
  const dateTime = `${event.startDate}T${event.startTime || '00:00'}`;
  const parsed = new Date(dateTime).getTime();
  return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
};

const getEventEndDateTime = (event: FirebaseEvent): Date | null => {
  if (event.endDate) {
    const parsed = new Date(`${event.endDate}T${event.endTime || '23:59'}`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (event.startDate && event.startTime) {
    const start = new Date(`${event.startDate}T${event.startTime}`);
    if (!Number.isNaN(start.getTime())) {
      const end = new Date(start);
      end.setHours(end.getHours() + 2);
      return end;
    }
  }
  if (event.startDate) {
    return endOfCalendarDay(new Date(event.startDate));
  }
  return null;
};

const isEventTimeExpired = (event: FirebaseEvent, now = new Date()): boolean => {
  if (!isEventScheduledOnDay(event, now)) {
    return false;
  }
  const end = getEventEndDateTime(event);
  return Boolean(end && now > end);
};

const eventToTourStop = (
  event: FirebaseEvent,
  status: 'active' | 'expired' | 'completed'
): TourStop => ({
  id: event.id,
  title: event.title,
  coordinate: [
    Number(event.coordinates?.longitude || 0),
    Number(event.coordinates?.latitude || 0),
  ] as [number, number],
  event,
  kind: 'event',
  eventStatus: status,
  sortTime: parseEventSortTime(event),
});

const orderStopsByNearest = (
  stops: TourStop[],
  startCoordinate: [number, number] | null
) => {
  if (stops.length <= 1) {
    return stops;
  }

  const remaining = [...stops];
  const ordered: TourStop[] = [];
  let cursor = startCoordinate || remaining[0].coordinate;

  while (remaining.length > 0) {
    let nearestIndex = 0;
    let nearestDistance = distanceMetersBetween(cursor, remaining[0].coordinate);

    for (let index = 1; index < remaining.length; index += 1) {
      const candidateDistance = distanceMetersBetween(cursor, remaining[index].coordinate);
      if (candidateDistance < nearestDistance) {
        nearestDistance = candidateDistance;
        nearestIndex = index;
      }
    }

    const [nextStop] = remaining.splice(nearestIndex, 1);
    ordered.push(nextStop);
    cursor = nextStop.coordinate;
  }

  return ordered;
};

const EVENT_MARKER_COLOR = '#E76B18';

const EventMarkerIcon = ({ event }: { event: FirebaseEvent }) => (
  <Svg width={23} height={23} viewBox="0 0 24 24">
    <Path
      d={isPodcastEvent(event)
        ? 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0 M12 18v4 M8 22h8'
        : 'M4 5h16v15H4z M8 3v4 M16 3v4 M4 9h16 M8 13h2 M14 13h2 M8 16h2'}
      fill="none"
      stroke="#FFFFFF"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const MarkerPulse = ({ color, centered = false }: { color: string; centered?: boolean }) => {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 1400,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [progress]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        pulseStyles.halo,
        centered ? pulseStyles.centeredHalo : pulseStyles.pinHalo,
        {
          backgroundColor: color,
          opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }),
          transform: [{
            scale: progress.interpolate({
              inputRange: [0, 1],
              outputRange: centered ? [1.35, 2.45] : [0.6, 2.2],
            }),
          }],
        },
      ]}
    />
  );
};

const PulsingPin = () => (
  <View style={pulseStyles.wrapper} pointerEvents="none">
    <MarkerPulse color="#E11D48" />
    <View style={pulseStyles.iconLayer}>
      <BlueMapIcon width={35} height={46} />
    </View>
  </View>
);

const pulseStyles = StyleSheet.create({
  wrapper: {
    width: 46,
    height: 56,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  halo: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  centeredHalo: {
    top: '50%',
    marginTop: -14,
  },
  pinHalo: {
    bottom: 0,
  },
  iconLayer: {
    width: 35,
    height: 46,
  },
});

const tourStartMarkerStyles = StyleSheet.create({
  outer: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    borderWidth: 3,
    borderColor: '#6B7280',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 3,
  },
  inner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#6B7280',
  },
});

const MyTourStart = () => {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const safeAreaInsets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const window = useWindowDimensions();
  const [mapSize, setMapSize] = useState({ width: 0, height: 0 });
  const [bannerBottom, setBannerBottom] = useState(0);
  const [summaryHeight, setSummaryHeight] = useState(0);
  const compactNavigation = (mapSize.height || window.height) < 430;
  const { addToFavorites, removeFromFavorites, isFavorite } = useFavorites();
  const cameraRef = useRef<Mapbox.Camera>(null);
  const mapRef = useRef<Mapbox.MapView>(null);
  const user = useSelector((state: RootState) => state.auth.user);
  const dispatch = useDispatch();
  const [expanded, setExpanded] = useState(false);

  const [scanVisible, setScanVisible] = useState(false);
  const [verificationLocationPending, setVerificationLocationPending] = useState(false);
  const verificationLocationPendingRef = useRef(false);
  const [scanTargetEvent, setScanTargetEvent] = useState<FirebaseEvent | null>(null);
  // iOS cannot present a new modal while another is still animating out, so we
  // hide the event modal first and open the scan modal after a short delay.
  const [eventDetailDismissing, setEventDetailDismissing] = useState(false);
  const pendingEventScanRef = useRef(false);
  const eventScanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (eventScanTimerRef.current) {
      clearTimeout(eventScanTimerRef.current);
      eventScanTimerRef.current = null;
    }
  }, []);

  const [tourStarted, setTourStarted] = useState(Boolean(route.params?.autoStart));
  const tourStartedRef = useRef(Boolean(route.params?.autoStart));
  useEffect(() => {
    tourStartedRef.current = tourStarted;
  }, [tourStarted]);
  // MAPBOX_TOKEN is loaded synchronously from react-native-config. Mount the
  // native MapView immediately on first launch; waiting for the native token
  // promise here can leave a brand-new install stuck on the blue fallback.
  // Do not mount the native MapView until setAccessToken has completed. On a
  // fresh Android install mounting it during token initialization can leave
  // the surface stuck on the blue background until the screen is restarted.
  const [mapReady, setMapReady] = useState(false);
  const [nativeMapReady, setNativeMapReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [roadSegments, setRoadSegments] = useState<[number, number][][]>([]);
  const [airSegments, setAirSegments] = useState<[number, number][][]>([]);
  const [accessSegmentsByLeg, setAccessSegmentsByLeg] = useState<Coord[][][]>([]);
  const [routeLegMetrics, setRouteLegMetrics] = useState<RouteLegMetric[]>([]);
  const [renderedRouteStopsKey, setRenderedRouteStopsKey] = useState('');
  const [routeGeometryVersion, setRouteGeometryVersion] = useState(0);
  const [routeRetryNonce, setRouteRetryNonce] = useState(0);
  const [routeCalculationError, setRouteCalculationError] = useState<{
    stopsKey: string;
    message: string;
  } | null>(null);
  const [gpsFixWaitExpired, setGpsFixWaitExpired] = useState(false);
  const [completedRoadSegments, setCompletedRoadSegments] = useState<[number, number][][]>([]);
  const [completedAirSegments, setCompletedAirSegments] = useState<[number, number][][]>([]);
  const [completedAccessSegments, setCompletedAccessSegments] = useState<Coord[][]>([]);
  const [completedViewOrigin, setCompletedViewOrigin] = useState<Coord | null | undefined>();
  const [completedRouteStatus, setCompletedRouteStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [completedRouteRetry, setCompletedRouteRetry] = useState(0);
  // Live-leg progress is separate from completed-stop history. Changing the
  // next stop must never erase road already travelled in this active tour.
  const [travelledRoadSegments, setTravelledRoadSegments] = useState<[number, number][][]>([]);
  const [activeTravelledRoadSegment, setActiveTravelledRoadSegment] = useState<Coord[]>([]);
  const activeTravelledRoadSegmentRef = useRef<Coord[]>([]);
  const activeTravelledRouteKeyRef = useRef('');
  // One uninterrupted breadcrumb of accepted GPS fixes. This records the
  // road the user really took, including wrong turns and streets that were
  // never part of the suggested route.
  const [actualTravelledCoordinates, setActualTravelledCoordinates] = useState<Coord[]>([]);
  // Captured once from the tour's original location. It must not chase the
  // live marker as the user moves or when the route is recalculated.
  const [tourOriginAccessSegment, setTourOriginAccessSegment] = useState<Coord[] | null>(null);
  const [tourStartRoadSegment, setTourStartRoadSegment] = useState<Coord[]>([]);
  const [tourStops, setTourStops] = useState<TourStop[]>([]);
  const [tourId, setTourId] = useState<string | null>(route.params?.tourId || null);
  const tourIdRef = useRef<string | null>(route.params?.tourId || null);
  useEffect(() => {
    tourIdRef.current = tourId;
  }, [tourId]);
  const [isEdited, setIsEdited] = useState(Boolean(route.params?.isEdited));
  const [extraPlaceIds, setExtraPlaceIds] = useState<string[]>(
    route.params?.extraPlaceIds || []
  );
  const [removedPlaceIds, setRemovedPlaceIds] = useState<string[]>(
    route.params?.removedPlaceIds || []
  );
  const initialExtraPlaceIdsRef = useRef(extraPlaceIds);
  const initialRemovedPlaceIdsRef = useRef(removedPlaceIds);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const initialGpsFix = useMemo(() => {
    const fix = route.params?.initialLocation;
    const latitude = Number(fix?.latitude);
    const longitude = Number(fix?.longitude);
    const accuracy = Number(fix?.accuracy);
    const timestamp = Number(fix?.timestamp);
    const age = Date.now() - timestamp;
    if (
      !fix || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !Number.isFinite(accuracy) || accuracy <= 0 ||
      accuracy > MAX_ACCEPTED_GPS_ACCURACY_METERS ||
      !Number.isFinite(timestamp) || age < -5_000 ||
      age > MAX_INITIAL_FIX_AGE_MS
    ) return null;
    return {
      coordinate: [longitude, latitude] as [number, number],
      accuracy,
      timestamp,
    };
  }, [route.params?.initialLocation]);
  const [currentLocation, setCurrentLocation] = useState<[number, number] | null>(
    initialGpsFix?.coordinate ?? null
  );
  const initialLocationUnavailable =
    route.params?.initialLocationUnavailable === true;
  const [locationUnavailable, setLocationUnavailable] = useState(
    initialLocationUnavailable
  );
  const [locationStatusChecked, setLocationStatusChecked] = useState(
    !tourStarted ||
      Boolean(initialGpsFix) ||
      route.params?.initialLocationStatusChecked === true ||
      initialLocationUnavailable
  );
  const currentLocationRef = useRef<[number, number] | null>(initialGpsFix?.coordinate ?? null);
  const currentLocationAccuracyRef = useRef<number>(
    initialGpsFix?.accuracy ?? MAX_ACCEPTED_GPS_ACCURACY_METERS
  );
  const [displayedUserLocation, setDisplayedUserLocation] = useState<[number, number] | null>(null);
  const displayedUserLocationRef = useRef<[number, number] | null>(null);
  const lastAcceptedLocationFixRef = useRef<{
    coordinate: [number, number];
    timestamp: number;
    accuracy: number;
    speed: number | null;
  } | null>(initialGpsFix ? { ...initialGpsFix, speed: null } : null);
  const lastMapLocationFixRef = useRef<{
    coordinate: [number, number];
    timestamp: number;
    accuracy: number;
  } | null>(null);
  const verificationGateFixRef = useRef<{
    coordinate: [number, number];
    destinationCoordinate: [number, number];
    checkedAt: number;
  } | null>(null);
  const pendingLocationJumpRef = useRef<{
    coordinate: [number, number];
    timestamp: number;
  } | null>(null);
  const nativeLocationDisabledRef = useRef(initialLocationUnavailable);
  // If an already-active tour is restored after the process was closed with
  // GPS off, keep it suspended on this screen (rather than converting it to a
  // manually paused tour). Turning GPS back on can then continue it in place.
  const locationBlockedOnEntryRef = useRef(initialLocationUnavailable);
  useEffect(() => {
    currentLocationRef.current = currentLocation;
  }, [currentLocation]);

  useEffect(() => {
    if (!tourStarted || currentLocation) {
      setGpsFixWaitExpired(false);
      return;
    }
    const timer = setTimeout(() => setGpsFixWaitExpired(true), 12_000);
    return () => clearTimeout(timer);
  }, [currentLocation, tourStarted]);

  useEffect(() => {
    if (!currentLocation || displayedUserLocationRef.current) return;
    displayedUserLocationRef.current = currentLocation;
    setDisplayedUserLocation(currentLocation);
  }, [currentLocation]);

  // Move only the visible marker gradually toward the latest GPS fix. The
  // actual currentLocation remains immediate for all navigation calculations.
  useEffect(() => {
    const smoothingTimer = setInterval(() => {
      const target = currentLocationRef.current;
      const displayed = displayedUserLocationRef.current;
      if (!target || !displayed) return;
      if (displayed === target) return;

      const next: [number, number] = [
        displayed[0] + (target[0] - displayed[0]) * USER_MARKER_SMOOTHING_FACTOR,
        displayed[1] + (target[1] - displayed[1]) * USER_MARKER_SMOOTHING_FACTOR,
      ];
      const closeEnough = distanceMetersBetween(next, target) < 0.5;
      const nextLocation = closeEnough ? target : next;
      displayedUserLocationRef.current = nextLocation;
      setDisplayedUserLocation(nextLocation);
    }, USER_MARKER_SMOOTHING_INTERVAL_MS);

    return () => clearInterval(smoothingTimer);
  }, []);

  const movementCourseOriginRef = useRef<[number, number] | null>(null);
  const trustedMovementHeadingRef = useRef<{
    heading: number;
    coordinate: [number, number];
    timestamp: number;
  } | null>(null);

  const applyLiveLocationFix = useCallback((
    coordinate: [number, number],
    options: { accuracy?: number; timestamp?: number; speed?: number; heading?: number } = {},
  ) => {
    const accuracy = Number.isFinite(options.accuracy) && Number(options.accuracy) > 0
      ? Number(options.accuracy)
      : currentLocationAccuracyRef.current;
    const timestamp = Number.isFinite(options.timestamp) && Number(options.timestamp) > 0
      ? Number(options.timestamp)
      : Date.now();
    const previous = lastAcceptedLocationFixRef.current;
    let recoveredFromJump = false;

    if (previous) {
      // Native foreground service and JS watcher can deliver the same GPS
      // result out of order. Never let an older fix pull the marker backwards.
      if (timestamp <= previous.timestamp) return false;

      const elapsedMs = Math.max(1, timestamp - previous.timestamp);
      const movementMeters = distanceMetersBetween(previous.coordinate, coordinate);
      if (elapsedMs < 5_000 && accuracy > 35 && accuracy > previous.accuracy * 2) {
        return false;
      }
      const jitterRadius = Math.max(
        5,
        Math.min(18, Math.max(previous.accuracy, accuracy) * 0.7),
      );
      const speed = Number(options.speed);
      const reportsStationary = Number.isFinite(speed) && speed >= 0 &&
        speed < STATIONARY_GPS_SPEED_METERS_PER_SECOND;
      const reportsReliableMovement =
        tourStartedRef.current &&
        Number.isFinite(speed) &&
        speed >= 0.4 &&
        accuracy <= 25 &&
        movementMeters >= 2;
      const elapsedSeconds = elapsedMs / 1000;

      // Hold tiny movement briefly, then accept its accumulated displacement.
      // This prevents the pin/camera vibrating at traffic lights without
      // blocking a user who genuinely starts walking slowly.
      if (
        movementMeters <= jitterRadius &&
        elapsedMs < 4_000 &&
        !reportsReliableMovement
      ) return false;

      // Confirm an implausible displacement on a second independent fix.
      // This rejects spikes while letting the marker recover quickly when
      // good GPS returns after a turn or a temporary loss of reception.
      const plausibleSpeed = Number.isFinite(speed) && speed >= 0
        ? Math.max(8, speed * 2.2)
        : 35;
      const plausibleDistance = plausibleSpeed * elapsedSeconds + Math.max(12, accuracy * 1.5);
      const looksLikeJump = reportsStationary
        ? movementMeters > Math.max(MAX_STATIONARY_GPS_JUMP_METERS, jitterRadius * 2)
        : elapsedMs < 10_000 && movementMeters > plausibleDistance;
      if (looksLikeJump) {
        const pending = pendingLocationJumpRef.current;
        const gapMs = pending ? timestamp - pending.timestamp : 0;
        const confirmsPending = pending && accuracy <= 35 && gapMs >= 500 && gapMs <= 8_000 &&
          distanceMetersBetween(pending.coordinate, coordinate) <=
            Math.max(12, accuracy) + (reportsStationary ? 0 : plausibleSpeed * gapMs / 1000);
        if (!confirmsPending) {
          if (!pending || gapMs >= 500) pendingLocationJumpRef.current = { coordinate, timestamp };
          return false;
        }
        recoveredFromJump = true;
      }
    }

    if (tourStartedRef.current && previous && !recoveredFromJump) {
      const movementMeters = distanceMetersBetween(previous.coordinate, coordinate);
      if (movementMeters >= 3) {
        setActualTravelledCoordinates((existing) => {
          const last = existing[existing.length - 1];
          const withPrevious = last
            ? existing
            : [previous.coordinate];
          const latest = withPrevious[withPrevious.length - 1];
          return distanceMetersBetween(latest, coordinate) >= 3
            ? [...withPrevious, coordinate]
            : withPrevious;
        });
      }
    }

    const acceptedSpeed = Number(options.speed);
    lastAcceptedLocationFixRef.current = {
      coordinate,
      timestamp,
      accuracy,
      speed: Number.isFinite(acceptedSpeed) && acceptedSpeed >= 0
        ? acceptedSpeed
        : null,
    };
    if (tourStartedRef.current) {
      const courseOrigin = recoveredFromJump ? null : movementCourseOriginRef.current;
      const heading = options.heading;
      const stopped = Number.isFinite(acceptedSpeed) && acceptedSpeed >= 0 && acceptedSpeed < 0.4;
      const hasGpsCourse = acceptedSpeed >= 0.4 && heading !== undefined && heading > 0 && heading <= 360;
      const course = hasGpsCourse
        ? heading
        : courseOrigin && distanceMetersBetween(courseOrigin, coordinate) >=
          Math.max(5, Math.min(12, accuracy * 0.7))
          ? bearingBetween(courseOrigin, coordinate)
          : null;

      if (stopped || accuracy > 35) {
        trustedMovementHeadingRef.current = null;
        movementCourseOriginRef.current = coordinate;
      } else if (course !== null) {
        trustedMovementHeadingRef.current = { heading: course, coordinate, timestamp };
        movementCourseOriginRef.current = coordinate;
      } else if (!courseOrigin) {
        trustedMovementHeadingRef.current = null;
        movementCourseOriginRef.current = coordinate;
      }
    } else {
      trustedMovementHeadingRef.current = null;
      movementCourseOriginRef.current = null;
    }

    pendingLocationJumpRef.current = null;
    currentLocationAccuracyRef.current = accuracy;
    currentLocationRef.current = coordinate;
    setCurrentLocation(coordinate);
    return true;
  }, []);

  // Android keeps an active tour alive in a native foreground service so the
  // JS watcher is not the only source of GPS updates while the screen is
  // locked. The service also persists its latest fix; restore it immediately
  // when the app returns from the background.
  useEffect(() => {
    let cancelled = false;
    const subscription = subscribeToNativeTourLocation((status) => {
      if (cancelled || !tourStarted) return;
      setLocationStatusChecked(true);
      if (status.type === 'unavailable' || status.locationEnabled === false) {
        nativeLocationDisabledRef.current = true;
        setLocationUnavailable(true);
        return;
      }

      const latitude = Number(status.latitude);
      const longitude = Number(status.longitude);
      const accuracy = Number(status.accuracy);
      if (
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        Number.isFinite(accuracy) && accuracy > 0 && accuracy <= MAX_ACCEPTED_GPS_ACCURACY_METERS &&
        isFreshGpsPosition({ timestamp: status.timestamp })
      ) {
        nativeLocationDisabledRef.current = false;
        locationBlockedOnEntryRef.current = false;
        setLocationUnavailable(false);
        const next: [number, number] = [longitude, latitude];
        applyLiveLocationFix(next, {
          accuracy,
          timestamp: Number(status.timestamp),
          speed: Number(status.speed),
        });
      }
    });

    const start = async () => {
      if (!tourStarted) {
        setLocationStatusChecked(true);
        await stopNativeTourLocation();
        return;
      }

      // Check Android's master location switch before requesting a GPS fix or
      // starting the service. This makes an app reopened with GPS off show the
      // actionable modal immediately instead of sitting on “Getting location”.
      const initialStatus = await getNativeTourLocationStatus();
      if (cancelled) return;
      if (initialStatus) {
        setLocationStatusChecked(true);
      }
      if (initialStatus?.locationEnabled === false) {
        nativeLocationDisabledRef.current = true;
        if (!currentLocationRef.current) {
          locationBlockedOnEntryRef.current = true;
        }
        setLocationUnavailable(true);
        return;
      }

      if (!(await requestLocationPermission(true)) || cancelled) {
        if (!cancelled) {
          setLocationStatusChecked(true);
          if (!currentLocationRef.current) {
            locationBlockedOnEntryRef.current = true;
          }
          setLocationUnavailable(true);
        }
        return;
      }
      setLocationStatusChecked(true);

      await startNativeTourLocation(tourIdRef.current);
      if (cancelled) return;

      const status = await getNativeTourLocationStatus();
      if (cancelled || !status) return;
      if (status.locationEnabled === false) {
        nativeLocationDisabledRef.current = true;
        if (!currentLocationRef.current) {
          locationBlockedOnEntryRef.current = true;
        }
        setLocationUnavailable(true);
        return;
      }
      nativeLocationDisabledRef.current = false;

      // Never anchor a new/resumed tour to an old service fix left over from
      // a previous process. Live service events will provide the fresh fix.
      const age = Number(status.timestamp) > 0
        ? Date.now() - Number(status.timestamp)
        : Number.POSITIVE_INFINITY;
      const latitude = Number(status.latitude);
      const longitude = Number(status.longitude);
      if (
        age <= MAX_INITIAL_FIX_AGE_MS &&
        Number.isFinite(latitude) &&
        Number.isFinite(longitude)
      ) {
        const accuracy = Number(status.accuracy);
        const next: [number, number] = [longitude, latitude];
        locationBlockedOnEntryRef.current = false;
        setLocationUnavailable(false);
        applyLiveLocationFix(next, {
          accuracy,
          timestamp: Number(status.timestamp),
          speed: Number(status.speed),
        });
      }
    };

    start();

    // Some Android vendor ROMs drop local broadcasts when their quick
    // settings panel is open. Poll the native master-location state as a
    // second guard so an active tour is paused even if that event was missed.
    const locationStatePoll = setInterval(async () => {
      if (cancelled || !tourStarted) return;
      const status = await getNativeTourLocationStatus();
      if (!cancelled && status?.locationEnabled === false) {
        setLocationStatusChecked(true);
        nativeLocationDisabledRef.current = true;
        setLocationUnavailable(true);
      } else if (!cancelled && status?.locationEnabled === true) {
        const wasBlockedOnEntry = locationBlockedOnEntryRef.current;
        setLocationStatusChecked(true);
        nativeLocationDisabledRef.current = false;
        if (wasBlockedOnEntry) {
          locationBlockedOnEntryRef.current = false;
          await startNativeTourLocation(tourIdRef.current);
          if (!cancelled) {
            setLocationUnavailable(false);
          }
        }
      }
    }, 1_000);

    return () => {
      cancelled = true;
      clearInterval(locationStatePoll);
      subscription.remove();
      // Do not stop an active native service merely because Android removed
      // the React Activity from Recents. A deliberate pause/completion flips
      // `tourStarted` to false, and the next effect run stops it explicitly.
    };
  }, [applyLiveLocationFix, tourStarted]);
  const [tourOrigin, setTourOrigin] = useState<[number, number] | null>(null);
  const tourOriginRef = useRef<[number, number] | null>(null);
  useEffect(() => {
    tourOriginRef.current = tourOrigin;
  }, [tourOrigin]);
  const [savedTourOrder, setSavedTourOrder] = useState<string[] | null>(null);
  const [placeProgress, setPlaceProgress] = useState<
    Record<
      string,
      {
        visited: boolean;
        visitedAt?: string | null;
        proofImageUri?: string | null;
        pointsEarned?: number;
        addedByUser?: boolean;
        verifiedByGemini?: boolean;
        verifiedByLocation?: boolean;
        verificationConfidence?: number;
      }
    >
  >({});
  const [eventProgress, setEventProgress] = useState<
    Record<
      string,
      {
        attended?: boolean;
        dismissed?: boolean;
        expired?: boolean;
        visitedAt?: string | null;
        proofImageUri?: string | null;
        verifiedByGemini?: boolean;
        verifiedByLocation?: boolean;
        verificationConfidence?: number;
      }
    >
  >({});
  const [scanForEvent, setScanForEvent] = useState(false);
  const [routeDetails, setRouteDetails] = useState<{
    route: FirebaseRoute;
    places: FirebasePlace[];
    events: FirebaseEvent[];
    favoritePlace: FirebasePlace | null;
    favoritePlaces: FirebasePlace[];
  } | null>(null);
  const [selectedStop, setSelectedStop] = useState<TourStop | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<FirebaseEvent | null>(null);
  const [tourCompletedVisible, setTourCompletedVisible] = useState(false);
  const [isCompletedTour, setIsCompletedTour] = useState(false);
  const [cardPosition, setCardPosition] = useState({ x: 24, y: 260 });
  const [, setTourActionVisible] = useState(false);
  const [isPausedTour, setIsPausedTour] = useState(false);
  const [isPausingTour, setIsPausingTour] = useState(false);
  const isOnline = useInternetConnectivity();

  // Firestore location upload for the running tour (tourTrackingService).
  // tourId can still be null for a brand-new tour; the service then resolves
  // it from the user's active tour. Leaving the screen does not stop it.
  const trackingRequestedRef = useRef(false);
  useEffect(() => {
    if (!user?.id) return;
    if (tourStarted) {
      trackingRequestedRef.current = true;
      startTourTracking({ userId: user.id, tourId });
      return;
    }
    if (trackingRequestedRef.current) {
      trackingRequestedRef.current = false;
      stopTourTracking(isCompletedTour ? 'completed' : 'paused');
    }
  }, [isCompletedTour, tourId, tourStarted, user?.id]);
  useEffect(() => () => {
    if (trackingRequestedRef.current) {
      onTourScreenUnmounted();
    }
  }, []);

  const leavingRef = useRef(false);
  const locationPauseAlertRef = useRef(false);
  const offlineAlertRef = useRef(false);
  const offlineAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const locationUnavailableErrorsRef = useRef(0);
  const pausedByLocationRef = useRef(false);
  const locationPausePromiseRef = useRef<Promise<string | null> | null>(null);

  const [followMode, setFollowMode] = useState<'follow' | 'free'>('follow');
  const [recenterRequest, setRecenterRequest] = useState(0);
  const [browseHeading, setBrowseHeading] = useState(0);
  // userHeading is the direction of travel (degrees, 0 = north) used by both
  // the navigation camera and the on-map user pin.
  const [userHeading, setUserHeading] = useState<number>(0);
  const [deviceHeading, setDeviceHeading] = useState<number | null>(null);
  const hasNavigationHeadingRef = useRef(false);

  const updateNavigationHeading = useCallback((heading: number) => {
    if (!Number.isFinite(heading) || heading < 0 || heading > 360) return;
    const normalizedHeading = ((heading % 360) + 360) % 360;
    setUserHeading((current) => {
      if (!hasNavigationHeadingRef.current) {
        hasNavigationHeadingRef.current = true;
        return normalizedHeading;
      }
      return smoothHeading(current, normalizedHeading,
        headingDifferenceDegrees(current, normalizedHeading) >= 35 ? 0.8 : 0.5);
    });
  }, []);

  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'android') return;
    const subscription = subscribeToDeviceHeading((heading) => {
      setDeviceHeading((current) =>
        current === null ? heading : smoothHeading(current, heading, 0.28)
      );
    });
    return () => subscription.remove();
  }, []));

  const lastIOSMapFixTimestampRef = useRef(0);
  const handleIOSMapLocation = useCallback<
    NonNullable<React.ComponentProps<typeof Mapbox.UserLocation>['onUpdate']>
  >(({ coords, timestamp }) => {
    const { heading, latitude, longitude, accuracy, speed } = coords;
    if (typeof heading === 'number' && heading >= 0 && heading < 360) {
      setDeviceHeading((current) =>
        current === null ? heading : smoothHeading(current, heading, 0.28)
      );
    }

    // Compass callbacks repeat the last GPS fix. Keep the compass live even
    // when the phone is stationary, but process each position only once.
    if (
      typeof timestamp !== 'number' ||
      timestamp <= lastIOSMapFixTimestampRef.current ||
      !isFreshGpsPosition({ timestamp }) ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      typeof accuracy !== 'number' ||
      !Number.isFinite(accuracy) ||
      accuracy <= 0 ||
      accuracy > MAX_ACCEPTED_GPS_ACCURACY_METERS
    ) return;

    lastIOSMapFixTimestampRef.current = timestamp;
    setLocationStatusChecked(true);
    nativeLocationDisabledRef.current = false;
    locationBlockedOnEntryRef.current = false;
    locationUnavailableErrorsRef.current = 0;
    setLocationUnavailable(false);
    applyLiveLocationFix([longitude, latitude], { accuracy, timestamp, speed, heading });
  }, [applyLiveLocationFix]);

  useEffect(() => {
    if (!tourStarted) return;
    setFollowMode('follow');
  }, [tourStarted]);

  const pendingEditSaveRef = useRef(false);
  const pendingSaveInProgressRef = useRef(false);
  const introPlayedRef = useRef(false);
  const watchIdRef = useRef<number | null>(null);
  const roadSegmentsRef = useRef<[number, number][][]>([]);
  const airSegmentsRef = useRef<[number, number][][]>([]);
  const accessSegmentsByLegRef = useRef<Coord[][][]>([]);
  const routeLegMetricsRef = useRef<RouteLegMetric[]>([]);
  const renderedRouteStopsKeyRef = useRef('');
  const latestRouteStopsKeyRef = useRef<string>('');
  const routeRequestSequenceRef = useRef(0);
  const routeRequestInFlightRef = useRef<{
    id: number;
    stopsKey: string;
    kind: 'full' | 'active';
    origin: Coord | null;
    heading: number | null;
  } | null>(null);
  const lastRouteRequestAtRef = useRef(0);
  const lastRouteRequestStopsKeyRef = useRef('');
  const offRouteEvidenceRef = useRef<ReturnType<typeof trackOffRouteEvidence>>(null);
  const routeRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const routeRetryAttemptsRef = useRef(0);
  const routeRetryExhaustedStopsKeyRef = useRef('');
  const futureRouteCacheRef = useRef<Map<string, RouteSegmentResult>>(new Map());
  const routeScreenMountedRef = useRef(true);

  useEffect(() => {
    roadSegmentsRef.current = roadSegments;
  }, [roadSegments]);

  useEffect(() => {
    airSegmentsRef.current = airSegments;
  }, [airSegments]);

  useEffect(() => {
    accessSegmentsByLegRef.current = accessSegmentsByLeg;
  }, [accessSegmentsByLeg]);

  useEffect(() => {
    routeLegMetricsRef.current = routeLegMetrics;
  }, [routeLegMetrics]);

  const preserveCurrentActiveLeg = useCallback(() => {
    const activeRoad = roadSegmentsRef.current[0];
    const activeAir = airSegmentsRef.current[0];
    const activeAccess = accessSegmentsByLegRef.current[0] || [];

    const appendIfMissing = (
      current: [number, number][][],
      segment: [number, number][],
    ) => {
      if (!isRenderableRouteSegment(segment)) return current;
      const first = segment[0];
      const last = segment[segment.length - 1];
      const alreadyStored = current.some((existing) => {
        if (!isRenderableRouteSegment(existing)) return false;
        const existingFirst = existing[0];
        const existingLast = existing[existing.length - 1];
        return (
          distanceMetersBetween(existingFirst, first) < 1 &&
          distanceMetersBetween(existingLast, last) < 1
        );
      });
      return alreadyStored ? current : [...current, segment];
    };

    if (isRenderableRouteSegment(activeRoad)) {
      setCompletedRoadSegments((current) => appendIfMissing(current, activeRoad));
    } else if (isRenderableRouteSegment(activeAir)) {
      setCompletedAirSegments((current) => appendIfMissing(current, activeAir));
    }
    activeAccess.forEach((segment) => {
      setCompletedAccessSegments((current) => appendIfMissing(current, segment));
    });
  }, []);

  const preserveActiveRoadProgressBeforeReroute = useCallback(() => {
    const activeRoad = roadSegmentsRef.current[0];
    const liveLocation = currentLocationRef.current;
    let travelled = activeTravelledRoadSegmentRef.current;

    // The monotonic snapshot is authoritative. The projection fallback covers
    // the first GPS update if a reroute begins before the snapshot effect ran.
    if (!isRenderableRouteSegment(travelled)) {
      if (!isRenderableRouteSegment(activeRoad) || !liveLocation) return;
      const projection = projectPointOnPolyline(liveLocation, activeRoad);
      const split = splitPolylineAt(activeRoad, projection);
      travelled = Array.isArray(split?.completed) ? split.completed : [];
    }
    if (
      !isRenderableRouteSegment(travelled) ||
      polylineDistanceMeters(travelled) < MIN_PERSISTED_TRAVELLED_METERS
    ) return;

    setTravelledRoadSegments((current) => {
      const first = travelled[0];
      const matchingIndex = current.findIndex((segment) =>
        isRenderableRouteSegment(segment) &&
        distanceMetersBetween(segment[0], first) < 3
      );
      if (matchingIndex < 0) return [...current, travelled];

      const existing = current[matchingIndex];
      const existingDistance = polylineDistanceMeters(existing);
      const nextDistance = polylineDistanceMeters(travelled);
      if (nextDistance <= existingDistance) return current;

      const next = [...current];
      next[matchingIndex] = travelled;
      return next;
    });
  }, []);

  useEffect(() => {
    routeScreenMountedRef.current = true;
    return () => {
      routeScreenMountedRef.current = false;
      routeRequestSequenceRef.current += 1;
      if (routeRetryTimerRef.current) {
        clearTimeout(routeRetryTimerRef.current);
        routeRetryTimerRef.current = null;
      }
    };
  }, []);

  const fetchRoadSegment = useCallback(
    async (
      from: [number, number],
      to: [number, number],
      options: {
        originBearing?: number | null;
        originRadiusMeters?: number | null;
      } = {},
    ): Promise<RoadRoute | null> => {
      const dist = distanceMetersBetween(from, to);
      if (!Config.MAPBOX_TOKEN) {
        return null;
      }

      // Intra-city legs (< 50 km straight-line) avoid motorways — Lahore
      // tour stops shouldn't route via M2/M3 when normal city roads work.
      // Longer legs allow motorways because they're between cities.
      const excludeMotorway = dist < INTRACITY_ROUTE_DISTANCE_METERS;

      // Prefer city roads, but retry without the motorway exclusion if the
      // constrained request has no route. Both attempts remain real by-road
      // Mapbox routes; a straight-line visual fallback is never produced.
      const motorwayAttempts = excludeMotorway ? [true, false] : [false];
      const hasOriginBearing = Number.isFinite(options.originBearing);
      let lastFailure = 'No usable route';
      const attempts = hasOriginBearing
        ? [
          ...motorwayAttempts.map((shouldExcludeMotorway) => ({
            shouldExcludeMotorway,
            useOriginBearing: true,
          })),
          // A one-way street can make a bearing-constrained request
          // impossible. Fall back to an unconstrained road route instead of
          // leaving the user without navigation.
          ...motorwayAttempts.map((shouldExcludeMotorway) => ({
            shouldExcludeMotorway,
            useOriginBearing: false,
          })),
        ]
        : motorwayAttempts.map((shouldExcludeMotorway) => ({
          shouldExcludeMotorway,
          useOriginBearing: false,
        }));
      for (const { shouldExcludeMotorway, useOriginBearing } of attempts) {
        try {
          const { data } = await axios.get<DirectionsResponse>(
            `https://api.mapbox.com/directions/v5/mapbox/driving/${from[0]},${from[1]};${to[0]},${to[1]}`,
            {
              params: {
                access_token: Config.MAPBOX_TOKEN,
                geometries: 'geojson',
                overview: 'full',
                steps: false,
                ...(useOriginBearing
                  ? {
                    // Force an active reroute to leave the live GPS point in
                    // the user's direction of travel. This prevents Mapbox
                    // snapping a parallel gali back onto the old road behind.
                    bearings: `${Math.round(Number(options.originBearing))},60;`,
                    ...(Number.isFinite(options.originRadiusMeters)
                      ? {
                        radiuses: `${Math.round(Number(options.originRadiusMeters))};`,
                      }
                      : {}),
                    continue_straight: true,
                  }
                  : {}),
                ...(shouldExcludeMotorway ? { exclude: 'motorway' } : {}),
              },
              timeout: 7_000,
            }
          );

          const routeResult = data.routes?.[0];
          const routedCoordinates = routeResult?.geometry?.coordinates;
          if (isRenderableRouteSegment(routedCoordinates)) {
            // Directions already returns points snapped to the driveable
            // network. Keep that road geometry intact: joining it directly
            // to a building/pin creates a misleading red road through walls.
            const coordinates = routedCoordinates as Coord[];
            const snappedStart = coordinates[0];
            const snappedEnd = coordinates[coordinates.length - 1];
            const accessSegments: Coord[][] = [
              distanceMetersBetween(from, snappedStart) >= NAVIGATION_ACCESS_CONNECTOR_MIN_METERS
                ? [from, snappedStart]
                : [],
              distanceMetersBetween(snappedEnd, to) >= NAVIGATION_ACCESS_CONNECTOR_MIN_METERS
                ? [snappedEnd, to]
                : [],
            ].filter(isRenderableRouteSegment);
            const fallbackDistance = coordinates.slice(1).reduce(
              (sum, coordinate, index) =>
                sum + distanceMetersBetween(coordinates[index], coordinate),
              0,
            );
            return {
              coordinates,
              accessSegments,
              distanceMeters: Number(routeResult?.distance) || fallbackDistance,
              durationSeconds:
                Number(routeResult?.duration) ||
                Math.max(60, fallbackDistance / (30_000 / 3600)),
            };
          }
          lastFailure = data.code || 'No usable geometry';
        } catch (error) {
          const status = axios.isAxiosError(error) ? error.response?.status : undefined;
          lastFailure = status ? `HTTP ${status}` : axios.isAxiosError(error)
            ? error.code || 'Network error'
            : 'Directions error';
          // Changing route constraints cannot repair an invalid token or a
          // rate limit. Avoid sending more requests for the same leg.
          if (status === 401 || status === 403 || status === 429) break;
          // Try the unconstrained road request below when available. The
          // route owner schedules a quiet retry if every attempt fails.
        }
      }
      if (__DEV__) {
        console.warn('[TourRoute] Driving leg unavailable', { from, to, reason: lastFailure });
      }
      return null;
    },
    []
  );

  const fetchRouteSegment = useCallback(
    async (
      from: Coord,
      to: Coord,
      options: {
        originBearing?: number | null;
        originRadiusMeters?: number | null;
      } = {},
    ): Promise<RouteSegmentResult> => {
      const distance = distanceMetersBetween(from, to);

      // Two separate stops can share an entrance/pin. There is no journey to
      // ask Directions for in that case, but the leg is still complete.
      if (distance < 1) {
        return {
          road: [from, to],
          air: [],
          accessSegments: [],
          metric: { distanceMeters: 0, durationSeconds: 0 },
        };
      }

      // Distance alone cannot tell whether two places have a road connection.
      // Ask Directions even for long journeys and let failures be retried.
      const road = await fetchRoadSegment(from, to, options);
      return road
        ? {
          road: road.coordinates,
          air: [],
          accessSegments: road.accessSegments,
          metric: {
            distanceMeters: road.distanceMeters,
            durationSeconds: road.durationSeconds,
          },
        }
        : {
          road: [],
          air: [],
          accessSegments: [],
          metric: { distanceMeters: 0, durationSeconds: 0 },
        };
    },
    [fetchRoadSegment]
  );

  const fetchFutureRouteSegment = useCallback(async (
    from: Coord,
    to: Coord,
  ): Promise<RouteSegmentResult> => {
    const key = `${from[0].toFixed(6)},${from[1].toFixed(6)};${to[0].toFixed(6)},${to[1].toFixed(6)}`;
    const cached = futureRouteCacheRef.current.get(key);
    if (cached) return cached;

    const result = await fetchRouteSegment(from, to);
    if (isRenderableRouteSegment(result.road) || isRenderableRouteSegment(result.air)) {
      // Reuse successful stop-to-stop legs when another leg fails or the stop
      // order changes. Keep the cache small for long tours.
      if (futureRouteCacheRef.current.size >= 32) {
        const oldestKey = futureRouteCacheRef.current.keys().next().value;
        if (oldestKey) futureRouteCacheRef.current.delete(oldestKey);
      }
      futureRouteCacheRef.current.set(key, result);
    }
    return result;
  }, [fetchRouteSegment]);

  const buildRouteSegments = useCallback(
    async (lineStops: [number, number][]) => {
      if (lineStops.length < 2) {
        return {
          road: lineStops.length >= 2 ? [lineStops] : [],
          air: [] as [number, number][][],
          accessSegmentsByLeg: [] as Coord[][][],
          metrics: [] as RouteLegMetric[],
        };
      }

      const results = await Promise.all(
        lineStops.slice(0, -1).map(async (from, i) => {
          const to = lineStops[i + 1] as [number, number];
          return i === 0
            ? fetchRouteSegment(from as Coord, to)
            : fetchFutureRouteSegment(from as Coord, to);
        })
      );

      // Preserve one array slot per requested leg. Dropping a failed first
      // leg would incorrectly promote the second (future) leg to the active
      // red route. Empty slots stay hidden and are retried by the owner.
      const road: Coord[][] = results.map(({ road: segment }) =>
        isRenderableRouteSegment(segment) ? segment : []
      );
      const air: Coord[][] = results.map(({ air: segment }) =>
        isRenderableRouteSegment(segment) ? segment : []
      );

      return {
        // Never replace a failed road request with a misleading straight line.
        road,
        air,
        accessSegmentsByLeg: results.map(({ accessSegments }) => accessSegments),
        metrics: results.map(({ metric }) => metric),
      };
    },
    [fetchFutureRouteSegment, fetchRouteSegment]
  );

  const routeId = route.params?.routeId;
  const routeName = route.params?.routeName;
  const cityLabel = route.params?.cityLabel || '';

  const currentRoute = {
    id: routeId ?? 'route-1',
    title: routeName || routeDetails?.route.name || 'Tour Route',
    description: `Beautiful travel path across ${cityLabel || routeDetails?.route.city_name || 'the city'}`,
    rating: '4.8',
    image:
      routeDetails?.places[0]?.imageUrl ||
      routeDetails?.favoritePlaces?.[0]?.imageUrl ||
      routeDetails?.favoritePlace?.imageUrl ||
      routeDetails?.events[0]?.coverImage ||
      '',
    category: 'Route' as const,
  };

  useEffect(() => {
    let isMounted = true;
    if (!Config.MAPBOX_TOKEN) return undefined;

    initializeMapbox()
      .then(() => {
        if (isMounted) setMapReady(true);
      })
      .catch(() => {
        if (isMounted) setMapReady(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (!routeId) {
      setLoadError('This tour has no route. Please return to My Tours and try again.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    const loadTourData = async (): Promise<{
      data: RecommendedRoute;
      savedTour: SavedTour | null;
      savedPlaces: FirebasePlace[];
      savedEvents: FirebaseEvent[];
    }> => {
      // Navigation params identify the tour being opened. Component state can
      // still contain the previous tour when React Navigation reuses this
      // screen, so never fall back to its old document ID.
      const requestedTourId: string | null = route.params?.tourId ?? null;
      const cachedTour: SavedTour | undefined = route.params?.initialSavedTour;
      const cachedDetails: RecommendedRoute | undefined = route.params?.initialRouteDetails;
      const canUseCache = Boolean(
        loadAttempt === 0 &&
        requestedTourId &&
        cachedTour?.id === requestedTourId &&
        cachedTour.route_id === routeId &&
        cachedDetails?.route.id === routeId
      );
      // The card is only a UI snapshot. A tour deleted on another device may
      // still be in that snapshot, so verify its document before using it or
      // writing progress back to the old ID.
      const savedTour: SavedTour | null = await fetchUserTourById(requestedTourId);

      if (savedTour) {
        const placeIdsInOrder = [...savedTour.all_places]
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
          .map((item) => item.place_id)
          .filter((id): id is string => Boolean(id));
        const eventIds = Array.from(new Set([
          ...savedTour.all_places.map((item) => item.event_id),
          ...(savedTour.event_ids || []),
        ].filter((id): id is string => Boolean(id))));
        const cacheMatchesSavedTour = canUseCache &&
          cachedTour?.updatedAt === savedTour.updatedAt;
        const [savedPlaces, savedEvents, routes] = cacheMatchesSavedTour && cachedDetails
          ? [
              sortPlacesByIdOrder(
                cachedDetails.places.filter((place) => placeIdsInOrder.includes(place.id)),
                placeIdsInOrder,
              ),
              cachedDetails.events.filter((event) => eventIds.includes(event.id)),
              [cachedDetails.route],
            ] as [FirebasePlace[], FirebaseEvent[], FirebaseRoute[]]
          : await Promise.all([
              fetchPlacesByIds(placeIdsInOrder).then((places) =>
                sortPlacesByIdOrder(places, placeIdsInOrder)),
              fetchEventsByIds(eventIds),
              fetchRoutesByIds([routeId]),
            ]);
        const routeForTour = routes[0] || {
          id: routeId,
          name: savedTour.title || routeName || 'Tour Route',
          city_name: savedTour.city_name,
          country: savedTour.country,
        };

        return {
          data: {
            route: routeForTour,
            places: savedPlaces,
            events: savedEvents,
            favoritePlace: null,
            favoritePlaces: [],
            matchedTagCount: 0,
          },
          savedTour,
          savedPlaces,
          savedEvents,
        };
      }

      if (requestedTourId) {
        throw new Error('This saved tour is no longer available. Return to My Tours and refresh the list.');
      }

      const data = await fetchRouteDetails({
        routeId,
        userId: user?.id,
        extraPlaceIds: initialExtraPlaceIdsRef.current,
        removedPlaceIds: initialRemovedPlaceIdsRef.current,
      });
      return { data, savedTour: null, savedPlaces: [], savedEvents: [] };
    };

    withTourOpenTimeout(loadTourData())
      .then(({ data, savedTour, savedPlaces, savedEvents }) => {
        if (cancelled) {
          return;
        }

        let nextDetails = data;
        let nextProgress: Record<
          string,
          {
            visited: boolean;
            visitedAt?: string | null;
            proofImageUri?: string | null;
            pointsEarned?: number;
            addedByUser?: boolean;
          }
        > = {};

        if (savedTour) {
          nextDetails = {
            ...data,
            // Saved tour is authoritative. Do NOT re-merge with route template
            // places — that would resurrect places the user deliberately removed.
            places: savedPlaces,
            events: savedEvents,
          };
          nextProgress = savedTour.all_places
            .filter((item: any) => item.place_id)
            .reduce(
              (
                acc: Record<
                  string,
                  {
                    visited: boolean;
                    visitedAt?: string | null;
                    proofImageUri?: string | null;
                    pointsEarned?: number;
                    addedByUser?: boolean;
                    verifiedByGemini?: boolean;
                    verifiedByLocation?: boolean;
                    verificationConfidence?: number;
                  }
                >,
                item: any
              ) => {
                acc[item.place_id] = {
                  visited: item.visited,
                  visitedAt: item.visitedAt,
                  proofImageUri: item.proofImageUri,
                  pointsEarned: item.pointsEarned,
                  addedByUser: item.addedByUser,
                  verifiedByGemini: item.verifiedByGemini,
                  verifiedByLocation: item.verifiedByLocation === true,
                  verificationConfidence: item.verificationConfidence,
                };
                return acc;
              },
              {} as Record<
                string,
                {
                  visited: boolean;
                  visitedAt?: string | null;
                  proofImageUri?: string | null;
                  pointsEarned?: number;
                  addedByUser?: boolean;
                  verifiedByGemini?: boolean;
                  verifiedByLocation?: boolean;
                  verificationConfidence?: number;
                }
              >
            );
          const wasPaused = savedTour.status === 'paused';
          const wasCompleted = savedTour.status === 'completed';
          const shouldAutoStart = Boolean(route.params?.autoStart) && !wasCompleted;
          setTourStarted(
            shouldAutoStart || savedTour.status === 'active'
          );
          setIsPausedTour(wasPaused && !shouldAutoStart);
          setIsCompletedTour(wasCompleted);
          setTourId(savedTour.id);
          setStartedAt(savedTour.startedAt || null);
          setIsEdited((previous) => savedTour.isEdited || previous);
        } else {
          // A new route may reuse this screen instance after an older tour was
          // deleted. Clear its document ID and progress before any autosave.
          tourIdRef.current = null;
          setTourId(null);
          setSavedTourOrder(null);
          setTourStarted(Boolean(route.params?.autoStart));
          setIsPausedTour(false);
          setIsCompletedTour(false);
          setStartedAt(null);
          setIsEdited(Boolean(route.params?.isEdited));
        }

        setPlaceProgress(nextProgress);

        // Restore persisted per-event progress (attended/dismissed) if present
        // Extract from all_places entries that have event_progress field or from saved doc
        let nextEventProgress: Record<string, {
          attended?: boolean;
          dismissed?: boolean;
          visitedAt?: string | null;
          proofImageUri?: string | null;
          verifiedByGemini?: boolean;
          verifiedByLocation?: boolean;
          verificationConfidence?: number;
        }> = {};

        // Build event progress from all_places order field entries
        (savedTour?.all_places || [])
          .filter((item: any) => item.event_id)
          .forEach((item: any) => {
            nextEventProgress[item.event_id] = {
              attended: item.visited || false,
              visitedAt: item.visitedAt || null,
              proofImageUri: item.proofImageUri || null,
              verifiedByGemini: Boolean(item.verifiedByGemini),
              verifiedByLocation: item.verifiedByLocation === true,
              verificationConfidence: Number(item.verificationConfidence || 0),
            };
          });

        setEventProgress(nextEventProgress);
        setRouteDetails(nextDetails);

        // Extract route order from all_places using the order field
        const savedRouteOrder: string[] = [];
        [...(savedTour?.all_places || [])]
          .sort((a: any, b: any) => (a.order || 0) - (b.order || 0))
          .forEach((item: any) => {
            if (item.place_id) {
              savedRouteOrder.push(item.place_id);
            } else if (item.event_id) {
              savedRouteOrder.push(item.event_id);
            }
          });

        if (savedRouteOrder.length > 0) {
          setSavedTourOrder(savedRouteOrder);
        }


        // Strictly exclude any place whose ID also exists as an event
        // This prevents dirty Firebase data (event IDs in selected_places) from
        // entering the navigational route
        const eventIdSet = new Set((nextDetails.events || []).map((e) => e.id));

        const stops: TourStop[] = nextDetails.places
          .filter((place) => !eventIdSet.has(place.id))
          .filter(
            (place) =>
              place.coordinates?.longitude !== undefined &&
              place.coordinates?.latitude !== undefined
          )
          .map((place) => ({
            id: place.id,
            title: place.name,
            coordinate: [
              Number(place.coordinates?.longitude || 0),
              Number(place.coordinates?.latitude || 0),
            ] as [number, number],
            place,
          }));

        setTourStops(stops);
        if (savedTour && savedRouteOrder.length === 0) {
          // If the saved tour document did not include an explicit order,
          // fall back to the loaded place order only. Otherwise preserve
          // the authoritative all_places order including event stops.
          setSavedTourOrder(stops.map((stop) => stop.id));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : 'Unable to open this tour. Please try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [route.params?.autoStart, route.params?.tourId, route.params?.initialSavedTour,
    route.params?.initialRouteDetails, routeId, routeName, user?.id,
    loadAttempt]);

  useEffect(() => {
    const addedPlaceId = route.params?.addedPlaceId;
    if (!addedPlaceId) {
      return;
    }

    fetchPlacesByIds([addedPlaceId]).then((places) => {
      const addedPlace = places[0];
      const lng = Number(addedPlace?.coordinates?.longitude ?? 0);
      const lat = Number(addedPlace?.coordinates?.latitude ?? 0);

      if (!addedPlace || (!lng && !lat)) {
        showError('Invalid Location', 'This location does not have valid map coordinates.');
        navigation.setParams({ addedPlaceId: undefined, timestamp: undefined } as any);
        return;
      }

      setTourStops((prev) => {
        if (prev.some((s) => s.id === addedPlace.id)) return prev;
        return [
          ...prev,
          { id: addedPlace.id, title: addedPlace.name, coordinate: [lng, lat] as [number, number], place: addedPlace },
        ];
      });

      setRouteDetails((prev) =>
        prev
          ? { ...prev, places: prev.places.some((p) => p.id === addedPlace.id) ? prev.places : [...prev.places, addedPlace] }
          : prev
      );
      setExtraPlaceIds((cur) => cur.includes(addedPlace.id) ? cur : [...cur, addedPlace.id]);
      setPlaceProgress((prev) => ({
        ...prev,
        [addedPlace.id]: { ...prev[addedPlace.id], visited: Boolean(prev[addedPlace.id]?.visited), addedByUser: true },
      }));
      setIsEdited(true);
      setOptimizedOrder(null);
      pendingEditSaveRef.current = true;
      navigation.setParams({ addedPlaceId: undefined, timestamp: undefined } as any);
    });
  }, [navigation, route.params?.addedPlaceId]);

  const placeStops = useMemo(() => tourStops, [tourStops]);

  const hasVisitedProgress = useMemo(
    () => Object.values(placeProgress).some((item) => item.visited),
    [placeProgress]
  );

  const isStopComplete = useCallback(
    (stop: TourStop) => {
      if (stop.kind === 'event' || stop.event) {
        const progress = eventProgress[stop.id];
        return Boolean((progress?.attended && isVerifiedVisit(progress)) || progress?.expired);
      }
      const progress = placeProgress[stop.id];
      // Older tours did not persist verifiedByGemini. A persisted `visited`
      // flag is still authoritative for those tours; newly completed stops
      // continue to write verifiedByGemini=true.
      return Boolean(progress?.visited && (isVerifiedVisit(progress) || progress.verifiedByGemini === undefined));
    },
    [eventProgress, placeProgress]
  );

  const { activeTodayEventStops, expiredTodayEventStops, completedTodayEventStops } = useMemo(() => {
    const today = new Date();
    const active: TourStop[] = [];
    const expired: TourStop[] = [];
    const completed: TourStop[] = [];

    (routeDetails?.events || [])
      .filter((event) => !isEventInPast(event, today))
      .filter((event) => isEventScheduledOnDay(event, today))
      .filter(
        (event) =>
          event.coordinates?.longitude !== undefined &&
          event.coordinates?.latitude !== undefined
      )
      .forEach((event) => {
        const progress = eventProgress[event.id];

        // Attended events go into completed array (still visible but styled differently)
        if (progress?.attended) {
          completed.push(eventToTourStop(event, 'completed'));
          return;
        }

        if (progress?.dismissed && progress.visitedAt) {
          if (isSameCalendarDay(new Date(progress.visitedAt), today)) {
            return;
          }
        }

        const timedOut = Boolean(progress?.expired || isEventTimeExpired(event, today));
        if (timedOut) {
          expired.push(eventToTourStop(event, 'expired'));
        } else {
          active.push(eventToTourStop(event, 'active'));
        }
      });

    const byTime = (a: TourStop, b: TourStop) =>
      (a.sortTime || 0) - (b.sortTime || 0);

    return {
      activeTodayEventStops: active.sort(byTime),
      expiredTodayEventStops: expired.sort(byTime),
      completedTodayEventStops: completed.sort(byTime),
    };
  }, [eventProgress, routeDetails?.events]);

  /** Places only — Mapbox optimizes driving order without pulling events forward. */
  const routePlaceStops = useMemo(() => placeStops, [placeStops]);
  const shouldOptimizeFromLiveLocation = tourStarted || isPausedTour;
  const optimizationPlaceStops = useMemo(
    () =>
      shouldOptimizeFromLiveLocation
        ? routePlaceStops.filter((stop) => !isStopComplete(stop))
        : routePlaceStops,
    [isStopComplete, routePlaceStops, shouldOptimizeFromLiveLocation]
  );

  useEffect(() => {
    if (!routeDetails || !user?.id) return;
    if (!tourStarted) return;
    if (savedTourOrder) return;
    if (pendingEditSaveRef.current) return;
    if (routePlaceStops.length === 0) return;

    pendingEditSaveRef.current = true;
  }, [routeDetails, routePlaceStops.length, savedTourOrder, tourStarted, user?.id]);

  useEffect(() => {
    if (!tourStarted || !routeDetails?.events?.length) {
      return;
    }

    const markExpired = () => {
      const now = new Date();
      setEventProgress((prev) => {
        let changed = false;
        const next = { ...prev };

        routeDetails.events.forEach((event) => {
          if (!isEventScheduledOnDay(event, now)) {
            return;
          }
          if (
            isEventTimeExpired(event, now) &&
            !next[event.id]?.attended &&
            !next[event.id]?.expired
          ) {
            next[event.id] = {
              ...next[event.id],
              expired: true,
              visitedAt: now.toISOString(),
            };
            changed = true;
          }
        });

        return changed ? next : prev;
      });
    };

    markExpired();
    const timer = setInterval(markExpired, 60_000);
    return () => clearInterval(timer);
  }, [routeDetails?.events, tourStarted]);

  const visitedStopsInVisitOrder = useMemo(() => {
    const eventStops = [...activeTodayEventStops, ...expiredTodayEventStops, ...completedTodayEventStops];
    const visitedPlaces = tourStops
      .filter((stop) => Boolean(placeProgress[stop.id]?.visited))
      .map((stop) => ({
        stop,
        visitedAt: placeProgress[stop.id]?.visitedAt || '',
      }));
    const visitedEvents = eventStops
      .filter((stop) => isStopComplete(stop))
      .map((stop) => ({
        stop,
        visitedAt: eventProgress[stop.id]?.visitedAt || '',
      }));

    return [...visitedPlaces, ...visitedEvents]
      .sort((a, b) => a.visitedAt.localeCompare(b.visitedAt))
      .map((item) => item.stop);
  }, [
    activeTodayEventStops,
    completedTodayEventStops,
    eventProgress,
    expiredTodayEventStops,
    isStopComplete,
    placeProgress,
    tourStops,
  ]);

  const visitedPlaceStops = useMemo(
    () => visitedStopsInVisitOrder.filter((stop) => stop.kind !== 'event' && !stop.event),
    [visitedStopsInVisitOrder]
  );

  const completedStopCoordinates = useMemo(() => {
    const places = visitedPlaceStops.map(stop => ({
      coordinate: stop.coordinate,
      visitedAt: placeProgress[stop.id]?.visitedAt || '',
    }));
    const attendedEvents = (routeDetails?.events ?? []).flatMap(event => {
      const progress = eventProgress[event.id];
      const longitude = event.coordinates?.longitude;
      const latitude = event.coordinates?.latitude;
      if (!progress?.attended || !isVerifiedVisit(progress) ||
        typeof longitude !== 'number' || typeof latitude !== 'number' ||
        !Number.isFinite(longitude) || !Number.isFinite(latitude)) return [];
      return [{ coordinate: [longitude, latitude] as Coord, visitedAt: progress.visitedAt || '' }];
    });
    return [...places, ...attendedEvents]
      .sort((a, b) => a.visitedAt.localeCompare(b.visitedAt))
      .map(stop => stop.coordinate);
  }, [eventProgress, placeProgress, routeDetails?.events, visitedPlaceStops]);

  // Current GPS is authoritative for choosing the next unvisited stop.
  const orderingAnchor = useMemo<[number, number] | null>(
    () => currentLocation ?? tourOrigin,
    [currentLocation, tourOrigin]
  );

  // Re-evaluate from live GPS for an active/resumable tour. Completed stops are
  // excluded above, so their visit order stays fixed while only pending stops
  // can be rearranged from the user's latest position.
  const optimizationAnchor = useMemo<[number, number] | null>(() => {
    if (tourStarted || isPausedTour) {
      return (
        currentLocation ||
        (visitedStopsInVisitOrder.length > 0
          ? visitedStopsInVisitOrder[visitedStopsInVisitOrder.length - 1]?.coordinate
          : null) ||
        tourOrigin ||
        null
      );
    }

    return currentLocation ?? tourOrigin;
  }, [currentLocation, tourOrigin, tourStarted, isPausedTour, visitedStopsInVisitOrder]);

  const optimizationStopIdsKey = useMemo(
    () => optimizationPlaceStops.map((stop) => stop.id).join(','),
    [optimizationPlaceStops]
  );

  // Cached "true" road-distance order from Mapbox Optimization API.
  // The previous successful road order remains visible while a fresh request
  // is running, preventing the next destination from flickering back to a
  // straight-line guess between GPS updates.
  const [optimizedOrder, setOptimizedOrder] = useState<{
    key: string;
    ids: string[];
  } | null>(null);
  const [optimizationRequest, setOptimizationRequest] = useState<{
    key: string;
    anchor: [number, number];
    stops: Array<{ id: string; coordinate: [number, number] }>;
  } | null>(null);
  const lastQueuedOptimizationRef = useRef<{
    anchor: [number, number];
    stopIdsKey: string;
    requestedAt: number;
  } | null>(null);
  const optimizationRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (optimizationRetryTimerRef.current) {
      clearTimeout(optimizationRetryTimerRef.current);
      optimizationRetryTimerRef.current = null;
    }

    // A saved non-active tour keeps its stored order. Active/paused tours are
    // re-optimized after meaningful movement, or immediately when the pending
    // stop set changes (for example after completing a location).
    if (savedTourOrder && !tourStarted && !isPausedTour) {
      return undefined;
    }
    if (!optimizationAnchor || optimizationPlaceStops.length < 2) {
      return undefined;
    }
    if (!Config.MAPBOX_TOKEN) {
      return undefined;
    }

    const queueRequest = () => {
      const requestedAt = Date.now();
      const requestAnchor: [number, number] = [...optimizationAnchor];
      const requestStops = optimizationPlaceStops.map((stop) => ({
        id: stop.id,
        coordinate: [...stop.coordinate] as [number, number],
      }));
      const key = `${requestAnchor[0].toFixed(5)},${requestAnchor[1].toFixed(5)}|${optimizationStopIdsKey}`;

      lastQueuedOptimizationRef.current = {
        anchor: requestAnchor,
        stopIdsKey: optimizationStopIdsKey,
        requestedAt,
      };
      setOptimizationRequest({ key, anchor: requestAnchor, stops: requestStops });
    };

    const previous = lastQueuedOptimizationRef.current;
    const stopSetChanged = previous?.stopIdsKey !== optimizationStopIdsKey;
    const movedMeters = previous
      ? distanceMetersBetween(previous.anchor, optimizationAnchor)
      : Number.POSITIVE_INFINITY;

    if (!previous || stopSetChanged) {
      queueRequest();
      return undefined;
    }

    if (tourStarted || movedMeters < LIVE_ROUTE_REOPTIMIZE_DISTANCE_METERS) {
      return undefined;
    }

    const waitMs = Math.max(
      0,
      LIVE_ROUTE_REOPTIMIZE_MIN_INTERVAL_MS - (Date.now() - previous.requestedAt)
    );
    if (waitMs === 0) {
      queueRequest();
      return undefined;
    }

    optimizationRetryTimerRef.current = setTimeout(queueRequest, waitMs);
    return () => {
      if (optimizationRetryTimerRef.current) {
        clearTimeout(optimizationRetryTimerRef.current);
        optimizationRetryTimerRef.current = null;
      }
    };
  }, [
    isPausedTour,
    optimizationAnchor,
    optimizationPlaceStops,
    optimizationStopIdsKey,
    savedTourOrder,
    tourStarted,
  ]);

  useEffect(() => {
    if (!optimizationRequest || !Config.MAPBOX_TOKEN) {
      return undefined;
    }

    const coords = [
      optimizationRequest.anchor,
      ...optimizationRequest.stops.map((stop) => stop.coordinate),
    ]
      .map((coordinate) => `${coordinate[0]},${coordinate[1]}`)
      .join(';');

    let cancelled = false;
    axios
      .get<{ waypoints?: Array<{ waypoint_index: number }> }>(
        `https://api.mapbox.com/optimized-trips/v1/mapbox/driving/${coords}`,
        {
          params: {
            access_token: Config.MAPBOX_TOKEN,
            source: 'first',
            roundtrip: false,
            overview: 'false',
          },
        }
      )
      .then(({ data }) => {
        if (cancelled || !data.waypoints) return;
        const orderedIds = data.waypoints
          .map((wp, originalIndex) => ({ originalIndex, order: wp.waypoint_index }))
          .filter((entry) => entry.originalIndex > 0)
          .sort((a, b) => a.order - b.order)
          .map((entry) => optimizationRequest.stops[entry.originalIndex - 1]?.id)
          .filter((id): id is string => Boolean(id));
        setOptimizedOrder({ key: optimizationRequest.key, ids: orderedIds });
      })
      .catch(() => {
        // Fall back silently to straight-line ordering on API failure.
      });

    return () => {
      cancelled = true;
    };
  }, [optimizationRequest]);

  const mapOptimizedPlaceStops = useMemo(() => {
    // Saved order is useful before a tour starts. During navigation, current
    // GPS and only the unvisited stop set decide the next destination.
    if (!shouldOptimizeFromLiveLocation && savedTourOrder && savedTourOrder.length > 0) {
      const byId = new Map(optimizationPlaceStops.map((s) => [s.id, s]));
      const ordered = savedTourOrder
        .map((id) => byId.get(id))
        .filter((s): s is TourStop => Boolean(s));
      const missing = optimizationPlaceStops.filter((s) => !savedTourOrder.includes(s.id));
      return [...ordered, ...missing];
    }

    if (!optimizedOrder && !optimizationAnchor) {
      return optimizationPlaceStops;
    }

    let ordered: TourStop[];

    if (optimizedOrder) {
      const byId = new Map(optimizationPlaceStops.map((s) => [s.id, s]));
      ordered = optimizedOrder.ids
        .map((id) => byId.get(id))
        .filter((s): s is TourStop => Boolean(s));
      const missing = optimizationPlaceStops.filter((s) => !optimizedOrder.ids.includes(s.id));
      if (missing.length > 0) {
        ordered = [...ordered, ...orderStopsByNearest(missing, optimizationAnchor)];
      }
    } else {
      ordered = orderStopsByNearest(optimizationPlaceStops, optimizationAnchor);
    }

    return ordered;
  }, [
    optimizationAnchor,
    optimizationPlaceStops,
    optimizedOrder,
    savedTourOrder,
    shouldOptimizeFromLiveLocation,
  ]);

  const orderedNavigableStops = useMemo(
    () => tourStarted || isPausedTour
      ? mapOptimizedPlaceStops.filter((stop) => !isStopComplete(stop))
      : mapOptimizedPlaceStops,
    [isPausedTour, isStopComplete, mapOptimizedPlaceStops, tourStarted]
  );

  const orderedPlaceStops = orderedNavigableStops;

  const persistedEventStops = useMemo(() => {
    if (!routeDetails?.events?.length) {
      return [] as TourStop[];
    }

    return routeDetails.events.map((event) => {
      const progress = eventProgress[event.id];
      const status = progress?.attended
        ? 'completed'
        : progress?.expired
          ? 'expired'
          : 'active';
      return eventToTourStop(event, status);
    });
  }, [eventProgress, routeDetails?.events]);

  const persistableTourStops = useMemo(() => {
    const stopById = new Map<string, TourStop>();
    const ordered: TourStop[] = [];

    orderedNavigableStops.forEach((stop) => {
      if (!stopById.has(stop.id)) {
        stopById.set(stop.id, stop);
        ordered.push(stop);
      }
    });

    const allStops = [...tourStops, ...persistedEventStops];
    allStops.forEach((stop) => {
      if (!stopById.has(stop.id)) {
        stopById.set(stop.id, stop);
        ordered.push(stop);
      }
    });

    if (savedTourOrder && savedTourOrder.length > 0) {
      const orderedBySaved = savedTourOrder
        .map((id) => stopById.get(id))
        .filter((stop): stop is TourStop => Boolean(stop));
      const remaining = ordered.filter((stop) => !savedTourOrder.includes(stop.id));
      return [...orderedBySaved, ...remaining];
    }

    return ordered;
  }, [orderedNavigableStops, persistedEventStops, savedTourOrder, tourStops]);

  // For DB persistence: include both visited (completed) and unvisited (remaining) stops
  // in a coherent order: visited stops first (in visit order), then remaining stops (optimized).
  // IMPORTANT: Include all places from tourStops to ensure no completed places are lost.
  const allStopsForPersistence = useMemo(() => {
    const visitedStops = visitedStopsInVisitOrder;
    const remainingStops = orderedNavigableStops;

    // Combine: visited stops (in order), then remaining stops (optimized order), then any missing places from tourStops
    const byId = new Map<string, TourStop>();
    const result: TourStop[] = [];

    // Add visited stops first (in their visit order)
    visitedStops.forEach((stop) => {
      if (!byId.has(stop.id)) {
        byId.set(stop.id, stop);
        result.push(stop);
      }
    });

    // Add remaining stops (optimized order)
    remainingStops.forEach((stop) => {
      if (!byId.has(stop.id)) {
        byId.set(stop.id, stop);
        result.push(stop);
      }
    });

    // Add any places from tourStops that weren't included above to prevent data loss
    tourStops.forEach((stop) => {
      if (!byId.has(stop.id)) {
        byId.set(stop.id, stop);
        result.push(stop);
      }
    });

    // Add any events from routeDetails that aren't already included
    (routeDetails?.events || []).forEach((event) => {
      const eventStop: TourStop = {
        id: event.id,
        title: event.title,
        coordinate: [
          Number(event.coordinates?.longitude || 0),
          Number(event.coordinates?.latitude || 0),
        ] as [number, number],
        event,
        kind: 'event',
      };
      if (!byId.has(eventStop.id)) {
        byId.set(eventStop.id, eventStop);
        result.push(eventStop);
      }
    });

    return result;
  }, [orderedNavigableStops, routeDetails?.events, tourStops, visitedStopsInVisitOrder]);

  const orderedPlacesForSave = useMemo(
    () =>
      persistableTourStops
        .filter((stop) => Boolean(stop.place))
        .map((stop) => stop.place!),
    [persistableTourStops]
  );

  useEffect(() => {
    if (!pendingEditSaveRef.current) return;
    if (!routeDetails || !user?.id) return;
    if (!optimizedOrder && !savedTourOrder && routePlaceStops.length > 1) return;
    if (pendingSaveInProgressRef.current) return;

    pendingSaveInProgressRef.current = true;
    const routeOrderKey = allStopsForPersistence.map((stop) => stop.id).join(',');
    const nextSavedRouteOrder = allStopsForPersistence.map((stop) => stop.id);
    setSavedTourOrder(nextSavedRouteOrder);
    (async () => {
      try {
        const activePlaceStops = tourStops.map((stop) => stop.place!).filter(Boolean);
        const placesToSave =
          orderedPlacesForSave.length > 0 ? orderedPlacesForSave : activePlaceStops;
        if (placesToSave.length === 0) return;

        const nextCurrentStopIndex = placesToSave.findIndex(
          (place) => !(placeProgress[place.id]?.visited && isVerifiedVisit(placeProgress[place.id]))
        );
        const remainingStops = placesToSave.filter(
          (place) => !(placeProgress[place.id]?.visited && isVerifiedVisit(placeProgress[place.id]))
        );
        const computedStatus = isCompletedTour
          ? 'completed'
          : tourStarted
            ? 'active'
            : isPausedTour
              ? 'paused'
              : 'saved';

        const debugNavigableRoute = allStopsForPersistence.map((stop, i) => ({
          order: i + 1,
          kind: stop.place ? 'place' : 'event',
          stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
        }));
        console.log('[DEBUG] saveUserTour payload routeOrderKey:', routeOrderKey, 'navigableRoute:', debugNavigableRoute, 'persistableIds:', allStopsForPersistence.map(s => s.id));

        const savedId = await saveUserTour({
          tourId: tourIdRef.current,
          userId: user.id,
          userName: user.name || '',
          userEmail: user.email || '',
          route: routeDetails.route,
          title: route.params?.tourName || routeDetails.route.name,
          places: placesToSave,
          events: routeDetails.events,
          placeProgress,
          eventProgress,
          currentStopIndex:
            nextCurrentStopIndex < 0 ? placesToSave.length : nextCurrentStopIndex,
          isEdited,
          status: computedStatus,
          startedAt: startedAt || new Date().toISOString(),
          completedAt: computedStatus === 'completed' ? new Date().toISOString() : null,
          navigableRoute: allStopsForPersistence.map((stop, i) => ({
            order: i + 1,
            kind: stop.place ? 'place' : 'event',
            stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
          })),
          allPlacesAndEvents: buildAllPlacesArray(allStopsForPersistence),
        });

        if (savedId) {
          tourIdRef.current = savedId;
          setTourId(savedId);
          setSavedTourOrder(allStopsForPersistence.map((stop) => stop.id));
          pendingEditSaveRef.current = false;
          lastSavedRouteOrderKeyRef.current = routeOrderKey;
        }
      } catch (error) {
        if (isMissingTourDocumentError(error)) {
          pendingEditSaveRef.current = false;
          setLoadError('This saved tour was removed on another device. Return to My Tours and refresh the list.');
        } else if (__DEV__) {
          console.warn('[TourSave] Could not save tour:', error);
        }
      } finally {
        pendingSaveInProgressRef.current = false;
      }
    })();
  }, [
    optimizedOrder?.key,
    savedTourOrder,
    routeDetails,
    tourStarted,
    user?.id,
    orderedPlacesForSave,
    tourStops,
    placeProgress,
    eventProgress,
    isEdited,
    startedAt,
    tourOrigin,
    orderedNavigableStops,
    visitedStopsInVisitOrder,
    route.params?.tourName,
  ]);

  const buildAllPlacesArray = (orderedStops: TourStop[]) =>
    orderedStops
      .map((stop, index) => {
        if (stop.place) {
          const progress = placeProgress[stop.place.id] || {};
          return {
            place_id: stop.place.id,
            visited: Boolean(progress.visited),
            visitedAt: progress.visitedAt || null,
            pointsEarned: Number(progress.pointsEarned || 0),
            proofImageUri: progress.proofImageUri || null,
            verifiedByGemini: Boolean(progress.verifiedByGemini),
            verifiedByLocation: progress.verifiedByLocation === true,
            verificationConfidence: Number(progress.verificationConfidence || 0),
            addedByUser: Boolean(progress.addedByUser),
            order: index + 1,
          } as any;
        }
        if (stop.event) {
          const progress = eventProgress[stop.event.id] || {};
          return {
            event_id: stop.event.id,
            visited: Boolean(progress.attended),
            visitedAt: progress.visitedAt || null,
            pointsEarned: 0,
            proofImageUri: progress.proofImageUri || null,
            verifiedByGemini: Boolean(progress.verifiedByGemini),
            verifiedByLocation: progress.verifiedByLocation === true,
            verificationConfidence: Number(progress.verificationConfidence || 0),
            addedByUser: false,
            order: index + 1,
          } as any;
        }
        return null;
      })
      .filter(Boolean);

  const lastSavedOptimizedOrderKeyRef = useRef<string | null>(null);
  const lastSavedRouteOrderKeyRef = useRef<string | null>(null);

  useEffect(() => {
    lastSavedOptimizedOrderKeyRef.current = null;
    lastSavedRouteOrderKeyRef.current = null;
  }, [tourId]);

  useEffect(() => {
    if (!routeDetails || !user?.id) return;
    if (pendingSaveInProgressRef.current) return;

    // Compare like with like: the saved key includes visited stops too.
    // Comparing only pending stops made every GPS render look like an edit
    // after the first visit and repeatedly wrote the same tour to Firestore.
    const routeOrderKey = allStopsForPersistence.map((stop) => stop.id).join(',');
    if (!routeOrderKey) return;
    if (routeOrderKey === lastSavedRouteOrderKeyRef.current) return;

    pendingEditSaveRef.current = true;
  }, [
    allStopsForPersistence,
    routeDetails,
    tourStarted,
    isPausedTour,
    user?.id,
  ]);

  // Persist to Firestore after tourStops updates from AddLocations
  useEffect(() => {
    if (!pendingEditSaveRef.current || !routeDetails || !user?.id) return;
    if (pendingSaveInProgressRef.current) return;
    pendingEditSaveRef.current = false;
    pendingSaveInProgressRef.current = true;

    const placesToSave =
      orderedPlacesForSave.length > 0
        ? orderedPlacesForSave
        : tourStops.map((s) => s.place!).filter(Boolean);
    if (placesToSave.length === 0) {
      pendingSaveInProgressRef.current = false;
      return;
    }

    const routeOrderKey = allStopsForPersistence.map((stop) => stop.id).join(',');

    const debugNavigableRoute = allStopsForPersistence.map((stop, i) => ({
      order: i + 1,
      kind: stop.place ? 'place' : 'event',
      stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
    }));
    console.log('[DEBUG] saveUserTour (tourStops update) navigableRoute:', debugNavigableRoute, 'persistableIds:', allStopsForPersistence.map(s => s.id));

    saveUserTour({
      tourId,
      userId: user.id,
      userName: user.name || '',
      userEmail: user.email || '',
      route: routeDetails.route,
      title: route.params?.tourName || routeDetails.route.name,
      places: placesToSave,
      events: routeDetails.events,
      placeProgress,
      eventProgress,
      currentStopIndex: 0,
      isEdited: true,
      status: isCompletedTour
        ? 'completed'
        : isPausedTour
          ? 'paused'
          : tourStarted
            ? 'active'
            : 'saved',
      startedAt: startedAt || new Date().toISOString(),
      completedAt: null,
      navigableRoute: allStopsForPersistence.map((stop, i) => ({
        order: i + 1,
        kind: stop.place ? 'place' : 'event',
        stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
      })),
      allPlacesAndEvents: buildAllPlacesArray(allStopsForPersistence),
    })
      .then((savedId) => {
        lastSavedRouteOrderKeyRef.current = routeOrderKey;
        tourIdRef.current = savedId;
        if (savedId !== tourId) setTourId(savedId);
      })
      .catch((error) => {
        if (isMissingTourDocumentError(error)) {
          pendingEditSaveRef.current = false;
          setLoadError('This saved tour was removed on another device. Return to My Tours and refresh the list.');
        } else {
          pendingEditSaveRef.current = true;
          if (__DEV__) console.warn('[TourSave] Could not save tour:', error);
        }
      })
      .finally(() => {
        pendingSaveInProgressRef.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourStops, orderedPlacesForSave]);

  // Keep Firebase all_places order aligned with the optimized map route.
  useEffect(() => {
    if (
      (!tourStarted && !isPausedTour) ||
      !optimizedOrder ||
      !tourId ||
      !routeDetails ||
      !user?.id
    ) {
      return;
    }
    const persistedSequenceKey = allStopsForPersistence
      .map((stop) => stop.id)
      .join(',');
    if (!persistedSequenceKey) {
      return;
    }
    // GPS movement can produce a new optimization request whose resulting
    // order is unchanged. Only write to Firebase when the actual stop
    // sequence changes.
    if (lastSavedOptimizedOrderKeyRef.current === persistedSequenceKey) {
      return;
    }
    if (orderedPlacesForSave.length < 2) {
      return;
    }

    lastSavedOptimizedOrderKeyRef.current = persistedSequenceKey;
    const nextCurrentStopIndex = orderedPlacesForSave.findIndex(
      (place) => !placeProgress[place.id]?.visited
    );

    const debugNavigableRoute = allStopsForPersistence.map((stop, i) => ({
      order: i + 1,
      kind: stop.place ? 'place' : 'event',
      stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
    }));
    console.log('[DEBUG] saveUserTour (optimizedOrder) navigableRoute:', debugNavigableRoute, 'allStopsForPersistenceIds:', allStopsForPersistence.map(p => p.id));

    saveUserTour({
      tourId,
      userId: user.id,
      userName: user.name || '',
      userEmail: user.email || '',
      route: routeDetails.route,
      title: route.params?.tourName || routeDetails.route.name,
      places: orderedPlacesForSave,
      events: routeDetails.events,
      placeProgress,
      eventProgress,
      currentStopIndex:
        nextCurrentStopIndex < 0 ? orderedPlacesForSave.length : nextCurrentStopIndex,
      isEdited,
      status: isCompletedTour
        ? 'completed'
        : isPausedTour
          ? 'paused'
          : tourStarted
            ? 'active'
            : 'saved',
      startedAt: startedAt || new Date().toISOString(),
      completedAt: isCompletedTour ? new Date().toISOString() : null,
      navigableRoute: allStopsForPersistence.map((stop, i) => ({
        order: i + 1,
        kind: stop.place ? 'place' : 'event',
        stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
      })),
      allPlacesAndEvents: buildAllPlacesArray(allStopsForPersistence),
    })
      .then(() => {
        lastSavedRouteOrderKeyRef.current = persistedSequenceKey;
        setSavedTourOrder(allStopsForPersistence.map((stop) => stop.id));
      })
      .catch(() => {
        // Allow the same sequence to retry after a temporary network failure.
        if (lastSavedOptimizedOrderKeyRef.current === persistedSequenceKey) {
          lastSavedOptimizedOrderKeyRef.current = null;
        }
      });
  }, [
    allStopsForPersistence,
    isCompletedTour,
    isEdited,
    isPausedTour,
    optimizedOrder?.key,
    orderedPlacesForSave,
    route.params?.tourName,
    routeDetails,
    startedAt,
    tourId,
    tourStarted,
    user?.email,
    user?.id,
    user?.name,
  ]);

  const routeAnchor = useMemo<[number, number] | null>(() => {
    return (
      currentLocation ||
      visitedStopsInVisitOrder[visitedStopsInVisitOrder.length - 1]?.coordinate ||
      null
    );
  }, [currentLocation, visitedStopsInVisitOrder]);

  const orderedRemainingStops = useMemo(
    () => orderedNavigableStops.filter((stop) => !isStopComplete(stop)),
    [isStopComplete, orderedNavigableStops]
  );

  // The active "next" stop is the first unvisited stop in the optimized
  // tour order — NOT the straight-line closest one. Straight-line distance
  // misleads in dense cities (e.g. Mall Road appears closer than Urdu Bazar
  // in km even though Urdu Bazar lies along the actual driving route).
  const nearestPendingStop = useMemo<TourStop | null>(() => {
    if (tourStarted && !optimizedOrder && !orderingAnchor) {
      return null;
    }
    return orderedRemainingStops[0] || null;
  }, [optimizedOrder, orderingAnchor, orderedRemainingStops, tourStarted]);

  // Keep the native background geofence focused on the current next stop.
  // This does not change verification; it only enables an arrival reminder.
  useEffect(() => {
    if (!tourStarted || !nearestPendingStop) {
      clearTourNotificationDestination();
      return;
    }

    setTourNotificationDestination({
      id: nearestPendingStop.id,
      latitude: nearestPendingStop.coordinate[1],
      longitude: nearestPendingStop.coordinate[0],
      title: nearestPendingStop.title,
    });
  }, [nearestPendingStop, tourStarted]);

  const selectedStopIsNearestPending = useMemo(() => {
    if (!selectedStop || isStopComplete(selectedStop)) {
      return false;
    }

    if (!nearestPendingStop) {
      return true;
    }

    return (
      nearestPendingStop.id === selectedStop.id ||
      distanceMetersBetween(nearestPendingStop.coordinate, selectedStop.coordinate) <=
      NEAREST_STOP_TOLERANCE_METERS
    );
  }, [isStopComplete, nearestPendingStop, selectedStop]);

  const destinationNotificationStopRef = useRef<string | null>(null);
  useEffect(() => {
    if (!tourStarted || !nearestPendingStop || !currentLocation) {
      destinationNotificationStopRef.current = null;
      return;
    }

    const distance = distanceMetersBetween(currentLocation, nearestPendingStop.coordinate);
    if (Platform.OS === 'android') {
      if (distance > VISIT_DISTANCE_THRESHOLD_METERS) return;

      // The native service covers background movement. Feed it the screen's
      // fresh GPS fixes too, since Android can delay a service callback while
      // the user stands still. Both paths share one native entered flag.
      const arrivalFix = [lastAcceptedLocationFixRef.current, lastMapLocationFixRef.current]
        .sort((left, right) => (right?.timestamp ?? 0) - (left?.timestamp ?? 0))
        .find((fix) => fix &&
          Date.now() - fix.timestamp <= MAX_INITIAL_FIX_AGE_MS &&
          fix.accuracy <= MAX_ACCEPTED_GPS_ACCURACY_METERS &&
          distanceMetersBetween(fix.coordinate, currentLocation) <= 5);
      if (arrivalFix) {
        checkTourNotificationProximity(arrivalFix);
      }
      return;
    }

    if (Platform.OS !== 'ios') return;
    if (distance <= VISIT_DISTANCE_THRESHOLD_METERS &&
      destinationNotificationStopRef.current !== nearestPendingStop.id) {
      destinationNotificationStopRef.current = nearestPendingStop.id;
      showDestinationReadyNotification(nearestPendingStop.title);
      void recordInboxNotification(user?.id, {
        id: `arrival:${tourIdRef.current || routeId}:${nearestPendingStop.id}`,
        title: 'You can verify your visit',
        body: `${nearestPendingStop.title} is within 100 meters. You can scan and verify it now.`,
      });
    } else if (
      distance > VISIT_DISTANCE_THRESHOLD_METERS + 30 &&
      destinationNotificationStopRef.current === nearestPendingStop.id
    ) {
      destinationNotificationStopRef.current = null;
    }
  }, [currentLocation, nearestPendingStop, routeId, tourStarted, user?.id]);

  const missedStopRef = useRef({ stopId: '', inside: false, lastFixAt: 0, outsideFixes: 0 });
  useEffect(() => {
    const stopId = tourStarted ? nearestPendingStop?.id || '' : '';
    if (missedStopRef.current.stopId !== stopId) {
      missedStopRef.current = { stopId, inside: false, lastFixAt: 0, outsideFixes: 0 };
    }
    if (!stopId || !nearestPendingStop || !currentLocation) return;

    const fix = lastAcceptedLocationFixRef.current;
    if (!fix || Date.now() - fix.timestamp > MAX_INITIAL_FIX_AGE_MS ||
      distanceMetersBetween(fix.coordinate, currentLocation) > 5) return;
    const distance = distanceMetersBetween(fix.coordinate, nearestPendingStop.coordinate);
    const result = updateVisitBoundary(
      missedStopRef.current, distance, fix.accuracy, fix.timestamp, scanVisible,
    );
    missedStopRef.current = { stopId, ...result.state };
    if (!result.exited) return;

    const title = 'Visit still pending';
    const message = `${nearestPendingStop.title} still needs a photo. Return within 100 meters to verify your visit.`;
    showInfo(title, message);
    void showMissedStopNotification(title, message);
    void recordInboxNotification(user?.id, {
      id: `missed:${tourIdRef.current || routeId}:${stopId}`,
      title,
      body: message,
    });
  }, [currentLocation, nearestPendingStop, routeId, scanVisible, tourStarted, user?.id]);

  // Continuous GPS tracking — runs while the screen is mounted.
  useEffect(() => {
    let cancelled = false;

    if (watchIdRef.current !== null) {
      Geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    (async () => {
      if (!(await requestLocationPermission()) || cancelled) return;

      watchIdRef.current = Geolocation.watchPosition(
        (position) => {
          if (!isFreshGpsPosition(position)) {
            return;
          }
          const accuracy = Number(position.coords.accuracy);
          if (
            !Number.isFinite(position.coords.longitude) ||
            !Number.isFinite(position.coords.latitude) ||
            (Number.isFinite(accuracy) && accuracy > MAX_ACCEPTED_GPS_ACCURACY_METERS)
          ) {
            return;
          }

          // Android can deliver one final queued watcher callback immediately
          // after its master location switch is disabled. Never restore that
          // stale point over the GPS-off state detected by the native module.
          if (nativeLocationDisabledRef.current) {
            return;
          }

          const next: [number, number] = [
            position.coords.longitude,
            position.coords.latitude,
          ];
          const speed = position.coords.speed;
          if (!applyLiveLocationFix(next, {
            accuracy,
            timestamp: Number(position.timestamp),
            speed: speed ?? undefined,
            heading: position.coords.heading ?? undefined,
          })) {
            return;
          }
          locationBlockedOnEntryRef.current = false;
          locationUnavailableErrorsRef.current = 0;
          setLocationUnavailable(false);
        },
        (error) => {
          if (Number(error?.code) === 1) {
            setLocationStatusChecked(true);
            setLocationUnavailable(true);
            return;
          }
          // Android can emit POSITION_UNAVAILABLE during a normal cold-GPS
          // fix. Do not pause on one transient callback; require repeated
          // failures while the tour is active before treating it as disabled.
          if (Number(error?.code) === 2) {
            locationUnavailableErrorsRef.current += 1;
            if (locationUnavailableErrorsRef.current >= 3) {
              setLocationUnavailable(true);
            }
          }
        },
        {
          enableHighAccuracy: true,
          distanceFilter: 1,
          maximumAge: 0,
          timeout: 15000,
          interval: 1000,
          fastestInterval: 500,
        }
      );
    })();

    return () => {
      cancelled = true;
      if (watchIdRef.current !== null) {
        Geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [applyLiveLocationFix]);

  useEffect(() => {
    if (!currentLocation || !tourStarted) return;
    const movement = trustedMovementHeadingRef.current;
    if (movement && Date.now() - movement.timestamp <= 8_000) {
      updateNavigationHeading(movement.heading);
      return;
    }
    const road = roadSegmentsRef.current[0];
    if (renderedRouteStopsKeyRef.current === latestRouteStopsKeyRef.current &&
      isRenderableRouteSegment(road) &&
      snapLocationToRoad(currentLocation, road, currentLocationAccuracyRef.current)) {
      const routeHeading = bearingAlongPolyline(currentLocation, road);
      if (routeHeading !== null) updateNavigationHeading(routeHeading);
    }
  }, [currentLocation, routeGeometryVersion, tourStarted, updateNavigationHeading]);

  // Lock in the tour's GPS origin as soon as the tour is running and we
  // have a GPS fix. The origin anchors the Mapbox Optimization API call
  // for the entire tour lifetime (persisted to Firestore for restart).
  useEffect(() => {
    if (!tourStarted) return;
    if (tourOrigin) return;
    if (!currentLocation) return;
    setTourOrigin(currentLocation);
  }, [tourStarted, tourOrigin, currentLocation]);

  useEffect(() => {
    if (
      !tourStarted ||
      !tourOrigin ||
      tourOriginAccessSegment !== null ||
      !isRenderableRouteSegment(roadSegments[0])
    ) return;

    const projection = projectPointOnPolyline(tourOrigin, roadSegments[0]);
    const accessDistance = distanceMetersBetween(tourOrigin, projection.point);
    setTourStartRoadSegment(roadSegments[0]);
    setTourOriginAccessSegment(
      accessDistance >= NAVIGATION_ACCESS_CONNECTOR_MIN_METERS
        ? [tourOrigin, projection.point]
        : [],
    );
  }, [roadSegments, tourOrigin, tourOriginAccessSegment, tourStarted]);

  useEffect(() => {
    if (!tourStarted || !currentLocation) return;
    setActualTravelledCoordinates((existing) =>
      existing.length > 0 ? existing : [currentLocation],
    );
  }, [currentLocation, tourStarted]);

  const pendingNavigableStops = useMemo(
    () =>
      (tourStarted || hasVisitedProgress) && orderedRemainingStops.length > 0
        ? orderedRemainingStops
        : orderedPlaceStops,
    [hasVisitedProgress, orderedPlaceStops, orderedRemainingStops, tourStarted]
  );

  const pendingRouteStopsKey = useMemo(
    () => pendingNavigableStops.map((stop) => stop.id).join(','),
    [pendingNavigableStops]
  );

  const snapToActiveRoad = useCallback((location: Coord) => {
    if (!tourStarted || !pendingRouteStopsKey || renderedRouteStopsKey !== pendingRouteStopsKey) {
      return null;
    }
    const activeRoad = roadSegments[0];
    if (!isRenderableRouteSegment(activeRoad)) return null;
    const movement = trustedMovementHeadingRef.current;
    const course = movement && Date.now() - movement.timestamp <= 8_000 &&
      distanceMetersBetween(movement.coordinate, location) <= 8
      ? movement.heading
      : null;
    if (isCrossingRoad(location, activeRoad, course)) return null;
    return snapLocationToRoad(location, activeRoad, currentLocationAccuracyRef.current);
  }, [pendingRouteStopsKey, renderedRouteStopsKey, roadSegments, tourStarted]);

  const snappedUserLocation = useMemo(
    () => currentLocation && snapToActiveRoad(currentLocation),
    [currentLocation, snapToActiveRoad],
  );
  const followLocation = snappedUserLocation || currentLocation;
  const cameraHeading = useMemo(() => {
    const activeRoad = roadSegments[0];
    if (!snappedUserLocation || !isRenderableRouteSegment(activeRoad)) return userHeading;
    const routeHeading = bearingAlongPolyline(snappedUserLocation, activeRoad, 30);
    // Look into a nearby bend while the route agrees with the live course.
    // A sharp disagreement at a junction leaves the camera on the GPS course.
    return routeHeading !== null && headingDifferenceDegrees(userHeading, routeHeading) <= 60
      ? smoothHeading(userHeading, routeHeading, 0.4)
      : userHeading;
  }, [roadSegments, snappedUserLocation, userHeading]);

  const summaryBottom = summaryHeight ||
    (compactNavigation ? 112 : NAVIGATION_SUMMARY_HEIGHT) + safeAreaInsets.bottom;
  const bannerTop = nearestPendingStop && currentLocation
    ? bannerBottom || (compactNavigation ? 78 : NAVIGATION_BANNER_SAFE_HEIGHT)
    : 0;
  const navigationCameraPadding = useMemo(() => getNavigationCameraPadding(
    mapSize.height || window.height, bannerTop, summaryBottom, safeAreaInsets.left, safeAreaInsets.right,
  ), [bannerTop, mapSize.height, safeAreaInsets.left, safeAreaInsets.right, summaryBottom, window.height]);
  const lastFollowCameraRef = useRef<{
    coordinate: Coord;
    heading: number;
    pitch: number;
    padding: typeof navigationCameraPadding;
    recenterRequest: number;
  } | null>(null);
  useEffect(() => {
    const camera = cameraRef.current;
    if (!camera || !isFocused || !mapReady || !nativeMapReady || !tourStarted ||
      followMode !== 'follow' || !followLocation) {
      lastFollowCameraRef.current = null;
      return;
    }
    const pitch = compactNavigation ? 28 : NAVIGATION_CAMERA_PITCH;
    const previous = lastFollowCameraRef.current;
    const shouldRecenter = !previous || previous.recenterRequest !== recenterRequest;
    if (
      !shouldRecenter && previous.pitch === pitch && previous.padding === navigationCameraPadding &&
      distanceMetersBetween(previous.coordinate, followLocation) < 1.5 &&
      headingDifferenceDegrees(previous.heading, cameraHeading) < 3
    ) return;

    lastFollowCameraRef.current = {
      coordinate: followLocation, heading: cameraHeading, pitch,
      padding: navigationCameraPadding, recenterRequest,
    };
    camera.setCamera({
      centerCoordinate: followLocation,
      zoomLevel: NAVIGATION_FOLLOW_ZOOM,
      heading: cameraHeading,
      pitch,
      padding: navigationCameraPadding,
      animationDuration: shouldRecenter ? 300 : 160,
      animationMode: shouldRecenter ? 'easeTo' : 'linearTo',
    });
  }, [
    cameraHeading, compactNavigation, followLocation, followMode, isFocused, mapReady, nativeMapReady,
    navigationCameraPadding, recenterRequest, tourStarted,
  ]);

  // On next-stop transition, briefly frame both user and the new pending stop
  // before resuming follow mode.
  const previousPendingStopIdRef = useRef<string | null>(null);
  useEffect(() => {
    // Active navigation owns the camera continuously; do not replace it with
    // an overview whenever the next stop changes.
    if (tourStarted) return;
    const nextId = nearestPendingStop?.id || null;
    const prevId = previousPendingStopIdRef.current;
    previousPendingStopIdRef.current = nextId;

    if (!nextId || !prevId || nextId === prevId) return;
    if (!currentLocation || !nearestPendingStop) return;

    const lngs = [currentLocation[0], nearestPendingStop.coordinate[0]];
    const lats = [currentLocation[1], nearestPendingStop.coordinate[1]];
    const ne: [number, number] = [Math.max(...lngs), Math.max(...lats)];
    const sw: [number, number] = [Math.min(...lngs), Math.min(...lats)];
    cameraRef.current?.fitBounds(ne, sw, [200, 60, 300, 60], 1400);

    const timer = setTimeout(() => setFollowMode('follow'), 1600);
    return () => clearTimeout(timer);
  }, [nearestPendingStop, currentLocation, tourStarted]);

  const introZoomTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (introZoomTimerRef.current) {
      clearTimeout(introZoomTimerRef.current);
      introZoomTimerRef.current = null;
    }
  }, [tourStarted]);

  useEffect(() => {
    // Guard: Don't run if map isn't ready or we don't have location yet
    if (isCompletedTour || tourStarted || !mapReady || !currentLocation || !nearestPendingStop || introPlayedRef.current) {
      return;
    }

    // Two-phase intro:
    // Phase 1 — frame the whole route (user + all remaining stops) so the
    // user sees where they're going. Held for ~2.5s.
    // Phase 2 — zoom in on the user's current location and hand off to
    // follow mode for live navigation.
    const startTimer = setTimeout(() => {
      introPlayedRef.current = true;

      const stopCoords = orderedRemainingStops.map((s) => s.coordinate);
      const allCoords: [number, number][] = [currentLocation, ...stopCoords];
      const lngs = allCoords.map((c) => c[0]);
      const lats = allCoords.map((c) => c[1]);
      const ne: [number, number] = [Math.max(...lngs), Math.max(...lats)];
      const sw: [number, number] = [Math.min(...lngs), Math.min(...lats)];

      cameraRef.current?.fitBounds(ne, sw, [180, 60, 220, 60], 1400);

      // Phase 2 — after the user has seen the full route, zoom in on them.
      introZoomTimerRef.current = setTimeout(() => {
        introZoomTimerRef.current = null;
        if (tourStartedRef.current) return;
        cameraRef.current?.setCamera({
          centerCoordinate: currentLocation,
          zoomLevel: 16,
          heading: 0,
          animationDuration: 1400,
          animationMode: 'flyTo',
        });
      }, 2500);
    }, 500);

    return () => clearTimeout(startTimer);
  }, [currentLocation, isCompletedTour, mapReady, nearestPendingStop, orderedRemainingStops, tourStarted]);
  useEffect(() => {
    if (!cameraRef.current || !mapReady) {
      return;
    }

    // Skip the auto-fit to full-route bounds when the intro sequence is
    // responsible for framing the camera on the next destination. Without
    // this guard, the bounds-fit immediately overrides the intro's zoom.
    if (isCompletedTour || tourStarted || nearestPendingStop) {
      return;
    }

    const allSegmentCoords = [
      ...completedRoadSegments.flat(),
      ...completedAirSegments.flat(),
      ...completedAccessSegments.flat(),
      ...roadSegments.flat(),
      ...airSegments.flat(),
      ...accessSegmentsByLeg.flat(2),
    ];
    const coordinates: [number, number][] =
      allSegmentCoords.length >= 2
        ? allSegmentCoords
        : orderedPlaceStops.map((stop) => stop.coordinate);

    if (coordinates.length === 0) {
      return;
    }

    if (coordinates.length === 1) {
      cameraRef.current.setCamera({
        centerCoordinate: coordinates[0],
        zoomLevel: 13,
        animationDuration: 900,
        animationMode: 'easeTo',
      });
      return;
    }

    const longitudes = coordinates.map((c) => c[0]);
    const latitudes = coordinates.map((c) => c[1]);
    const ne: [number, number] = [Math.max(...longitudes), Math.max(...latitudes)];
    const sw: [number, number] = [Math.min(...longitudes), Math.min(...latitudes)];

    cameraRef.current.fitBounds(ne, sw, [170, 36, 180, 36], 900);
  }, [accessSegmentsByLeg, airSegments, completedAccessSegments, completedAirSegments, completedRoadSegments, isCompletedTour, mapReady, nearestPendingStop, orderedPlaceStops, roadSegments, tourStarted]);

  useEffect(() => {
    setRouteCalculationError(null);
    routeRetryAttemptsRef.current = 0;
    routeRetryExhaustedStopsKeyRef.current = '';
  }, [pendingRouteStopsKey]);

  useEffect(() => {
    const hasCompletedTour = orderedPlaceStops.length > 0 && orderedRemainingStops.length === 0;
    latestRouteStopsKeyRef.current = pendingRouteStopsKey;

    if (hasCompletedTour) {
      routeRequestSequenceRef.current += 1;
      routeRequestInFlightRef.current = null;
      roadSegmentsRef.current = [];
      airSegmentsRef.current = [];
      accessSegmentsByLegRef.current = [];
      renderedRouteStopsKeyRef.current = '';
      setRoadSegments([]);
      setAirSegments([]);
      setAccessSegmentsByLeg([]);
      routeLegMetricsRef.current = [];
      setRouteLegMetrics([]);
      setRenderedRouteStopsKey('');
      return;
    }

    // Keep the last valid Mapbox road geometry visible while GPS is disabled.
    // Once location returns this effect reruns with a fresh origin and swaps
    // in the updated by-road route.
    if (
      locationUnavailable ||
      pausedByLocationRef.current ||
      locationBlockedOnEntryRef.current
    ) {
      return;
    }

    // Never build an active-tour route from the stop list alone. On a fresh
    // install Android may still be resolving the first GPS fix; waiting here
    // prevents the route from being anchored to a stale/default location.
    if ((tourStarted || hasVisitedProgress) && !currentLocation) {
      return;
    }

    const routeStartCoordinate =
      ((tourStarted || hasVisitedProgress) ? routeAnchor : currentLocation) || null;

    const lineStops = [
      ...(routeStartCoordinate ? [routeStartCoordinate] : []),
      ...pendingNavigableStops.map((stop) => stop.coordinate),
    ];

    if (lineStops.length < 2) {
      routeRequestSequenceRef.current += 1;
      routeRequestInFlightRef.current = null;
      roadSegmentsRef.current = [];
      airSegmentsRef.current = [];
      accessSegmentsByLegRef.current = [];
      routeLegMetricsRef.current = [];
      renderedRouteStopsKeyRef.current = '';
      setRoadSegments([]);
      setAirSegments([]);
      setAccessSegmentsByLeg([]);
      routeLegMetricsRef.current = [];
      setRouteLegMetrics([]);
      setRenderedRouteStopsKey('');
      return;
    }

    const isNavigatedRoute = tourStarted || hasVisitedProgress;
    const expectedLegCount = lineStops.length - 1;
    const currentRoadSegments = roadSegmentsRef.current;
    const currentAirSegments = airSegmentsRef.current;
    const currentAccessByLeg = accessSegmentsByLegRef.current;
    const currentMetrics = routeLegMetricsRef.current;
    const hasDisplayedRoute =
      currentRoadSegments.some(isRenderableRouteSegment) ||
      currentAirSegments.some(isRenderableRouteSegment);
    const routeMatchesCurrentStops =
      renderedRouteStopsKeyRef.current === pendingRouteStopsKey;
    const hasCompleteRoute =
      routeMatchesCurrentStops &&
      currentRoadSegments.length === expectedLegCount &&
      Array.from({ length: expectedLegCount }, (_, index) =>
        isRenderableRouteSegment(currentRoadSegments[index]) ||
        isRenderableRouteSegment(currentAirSegments[index])
      ).every(Boolean);

    // Progress along the selected road is rendered locally for every GPS
    // update. Only ask Mapbox for a new active leg when GPS has genuinely
    // moved away from that road, so the UI is immediate without flooding the
    // Directions API while the user follows the suggested route.
    const activeRoadSegment =
      routeMatchesCurrentStops && isRenderableRouteSegment(currentRoadSegments[0])
        ? currentRoadSegments[0]
        : null;
    // A flight leg is a straight line from where GPS was when it was built
    // (for example a stale first fix thousands of km away). Measure from its
    // start so it is rebuilt from the live position once the user moves.
    const activeAirSegment =
      routeMatchesCurrentStops &&
      !activeRoadSegment &&
      isRenderableRouteSegment(currentAirSegments[0])
        ? currentAirSegments[0]
        : null;
    const activeLegSegment = activeRoadSegment || activeAirSegment;
    const activeRoadProjection =
      tourStarted && currentLocation && activeRoadSegment
        ? projectPointOnPolyline(currentLocation, activeRoadSegment)
        : null;
    const offRouteDistance =
      currentLocation && activeRoadProjection
        ? distanceMetersBetween(currentLocation, activeRoadProjection.point)
        : tourStarted && currentLocation && activeAirSegment
          ? distanceMetersBetween(currentLocation, activeAirSegment[0])
          : 0;
    const accuracyAwareRerouteDistance = Math.max(
      MIN_OFF_ROUTE_REROUTE_DISTANCE_METERS,
      currentLocationAccuracyRef.current * 1.25,
    );
    const activeProgressMeters =
      activeRoadSegment && activeRoadProjection
        ? polylineDistanceMeters(
          splitPolylineAt(activeRoadSegment, activeRoadProjection).completed
        )
        : 0;
    const activeProgressKey = `${renderedRouteStopsKeyRef.current}:${routeGeometryVersion}`;
    const storedProgressMeters =
      activeTravelledRouteKeyRef.current === activeProgressKey &&
      isRenderableRouteSegment(activeTravelledRoadSegmentRef.current)
        ? polylineDistanceMeters(activeTravelledRoadSegmentRef.current)
        : 0;
    const hasBacktrackedOnActiveRoad =
      Boolean(activeRoadProjection) &&
      offRouteDistance < accuracyAwareRerouteDistance &&
      storedProgressMeters - activeProgressMeters >= BACKTRACK_REROUTE_DISTANCE_METERS;
    const trustedMovement = trustedMovementHeadingRef.current;
    const trustedMovementIsCurrent = Boolean(
      trustedMovement &&
      currentLocation &&
      Date.now() - trustedMovement.timestamp <= 8_000 &&
      distanceMetersBetween(trustedMovement.coordinate, currentLocation) <=
        Math.max(8, currentLocationAccuracyRef.current)
    );
    const activeRouteHeading =
      currentLocation && activeRoadSegment
        ? bearingAlongPolyline(currentLocation, activeRoadSegment, 12)
        : null;
    const hasWrongDirectionFix = Boolean(
      trustedMovementIsCurrent &&
      trustedMovement &&
      activeRouteHeading !== null &&
      currentLocationAccuracyRef.current <= 25 &&
      headingDifferenceDegrees(trustedMovement.heading, activeRouteHeading) >=
        WRONG_DIRECTION_REROUTE_DEGREES
    );
    const crossingRoad = Boolean(
      currentLocation && activeRoadSegment && trustedMovementIsCurrent && trustedMovement &&
      currentLocationAccuracyRef.current <= 30 &&
      isCrossingRoad(currentLocation, activeRoadSegment, trustedMovement.heading) &&
      offRouteDistance >= Math.max(7, currentLocationAccuracyRef.current * 0.6)
    );
    const latestNavigationFix = lastAcceptedLocationFixRef.current;
    const hasOffRouteFix =
      latestNavigationFix &&
      Date.now() - latestNavigationFix.timestamp <= MAX_INITIAL_FIX_AGE_MS &&
      tourStarted &&
      Boolean(activeLegSegment) &&
      (!activeRoadSegment || currentLocationAccuracyRef.current <= 45) &&
      (offRouteDistance >= accuracyAwareRerouteDistance || crossingRoad ||
        (hasBacktrackedOnActiveRoad && hasWrongDirectionFix));

    const evidence = trackOffRouteEvidence(
      offRouteEvidenceRef.current,
      activeProgressKey,
      hasOffRouteFix ? currentLocation : null,
      latestNavigationFix?.timestamp ?? 0,
    );
    offRouteEvidenceRef.current = evidence;
    const needsOffRouteRefresh =
      (evidence?.count ?? 0) >= OFF_ROUTE_REROUTE_CONFIRMATION_COUNT;

    if (hasCompleteRoute && !needsOffRouteRefresh) {
      return;
    }

    // After bounded automatic retries, wait for an explicit Retry tap. GPS
    // updates otherwise restart the same failed future legs indefinitely.
    if (
      routeRetryExhaustedStopsKeyRef.current === pendingRouteStopsKey &&
      !needsOffRouteRefresh
    ) {
      return;
    }

    const inFlight = routeRequestInFlightRef.current;
    // A tour can receive a better native GPS fix while its initial/full
    // Directions request is still loading. That request is anchored to the
    // old fix and must not be allowed to eventually commit a red leg behind
    // the user. Supersede it from the current GPS position immediately.
    const hasMovedSinceFullRequest = Boolean(
      isNavigatedRoute &&
      inFlight?.kind === 'full' &&
      inFlight.origin &&
      currentLocation &&
      // Once the first (active) leg has rendered, let the same full request
      // finish its remaining legs. Cancelling it on every GPS movement meant
      // only the first red leg ever appeared and the light-red future legs
      // never got a chance to commit.
      !isRenderableRouteSegment(currentRoadSegments[0]) &&
      !isRenderableRouteSegment(currentAirSegments[0]) &&
      distanceMetersBetween(inFlight.origin, currentLocation) >= 30
    );
    // Replace an in-flight active reroute only when the user has materially
    // moved or turned again. That keeps normal cellular requests stable but
    // never leaves someone in a parallel gali following a route from behind.
    const canSupersedeActiveInFlight = Boolean(
      needsOffRouteRefresh &&
      activeLegSegment &&
      (
        inFlight?.kind === 'full' ||
        (
          inFlight?.kind === 'active' &&
          (
            Boolean(
              inFlight.origin &&
              currentLocation &&
              distanceMetersBetween(inFlight.origin, currentLocation) >= 55
            ) ||
            Boolean(
              inFlight.heading !== null &&
              trustedMovementIsCurrent &&
              trustedMovement &&
              headingDifferenceDegrees(inFlight.heading, trustedMovement.heading) >= 60
            )
          )
        )
      )
    );
    const canSupersedeInFlight =
      hasMovedSinceFullRequest || canSupersedeActiveInFlight;
    if (
      inFlight?.stopsKey === pendingRouteStopsKey &&
      !canSupersedeInFlight
    ) {
      return;
    }

    const now = Date.now();
    const elapsedSinceRequest = now - lastRouteRequestAtRef.current;
    if (
      lastRouteRequestStopsKeyRef.current === pendingRouteStopsKey &&
      elapsedSinceRequest < LIVE_ROUTE_REFRESH_MIN_INTERVAL_MS &&
      !needsOffRouteRefresh
    ) {
      if (!routeRetryTimerRef.current) {
        routeRetryTimerRef.current = setTimeout(() => {
          routeRetryTimerRef.current = null;
          if (routeScreenMountedRef.current) {
            setRouteRetryNonce((value) => value + 1);
          }
        }, LIVE_ROUTE_REFRESH_MIN_INTERVAL_MS - elapsedSinceRequest);
      }
      return;
    }

    if (routeRetryTimerRef.current) {
      clearTimeout(routeRetryTimerRef.current);
      routeRetryTimerRef.current = null;
    }

    const requestId = routeRequestSequenceRef.current + 1;
    const requestOrigin = routeStartCoordinate
      ? ([...routeStartCoordinate] as Coord)
      : null;
    const requestMovementHeading =
      trustedMovementIsCurrent && trustedMovement
        ? trustedMovement.heading
        : null;
    const requestOriginRadius = requestMovementHeading !== null
      ? Math.max(15, Math.min(50, currentLocationAccuracyRef.current * 2))
      : null;
    routeRequestSequenceRef.current = requestId;
    routeRequestInFlightRef.current = {
      id: requestId,
      stopsKey: pendingRouteStopsKey,
      kind:
        needsOffRouteRefresh && Boolean(activeLegSegment)
          ? 'active'
          : 'full',
      origin: requestOrigin,
      heading: requestMovementHeading,
    };
    lastRouteRequestAtRef.current = now;
    lastRouteRequestStopsKeyRef.current = pendingRouteStopsKey;
    const scheduleRetry = (delay?: number, countFailure = true): boolean => {
      if (countFailure && routeRetryAttemptsRef.current >= MAX_AUTOMATIC_ROUTE_RETRIES) {
        routeRetryExhaustedStopsKeyRef.current = pendingRouteStopsKey;
        return false;
      }
      if (countFailure) routeRetryAttemptsRef.current += 1;
      if (routeRetryTimerRef.current) {
        clearTimeout(routeRetryTimerRef.current);
      }
      const retryDelay = delay ?? ROUTE_RETRY_DELAY_MS *
        2 ** Math.max(0, routeRetryAttemptsRef.current - 1);
      routeRetryTimerRef.current = setTimeout(() => {
        routeRetryTimerRef.current = null;
        if (routeScreenMountedRef.current) {
          setRouteRetryNonce((value) => value + 1);
        }
      }, retryDelay);
      return true;
    };

    const requestIsCurrent = () =>
      routeScreenMountedRef.current &&
      routeRequestSequenceRef.current === requestId &&
      latestRouteStopsKeyRef.current === pendingRouteStopsKey;

    const commitRoute = (
      nextRoad: [number, number][][],
      nextAir: [number, number][][] = [],
      nextMetrics: RouteLegMetric[] = [],
      nextAccessByLeg: Coord[][][] = [],
    ) => {
      if (!requestIsCurrent()) return false;

      const hasActiveRoad = isRenderableRouteSegment(nextRoad[0]);
      const hasActiveAir = isRenderableRouteSegment(nextAir[0]);
      const hasAnyRoad = nextRoad.some(isRenderableRouteSegment);
      const hasAnyAir = nextAir.some(isRenderableRouteSegment);
      const usableRoute = isNavigatedRoute
        ? hasActiveRoad || hasActiveAir
        : hasAnyRoad || hasAnyAir;
      if (!usableRoute) return false;

      // A new optimisation can select a different nearest stop while the
      // tour is already moving. Preserve the old active road before its
      // geometry is replaced, otherwise the grey history appears to begin at
      // the moment the destination changed instead of at the tour start.
      if (
        tourStarted &&
        isNavigatedRoute &&
        (needsOffRouteRefresh || !routeMatchesCurrentStops) &&
        (isRenderableRouteSegment(roadSegmentsRef.current[0]) ||
          isRenderableRouteSegment(airSegmentsRef.current[0]))
      ) {
        preserveActiveRoadProgressBeforeReroute();
      }

      // Commit geometry and its stop-key atomically. Navigation calculations
      // use this key only after the replacement matches the current stop
      // sequence; the renderer may keep the previous geometry visible while
      // this new route is still loading.
      roadSegmentsRef.current = nextRoad;
      airSegmentsRef.current = nextAir;
      accessSegmentsByLegRef.current = nextAccessByLeg;
      routeLegMetricsRef.current = nextMetrics;
      renderedRouteStopsKeyRef.current = pendingRouteStopsKey;
      activeTravelledRoadSegmentRef.current = [];
      activeTravelledRouteKeyRef.current = '';
      setRoadSegments(nextRoad);
      setAirSegments(nextAir);
      setAccessSegmentsByLeg(nextAccessByLeg);
      setRouteLegMetrics(nextMetrics);
      setRenderedRouteStopsKey(pendingRouteStopsKey);
      setActiveTravelledRoadSegment([]);
      setRouteGeometryVersion((value) => value + 1);
      return true;
    };

    const fetchRoadRoute = async () => {
      try {
        let nextRoad: [number, number][][];
        let nextAir: [number, number][][] = [];
        let nextMetrics: RouteLegMetric[] = [];
        let nextAccessByLeg: Coord[][][] = [];

        // When only the live origin has changed, refresh just the user-to-next
        // stop leg. Future stop-to-stop legs are still valid and remain on
        // screen while this request is in flight.
        if (
          needsOffRouteRefresh &&
          isNavigatedRoute &&
          Boolean(activeLegSegment) &&
          routeStartCoordinate &&
          pendingNavigableStops[0]
        ) {
          // Keep the actual travelled portion from the original tour start
          // visible before swapping in a genuinely rerouted active leg.
          preserveActiveRoadProgressBeforeReroute();
          const activeLeg = await fetchRouteSegment(
            routeStartCoordinate,
            pendingNavigableStops[0].coordinate,
            {
              originBearing: requestMovementHeading,
              originRadiusMeters: requestOriginRadius,
            },
          );
          if (
            !isRenderableRouteSegment(activeLeg.road) &&
            !isRenderableRouteSegment(activeLeg.air)
          ) {
            if (requestIsCurrent()) {
              if (!scheduleRetry()) {
                setRouteCalculationError({
                  stopsKey: pendingRouteStopsKey,
                  message: 'Unable to calculate the road route. Please retry.',
                });
              }
            }
            return;
          }
          const liveLocationAfterRequest = currentLocationRef.current;
          const returnedActiveSegment = isRenderableRouteSegment(activeLeg.road)
            ? activeLeg.road
            : isRenderableRouteSegment(activeLeg.air)
              ? activeLeg.air
              : null;
          if (
            requestOrigin &&
            liveLocationAfterRequest &&
            returnedActiveSegment &&
            distanceMetersBetween(requestOrigin, liveLocationAfterRequest) >= 10
          ) {
            // Validate only the route portion immediately ahead of the
            // request origin. Projecting onto the whole route can falsely
            // accept a stale result where a later loop passes near the user.
            const returnedRoutePrefix = takePolylinePrefix(
              returnedActiveSegment,
              Math.max(150, distanceMetersBetween(requestOrigin, liveLocationAfterRequest) * 2),
            );
            const liveProjection = projectPointOnPolyline(
              liveLocationAfterRequest,
              returnedRoutePrefix,
            );
            const liveDistanceFromReturnedRoute = distanceMetersBetween(
              liveLocationAfterRequest,
              liveProjection.point
            );
            if (liveDistanceFromReturnedRoute >= accuracyAwareRerouteDistance) {
              scheduleRetry();
              return;
            }
          }
          nextRoad = [activeLeg.road, ...currentRoadSegments.slice(1)];
          nextAir = [activeLeg.air, ...currentAirSegments.slice(1)];
          nextMetrics = [activeLeg.metric, ...currentMetrics.slice(1)];
          nextAccessByLeg = [activeLeg.accessSegments, ...currentAccessByLeg.slice(1)];
        } else if (isNavigatedRoute) {
          // Start all road calls together, but do not make the active route
          // wait for every future leg. As soon as user -> next stop resolves,
          // render it and let the remaining legs finish in the background.
          const segmentRequests = lineStops.slice(0, -1).map((from, index) => {
            const to = lineStops[index + 1] as Coord;
            if (index > 0) {
              return fetchFutureRouteSegment(from as Coord, to);
            }
            if (
              routeMatchesCurrentStops &&
              !needsOffRouteRefresh &&
              (isRenderableRouteSegment(currentRoadSegments[0]) ||
                isRenderableRouteSegment(currentAirSegments[0])) &&
              currentMetrics[0]
            ) {
              return Promise.resolve({
                road: currentRoadSegments[0] || [],
                air: currentAirSegments[0] || [],
                accessSegments: currentAccessByLeg[0] || [],
                metric: currentMetrics[0],
              });
            }
            return fetchRouteSegment(from as Coord, to, {
              originBearing: requestMovementHeading,
              originRadiusMeters: requestOriginRadius,
            });
          });
          const activeLeg = await segmentRequests[0];
          const hasActiveSegment =
            isRenderableRouteSegment(activeLeg.road) ||
            isRenderableRouteSegment(activeLeg.air);
          if (!hasActiveSegment || !requestIsCurrent()) {
            if (requestIsCurrent()) {
              if (!scheduleRetry()) {
                setRouteCalculationError({
                  stopsKey: pendingRouteStopsKey,
                  message: 'Unable to calculate the road route. Please retry.',
                });
              }
            }
            return;
          }

          const provisionalFutureRoad = Array.from(
            { length: Math.max(0, expectedLegCount - 1) },
            (_, index) =>
              routeMatchesCurrentStops
                ? currentRoadSegments[index + 1] || []
                : []
          );
          const provisionalFutureAir = Array.from(
            { length: Math.max(0, expectedLegCount - 1) },
            (_, index) =>
              routeMatchesCurrentStops
                ? currentAirSegments[index + 1] || []
                : []
          );
          const provisionalFutureAccess = Array.from(
            { length: Math.max(0, expectedLegCount - 1) },
            (_, index) => routeMatchesCurrentStops ? currentAccessByLeg[index + 1] || [] : []
          );
          // For a same-sequence refresh, replace the active leg immediately.
          // When optimization changed the stop order, keep the complete old
          // route visible until every leg of the new route is ready, then
          // swap the geometry atomically.
          if (routeMatchesCurrentStops || !hasDisplayedRoute) {
            commitRoute(
              [activeLeg.road, ...provisionalFutureRoad],
              [activeLeg.air, ...provisionalFutureAir],
              [activeLeg.metric, ...currentMetrics.slice(1)],
              [activeLeg.accessSegments, ...provisionalFutureAccess],
            );
          }

          if (expectedLegCount === 1) {
            if (!routeMatchesCurrentStops && hasDisplayedRoute) {
              commitRoute(
                [activeLeg.road],
                [activeLeg.air],
                [activeLeg.metric],
                [activeLeg.accessSegments],
              );
            }
            setRouteCalculationError(null);
            routeRetryAttemptsRef.current = 0;
            routeRetryExhaustedStopsKeyRef.current = '';
            return;
          }

          const futureSegments = await Promise.all(segmentRequests.slice(1));
          nextRoad = [
            activeLeg.road,
            ...futureSegments.map((segment) =>
              isRenderableRouteSegment(segment.road) ? segment.road : []
            ),
          ];
          nextAir = [
            activeLeg.air,
            ...futureSegments.map((segment) =>
              isRenderableRouteSegment(segment.air) ? segment.air : []
            ),
          ];
          nextMetrics = [
            activeLeg.metric,
            ...futureSegments.map((segment) => segment.metric),
          ];
          nextAccessByLeg = [
            activeLeg.accessSegments,
            ...futureSegments.map((segment) => segment.accessSegments),
          ];
        } else {
          const next = await buildRouteSegments(lineStops as [number, number][]);
          nextRoad = next.road;
          nextAir = next.air;
          nextMetrics = next.metrics;
          nextAccessByLeg = next.accessSegmentsByLeg;
        }

        const routeIsComplete =
          nextRoad.length === expectedLegCount &&
          Array.from({ length: expectedLegCount }, (_, index) =>
            isRenderableRouteSegment(nextRoad[index]) ||
            isRenderableRouteSegment(nextAir[index])
          ).every(Boolean);
        if (__DEV__ && !routeIsComplete && requestIsCurrent()) {
          const missingLegs = Array.from({ length: expectedLegCount }, (_, index) => index)
            .filter((index) =>
              !isRenderableRouteSegment(nextRoad[index]) &&
              !isRenderableRouteSegment(nextAir[index])
            );
          console.warn('[TourRoute] Incomplete tour route', {
            missingLegs,
            expectedLegCount,
            receivedLegCount: nextRoad.length,
            stopsKey: pendingRouteStopsKey,
          });
        }

        // A partial replacement must never erase a previously valid route.
        // Keep the old geometry and retry until the complete new sequence is
        // available. Initial route loading may still reveal legs progressively.
        if (!routeMatchesCurrentStops && hasDisplayedRoute && !routeIsComplete) {
          if (!requestIsCurrent()) return;
          if (!scheduleRetry()) {
            setRouteCalculationError({
              stopsKey: pendingRouteStopsKey,
              message: 'Some tour legs could not be routed. Please retry.',
            });
          }
          return;
        }

        if (!commitRoute(nextRoad, nextAir, nextMetrics, nextAccessByLeg)) {
          if (!requestIsCurrent()) return;
          if (!scheduleRetry()) {
            setRouteCalculationError({
              stopsKey: pendingRouteStopsKey,
              message: 'Unable to calculate the road route. Please retry.',
            });
          }
          return;
        }

        if (!routeIsComplete) {
          if (!scheduleRetry()) {
            setRouteCalculationError({
              stopsKey: pendingRouteStopsKey,
              message: 'Some tour legs could not be routed. Please retry.',
            });
          }
        } else {
          setRouteCalculationError(null);
          routeRetryAttemptsRef.current = 0;
          routeRetryExhaustedStopsKeyRef.current = '';
        }
      } catch {
        // Never erase the last valid road geometry on a transient Mapbox or
        // network failure. Retry quietly; the existing route stays usable.
        if (requestIsCurrent()) {
          if (!scheduleRetry()) {
            setRouteCalculationError({
              stopsKey: pendingRouteStopsKey,
              message: 'Unable to calculate the road route. Please retry.',
            });
          }
        }
      } finally {
        if (routeRequestInFlightRef.current?.id === requestId) {
          routeRequestInFlightRef.current = null;
        }
      }
    };

    fetchRoadRoute();
  }, [
    buildRouteSegments,
    currentLocation,
    fetchRouteSegment,
    fetchFutureRouteSegment,
    hasVisitedProgress,
    locationUnavailable,
    orderedPlaceStops,
    orderedRemainingStops.length,
    pendingNavigableStops,
    pendingRouteStopsKey,
    preserveActiveRoadProgressBeforeReroute,
    routeAnchor,
    routeGeometryVersion,
    routeRetryNonce,
    tourStarted,
  ]);

  // Keep the completed progress monotonic for the active road. Moving backwards,
  // going temporarily off-route, or replacing the pending route must never make
  // already-covered road disappear from the original tour history.
  useEffect(() => {
    if (!tourStarted || !currentLocation) return;
    const activeRoad = roadSegmentsRef.current[0];
    if (!isRenderableRouteSegment(activeRoad)) return;

    const progressKey = `${renderedRouteStopsKeyRef.current}:${routeGeometryVersion}`;
    if (activeTravelledRouteKeyRef.current !== progressKey) {
      activeTravelledRouteKeyRef.current = progressKey;
      activeTravelledRoadSegmentRef.current = [];
      setActiveTravelledRoadSegment([]);
    }

    const projection = projectPointOnPolyline(currentLocation, activeRoad);
    const distanceFromRoad = distanceMetersBetween(currentLocation, projection.point);
    const reliableRoadCorridor = Math.max(
      12,
      Math.min(25, currentLocationAccuracyRef.current * 1.1)
    );
    if (distanceFromRoad > reliableRoadCorridor) return;

    const completed = splitPolylineAt(activeRoad, projection).completed;
    if (!isRenderableRouteSegment(completed)) return;
    const completedDistance = polylineDistanceMeters(completed);
    if (completedDistance < MIN_PERSISTED_TRAVELLED_METERS) return;

    const previous = activeTravelledRoadSegmentRef.current;
    const previousDistance = isRenderableRouteSegment(previous)
      ? polylineDistanceMeters(previous)
      : 0;
    if (completedDistance <= previousDistance + 1) return;

    activeTravelledRoadSegmentRef.current = completed;
    setActiveTravelledRoadSegment(completed);
  }, [currentLocation, routeGeometryVersion, tourStarted]);

  // Resolve the approach origin once. Later GPS updates must not append a
  // second route or make the completed overview move while it is being viewed.
  useEffect(() => {
    if (!isCompletedTour || completedViewOrigin !== undefined) return;
    const origin = tourOrigin || currentLocation;
    if (origin) {
      setCompletedViewOrigin(origin);
      return;
    }
    const timer = setTimeout(() => setCompletedViewOrigin(null), 2_500);
    return () => clearTimeout(timer);
  }, [completedViewOrigin, currentLocation, isCompletedTour, tourOrigin]);

  useEffect(() => {
    if (isCompletedTour && completedViewOrigin === undefined) return;
    const origin = isCompletedTour ? completedViewOrigin : tourOrigin;
    const stopCoordinates = isCompletedTour
      ? completedStopCoordinates
      : visitedPlaceStops.map(stop => stop.coordinate);
    const firstStop = stopCoordinates[0];
    const completedStops = [
      ...(origin && firstStop && distanceMetersBetween(origin, firstStop) >= 1 ? [origin] : []),
      ...stopCoordinates,
    ];

    if (completedStops.length < 2) {
      setCompletedRoadSegments([]);
      setCompletedAirSegments([]);
      setCompletedAccessSegments([]);
      if (isCompletedTour) setCompletedRouteStatus('ready');
      return;
    }

    let cancelled = false;
    if (isCompletedTour) setCompletedRouteStatus('loading');
    void buildRouteSegments(completedStops).then(next => {
      if (cancelled) return;
      const complete = next.road.every((segment, index) =>
        isRenderableRouteSegment(segment) || isRenderableRouteSegment(next.air[index])
      );
      if (isCompletedTour && !complete) {
        setCompletedRouteStatus('failed');
        return;
      }
      if (isCompletedTour || next.road.some(isRenderableRouteSegment) || next.air.some(isRenderableRouteSegment)) {
        setCompletedRoadSegments(next.road);
        setCompletedAirSegments(next.air);
        setCompletedAccessSegments(next.accessSegmentsByLeg.flat());
      }
      if (isCompletedTour) setCompletedRouteStatus('ready');
    }).catch(() => {
      if (!cancelled && isCompletedTour) setCompletedRouteStatus('failed');
    });

    return () => { cancelled = true; };
  }, [buildRouteSegments, completedRouteRetry, completedStopCoordinates, completedViewOrigin, isCompletedTour, tourOrigin, visitedPlaceStops]);

  useEffect(() => {
    if (!cameraRef.current || !mapReady || !nativeMapReady || !isCompletedTour || completedRouteStatus !== 'ready') {
      return;
    }

    const completedCoords = [
      ...completedRoadSegments.flat(),
      ...completedAirSegments.flat(),
      ...completedAccessSegments.flat(),
    ];
    const fallbackCoords = completedStopCoordinates.length > 0
      ? completedStopCoordinates
      : orderedPlaceStops.map((stop) => stop.coordinate);
    const coordinates =
      completedCoords.length >= 2 ? completedCoords : fallbackCoords;

    if (coordinates.length === 0) {
      return;
    }

    if (coordinates.length === 1) {
      cameraRef.current.setCamera({
        centerCoordinate: coordinates[0],
        zoomLevel: 13,
        animationDuration: 900,
        animationMode: 'easeTo',
      });
      return;
    }

    const longitudes = coordinates.map((c) => c[0]);
    const latitudes = coordinates.map((c) => c[1]);
    const ne: [number, number] = [Math.max(...longitudes), Math.max(...latitudes)];
    const sw: [number, number] = [Math.min(...longitudes), Math.min(...latitudes)];

    cameraRef.current.fitBounds(ne, sw, [170, 36, 180, 36], 900);
  }, [
    completedAirSegments,
    completedAccessSegments,
    completedRoadSegments,
    completedRouteStatus,
    completedStopCoordinates,
    isCompletedTour,
    mapReady,
    nativeMapReady,
    orderedPlaceStops,
  ]);

  const routeGeometryMatchesCurrentStops =
    renderedRouteStopsKey === pendingRouteStopsKey;

  const makeRouteFeature = useCallback((segment: [number, number][]) => ({
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'LineString' as const, coordinates: segment },
  }), []);

  const activeRouteLine = useMemo<FeatureCollection<LineString>>(
    () => {
      if (!tourStarted && !hasVisitedProgress) {
        return { type: 'FeatureCollection', features: [] };
      }

      const hasRoadRoute = isRenderableRouteSegment(roadSegments[0]);
      const activeSegment = hasRoadRoute
        ? roadSegments[0]
        : isRenderableRouteSegment(airSegments[0])
          ? airSegments[0]
          : null;
      if (!activeSegment) {
        return { type: 'FeatureCollection', features: [] };
      }

      // GPS can drift while stopped, slowing down, or at a turn. Keep the
      // last valid active road visible during that short reroute window; the
      // reroute effect replaces it as soon as Directions returns. Rendering
      // an empty collection here made the navigation line flicker away.
      const projectedRemaining = currentLocation
        ? buildLiveRoadGeometry(activeSegment, currentLocation,
          NAVIGATION_ACCESS_CONNECTOR_MIN_METERS).remaining
        : activeSegment;
      // A noisy fix can project beyond the final coordinate. Keep the valid
      // active leg instead of making the navigation line disappear.
      const remaining = projectedRemaining.length >= 2
        ? projectedRemaining
        : activeSegment;

      return {
        type: 'FeatureCollection',
        features: [{
          ...makeRouteFeature(remaining),
          properties: { approximate: !hasRoadRoute },
        }],
      };
    },
    [
      currentLocation,
      airSegments,
      hasVisitedProgress,
      makeRouteFeature,
      roadSegments,
      tourStarted,
    ]
  );

  const routeLine = useMemo<FeatureCollection<LineString>>(
    () => {
      // The active layer already draws the approach to the next location.
      const firstLocationLeg = tourStarted || hasVisitedProgress ? 1 : 0;
      return {
        type: 'FeatureCollection',
        features: [
          ...roadSegments.slice(firstLocationLeg).filter(isRenderableRouteSegment).map(makeRouteFeature),
          ...airSegments.slice(firstLocationLeg).filter(isRenderableRouteSegment).map((segment) => ({
            ...makeRouteFeature(segment),
            properties: { approximate: true },
          })),
        ],
      };
    },
    [
      airSegments,
      hasVisitedProgress,
      makeRouteFeature,
      roadSegments,
      tourStarted,
    ]
  );

  const activeAccessConnectorSegments = useMemo<Coord[][]>(() => {
    if (!(tourStarted || hasVisitedProgress)) return accessSegmentsByLeg.flat();

    const activeRoad = isRenderableRouteSegment(roadSegments[0])
      ? roadSegments[0]
      : null;
    if (!activeRoad) return [];

    const snappedRoadEnd = activeRoad[activeRoad.length - 1];
    const activeAccess = accessSegmentsByLeg[0] || [];
    const destinationConnector = activeAccess.filter(
      (segment) =>
        isRenderableRouteSegment(segment) &&
        distanceMetersBetween(segment[0], snappedRoadEnd) < 1
    );
    // During an active tour this would draw invented dots from the live pin
    // back to an old route after a shortcut or wrong turn. The GPS trace is
    // the authoritative representation of the travelled path instead.
    const originConnector = tourStarted
      ? []
      : currentLocation
        ? buildLiveRoadGeometry(activeRoad, currentLocation,
          NAVIGATION_ACCESS_CONNECTOR_MIN_METERS).access
        : activeAccess.filter((segment) =>
          isRenderableRouteSegment(segment) &&
          distanceMetersBetween(segment[segment.length - 1], activeRoad[0]) < 1);
    return [...originConnector, ...destinationConnector];
  }, [accessSegmentsByLeg, currentLocation, hasVisitedProgress, roadSegments, tourStarted]);

  const accessConnectorDots = useMemo(
    () => makeAccessConnectorDots(activeAccessConnectorSegments),
    [activeAccessConnectorSegments]
  );

  const completedRouteLine = useMemo<FeatureCollection<LineString>>(
    () => ({
      type: 'FeatureCollection',
      features: [...completedRoadSegments, ...completedAirSegments]
        .filter(isRenderableRouteSegment)
        .map((seg) => ({
          type: 'Feature' as const,
          properties: {},
          geometry: { type: 'LineString' as const, coordinates: seg },
        })),
    }),
    [completedAirSegments, completedRoadSegments]
  );

  // Draw the accepted breadcrumb itself, rather than a prefix of the current
  // suggestion. It therefore survives every reroute and also records a road
  // or street taken in the wrong direction.
  useMemo<FeatureCollection<LineString>>(
    () => {
      let coordinates = actualTravelledCoordinates;
      if (isRenderableRouteSegment(tourOriginAccessSegment)) {
        const origin = tourOriginAccessSegment[0];
        const originalRoadEntry = tourOriginAccessSegment[tourOriginAccessSegment.length - 1];
        const initialAccessDistance = distanceMetersBetween(origin, originalRoadEntry);
        // The starting GPS fix is itself off-road, so a broad tolerance would
        // immediately treat it as having reached the street and draw a solid
        // line directly underneath the dots. Require a fix substantially
        // closer to the street than the original indoor position.
        // Consumer GPS commonly remains 10–20 m away from the visual road
        // centre even when the user is physically on it. Keep the threshold
        // below the original access distance (so the indoor start cannot
        // qualify), but wide enough for a real outdoor road fix.
        const roadReachedThreshold = Math.min(
          22,
          Math.max(8, initialAccessDistance * 0.7),
        );
        const entryRoads = [tourStartRoadSegment, roadSegments[0]]
          .filter(isRenderableRouteSegment);
        let snappedRoadEntry = originalRoadEntry;
        const roadEntryIndex = coordinates.findIndex((coordinate) => {
          let closestDistance = Number.POSITIVE_INFINITY;
          entryRoads.forEach((road) => {
            const projection = projectPointOnPolyline(coordinate, road);
            const distance = distanceMetersBetween(coordinate, projection.point);
            if (distance < closestDistance) {
              closestDistance = distance;
              snappedRoadEntry = projection.point;
            }
          });
          return closestDistance <= roadReachedThreshold;
        });
        coordinates = roadEntryIndex >= 0
          ? [snappedRoadEntry, ...coordinates.slice(roadEntryIndex)]
          : [];
      }
      return {
        type: 'FeatureCollection',
        features: isRenderableRouteSegment(coordinates)
          ? [makeRouteFeature(coordinates)]
          : [],
      };
    },
    [
      actualTravelledCoordinates,
      makeRouteFeature,
      roadSegments,
      tourOriginAccessSegment,
      tourStartRoadSegment,
    ],
  );

  // This connector is frozen at tour start. It stays a single dotted path
  // from the original indoor/off-road position to the street and never
  // follows the live marker.
  const actualTravelledOffRoadDots = useMemo<FeatureCollection<Point>>(
    () => makeAccessConnectorDots(
      isRenderableRouteSegment(tourOriginAccessSegment)
        ? [tourOriginAccessSegment]
        : [],
    ),
    [tourOriginAccessSegment],
  );

  const completedAccessConnectorDots = useMemo(
    () => makeAccessConnectorDots(completedAccessSegments),
    [completedAccessSegments]
  );

  // Stop name labels (native SymbolLayer — renders at every zoom level reliably)
  const unvisitedStopLabels = useMemo<FeatureCollection<Point>>(() => ({
    type: 'FeatureCollection',
    features: tourStops
      .filter((s) => !placeProgress[s.id]?.visited)
      .map((s) => ({
        type: 'Feature' as const,
        properties: { name: s.title },
        geometry: { type: 'Point' as const, coordinates: [...s.coordinate] },
      })),
  }), [tourStops, placeProgress]);

  const visitedStopLabels = useMemo<FeatureCollection<Point>>(() => ({
    type: 'FeatureCollection',
    features: tourStops
      .filter((s) => Boolean(placeProgress[s.id]?.visited))
      .map((s) => ({
        type: 'Feature' as const,
        properties: { name: s.title },
        geometry: { type: 'Point' as const, coordinates: [...s.coordinate] },
      })),
  }), [tourStops, placeProgress]);

  // Midpoint distance labels between each consecutive ordered stop
  const distanceLabels = useMemo<FeatureCollection<Point>>(() => {
    const stops = (tourStarted || hasVisitedProgress) && orderedRemainingStops.length > 0
      ? orderedRemainingStops
      : orderedPlaceStops;
    const features = stops.slice(0, -1).map((stop, index) => {
      const next = stops[index + 1];
      const dist = distanceMetersBetween(stop.coordinate, next.coordinate);
      const label = dist >= 1000
        ? `${(dist / 1000).toFixed(1)} km`
        : `${Math.round(dist)} m`;
      return {
        type: 'Feature' as const,
        properties: { label },
        geometry: {
          type: 'Point' as const,
          coordinates: [
            (stop.coordinate[0] + next.coordinate[0]) / 2,
            (stop.coordinate[1] + next.coordinate[1]) / 2,
          ],
        },
      };
    });
    return { type: 'FeatureCollection', features };
  }, [hasVisitedProgress, orderedPlaceStops, orderedRemainingStops, tourStarted]);

  const totalEarnedPoints = useMemo(
    () =>
      Object.values(placeProgress).reduce(
        (sum, item) => sum + (item.visited ? Number(item.pointsEarned || 0) : 0),
        0
      ),
    [placeProgress]
  );

  const routeDistanceKm = useMemo(() => {
    const visibleRoadSegments = routeGeometryMatchesCurrentStops
      ? roadSegments
      : [];
    const visibleAirSegments = routeGeometryMatchesCurrentStops
      ? airSegments
      : [];
    const allCoords: [number, number][] = [
      ...completedRoadSegments.flat(),
      ...completedAirSegments.flat(),
      ...visibleRoadSegments.flat(),
      ...visibleAirSegments.flat(),
    ];
    if (allCoords.length < 2) return 0;
    const meters = allCoords
      .slice(1)
      .reduce((sum: number, coord: [number, number], i: number) =>
        sum + distanceMetersBetween(allCoords[i], coord), 0);
    return meters / 1000;
  }, [
    airSegments,
    completedAirSegments,
    completedRoadSegments,
    roadSegments,
    routeGeometryMatchesCurrentStops,
  ]);

  const [etaClock, setEtaClock] = useState(Date.now);
  useEffect(() => {
    if (!tourStarted) return;

    const updateClock = () => setEtaClock(Date.now());
    updateClock();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') updateClock();
    }, 15_000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') updateClock();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [tourStarted]);

  const navigationProgress = useMemo(() => {
    if (
      !tourStarted ||
      !currentLocation ||
      !routeGeometryMatchesCurrentStops
    ) {
      return null;
    }

    // A partial route cannot produce a trustworthy total time or distance.
    if (
      roadSegments.length !== pendingNavigableStops.length ||
      Array.from({ length: pendingNavigableStops.length }, (_, index) =>
        isRenderableRouteSegment(roadSegments[index]) ||
        isRenderableRouteSegment(airSegments[index])
      ).some((hasLeg) => !hasLeg)
    ) return null;

    const activeRoad = isRenderableRouteSegment(roadSegments[0])
      ? roadSegments[0]
      : null;
    const activeAir = !activeRoad && isRenderableRouteSegment(airSegments[0])
      ? airSegments[0]
      : null;
    const activeSegment = activeRoad || activeAir;
    if (!activeSegment) return null;

    const activeRemainingCoordinates = activeRoad
      ? splitPolylineAt(
        activeRoad,
        projectPointOnPolyline(currentLocation, activeRoad),
      ).remaining
      : [currentLocation, activeAir![activeAir!.length - 1]];
    const activeRemainingDistance = polylineDistanceMeters(activeRemainingCoordinates);
    const activeMetric = routeLegMetrics[0];
    const activeFullDistance = Math.max(
      1,
      activeMetric?.distanceMeters || polylineDistanceMeters(activeSegment),
    );
    const activeDuration = activeMetric?.durationSeconds
      ? activeMetric.durationSeconds * Math.min(1, activeRemainingDistance / activeFullDistance)
      : activeRemainingDistance / (30_000 / 3600);

    let totalDistanceMeters = activeRemainingDistance;
    let totalDurationSeconds = activeDuration;
    for (let index = 1; index < Math.max(roadSegments.length, airSegments.length); index += 1) {
      const segment = isRenderableRouteSegment(roadSegments[index])
        ? roadSegments[index]
        : isRenderableRouteSegment(airSegments[index])
          ? airSegments[index]
          : null;
      if (!segment) continue;
      const segmentDistance =
        routeLegMetrics[index]?.distanceMeters || polylineDistanceMeters(segment);
      totalDistanceMeters += segmentDistance;
      totalDurationSeconds +=
        routeLegMetrics[index]?.durationSeconds || segmentDistance / (30_000 / 3600);
    }

    return {
      nextStopDistanceMeters: activeRemainingDistance,
      totalDistanceMeters,
      totalDurationSeconds,
    };
  }, [
    airSegments,
    currentLocation,
    pendingNavigableStops.length,
    roadSegments,
    routeGeometryMatchesCurrentStops,
    routeLegMetrics,
    tourStarted,
  ]);
  const estimatedArrivalTime = navigationProgress
    ? new Date(etaClock + navigationProgress.totalDurationSeconds * 1000)
    : undefined;

  const retryRouteCalculation = useCallback(async () => {
    setRouteCalculationError(null);
    routeRetryAttemptsRef.current = 0;
    routeRetryExhaustedStopsKeyRef.current = '';
    if (!currentLocationRef.current) {
      setGpsFixWaitExpired(false);
      try {
        if (!(await requestLocationPermission())) {
          setLocationUnavailable(true);
          setGpsFixWaitExpired(true);
          return;
        }
        const next = await getCurrentPositionAsync(6_000);
        locationBlockedOnEntryRef.current = false;
        setLocationUnavailable(false);
        applyLiveLocationFix(next);
      } catch {
        setGpsFixWaitExpired(true);
        return;
      }
    }
    lastRouteRequestAtRef.current = 0;
    if (routeRetryTimerRef.current) {
      clearTimeout(routeRetryTimerRef.current);
      routeRetryTimerRef.current = null;
    }
    setRouteRetryNonce((value) => value + 1);
  }, [applyLiveLocationFix]);

  const currentMarkerNeedsStandalonePin = useMemo(
    () => Boolean(currentLocation),
    [currentLocation]
  );
  // While the user is still at the departure point, only show the normal
  // blue current-location marker. Once they have genuinely moved away, add a
  // small Google-Maps-style start marker so the beginning remains visible.
  const shouldShowTourStartMarker = useMemo(
    () => Boolean(
      tourStarted &&
      tourOrigin &&
      currentLocation &&
      distanceMetersBetween(tourOrigin, currentLocation) >= 20
    ),
    [currentLocation, tourOrigin, tourStarted],
  );

  const updateSelectedStopPosition = useCallback(async (stop: TourStop) => {
    if (!mapRef.current) {
      return;
    }

    try {
      const point = await (mapRef.current as any).getPointInView(stop.coordinate);
      let x = Number(point?.[0] || 24) - DETAIL_CARD_WIDTH / 2;
      let y = Number(point?.[1] || 260) - DETAIL_CARD_HEIGHT - 42;

      x = Math.max(16, Math.min((mapSize.width || window.width) - DETAIL_CARD_WIDTH - 16, x));
      if (y < 92) {
        y = Number(point?.[1] || 260) + 40;
      }
      y = Math.max(12, Math.min((mapSize.height || window.height) - DETAIL_CARD_HEIGHT - 20, y));

      setCardPosition({ x, y });
    } catch {
      setCardPosition({ x: 24, y: 260 });
    }
  }, [mapSize.height, mapSize.width, window.height, window.width]);

  const handleMarkerPress = useCallback(
    async (stop: TourStop) => {
      if (tourStarted) setFollowMode('free');
      setBrowseHeading(0);
      cameraRef.current?.setCamera({
        centerCoordinate: stop.coordinate,
        zoomLevel: 16.1,
        pitch: 0,
        heading: 0,
        padding: { paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 },
        animationDuration: 900,
        animationMode: 'flyTo',
      });

      if (stop.event) {
        setSelectedStop(null);
        setSelectedEvent(stop.event);
        return;
      }

      setSelectedEvent(null);
      setSelectedStop(stop);
      await updateSelectedStopPosition(stop);
    },
    [tourStarted, updateSelectedStopPosition]
  );

  const handleEventMarkerPress = useCallback(
    (event: FirebaseEvent) => {
      if (
        event.coordinates?.longitude === undefined ||
        event.coordinates?.latitude === undefined
      ) {
        return;
      }

      const stop =
        activeTodayEventStops.find((item) => item.id === event.id) ||
        expiredTodayEventStops.find((item) => item.id === event.id) ||
        eventToTourStop(
          event,
          isEventTimeExpired(event) ? 'expired' : 'active'
        );

      handleMarkerPress(stop);
    },
    [activeTodayEventStops, expiredTodayEventStops, handleMarkerPress]
  );

  const handleDismissTodayEvent = useCallback((eventId: string) => {
    const now = new Date().toISOString();
    setEventProgress((prev) => ({
      ...prev,
      [eventId]: {
        ...prev[eventId],
        dismissed: true,
        visitedAt: now,
      },
    }));
    setSelectedEvent(null);
    showInfo('Event Skipped', 'This event is hidden for today. It will appear again on its scheduled day.');
  }, []);

  const handleRemoveEventFromTour = useCallback(
    async (eventId: string) => {
      if (!routeDetails) {
        return;
      }

      const nextEvents = routeDetails.events.filter((event) => event.id !== eventId);
      const nextEventProgress = { ...eventProgress };
      delete nextEventProgress[eventId];
      const nextOrderedStops = orderedNavigableStops.filter(
        (stop) => stop.event?.id !== eventId
      );

      setRouteDetails((prev) =>
        prev
          ? {
            ...prev,
            events: nextEvents,
          }
          : prev
      );
      setEventProgress(nextEventProgress);
      setSelectedEvent(null);
      setIsEdited(true);
      pendingEditSaveRef.current = true;

      if (user?.id) {
        try {
          const placesToSave =
            orderedPlacesForSave.length > 0
              ? orderedPlacesForSave
              : tourStops.map((stop) => stop.place!).filter(Boolean);
          const nextCurrentStopIndex = placesToSave.findIndex(
            (place) => !placeProgress[place.id]?.visited
          );
          const nextPersistableStops = persistableTourStops.filter(
            (stop) => stop.id !== eventId
          );

          const debugNavigableRoute = allStopsForPersistence.map((stop, i) => ({
            order: i + 1,
            kind: stop.place ? 'place' : 'event',
            stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
          }));
          console.log('[DEBUG] saveUserTour (remove event) navigableRoute:', debugNavigableRoute, 'allStopsForPersistenceIds:', allStopsForPersistence.map(s => s.id));

          await saveUserTour({
            tourId: tourIdRef.current,
            userId: user.id,
            userName: user.name || '',
            userEmail: user.email || '',
            route: routeDetails.route,
            title: route.params?.tourName || routeDetails.route.name,
            places: placesToSave,
            events: nextEvents,
            placeProgress,
            eventProgress: nextEventProgress,
            currentStopIndex:
              nextCurrentStopIndex < 0 ? placesToSave.length : nextCurrentStopIndex,
            isEdited: true,
            status: isPausedTour ? 'paused' : tourStarted ? 'active' : 'saved',
            startedAt: startedAt || new Date().toISOString(),
            completedAt: null,
            navigableRoute: allStopsForPersistence.map((stop, i) => ({
              order: i + 1,
              kind: stop.place ? 'place' : 'event',
              stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
            })),
            allPlacesAndEvents: buildAllPlacesArray(allStopsForPersistence),
          });
        } catch {
          showError('Remove Failed', 'Unable to remove this event from the tour right now.');
        }
      }
    },
    [
      orderedPlacesForSave,
      placeProgress,
      route.params?.tourName,
      routeDetails,
      startedAt,
      tourStarted,
      tourStops,
      user?.email,
      user?.id,
      user?.name,
      orderedNavigableStops,
      eventProgress,
      isPausedTour,
    ]
  );

  const handleDeleteStop = useCallback(
    async (stopId: string) => {
      setExtraPlaceIds((prev) => prev.filter((id) => id !== stopId));
      setRemovedPlaceIds((prev) =>
        prev.includes(stopId) ? prev : [...prev, stopId]
      );
      setIsEdited(true);
      setOptimizedOrder(null);
      lastSavedOptimizedOrderKeyRef.current = null;

      const nextStops = tourStops.filter((stop) => stop.id !== stopId);
      const nextPlaces =
        routeDetails?.places.filter((place) => place.id !== stopId) || [];
      const nextProgress = { ...placeProgress };
      delete nextProgress[stopId];

      setTourStops(nextStops);
      setRouteDetails((prev) =>
        prev
          ? {
            ...prev,
            places: nextPlaces,
          }
          : prev
      );
      setPlaceProgress(nextProgress);
      setSelectedStop(null);
      setRoadSegments([]);
      setAirSegments([]);
      setAccessSegmentsByLeg([]);
      setRouteLegMetrics([]);
      setCompletedRoadSegments([]);
      setCompletedAirSegments([]);
      setCompletedAccessSegments([]);
      roadSegmentsRef.current = [];
      airSegmentsRef.current = [];
      accessSegmentsByLegRef.current = [];
      routeLegMetricsRef.current = [];
      renderedRouteStopsKeyRef.current = '';
      setRenderedRouteStopsKey('');
      setSavedTourOrder(null);

      pendingEditSaveRef.current = true;

      if (!user?.id || !routeDetails) {
        return;
      }

      try {
        if (isFavorite(stopId)) {
          await removeFromFavorites(stopId, 'Place');
        }
        await removeTourPlaceFromUserAndRecord({
          userId: user.id,
          tourId: tourIdRef.current || tourId,
          placeId: stopId,
        });

        showInfo('Location Removed', 'This stop was removed from your tour.');
      } catch {
        showError(
          'Remove Failed',
          'Unable to remove this location from your tour right now.'
        );
      }
    },
    [
      isFavorite,
      isPausedTour,
      placeProgress,
      removeFromFavorites,
      route.params?.tourName,
      routeDetails,
      startedAt,
      tourId,
      tourStarted,
      tourStops,
      user?.email,
      user?.id,
      user?.name,
    ]
  );

  const persistTourIfNeeded = useCallback(
    async (
      nextProgress: typeof placeProgress,
      nextStartedAt: string | null,
      forcedStatus?: 'active' | 'completed' | 'paused' | 'scheduled',
      forceCreate = false
    ) => {
      if (!routeDetails || !user?.id) {
        return null;
      }

      const hasVisited = Object.values(nextProgress).some(
        (item) => item.visited && isVerifiedVisit(item),
      );
      const forcePersist =
        forceCreate ||
        (forcedStatus === 'paused' && Boolean(tourId || nextStartedAt));
      if (!isEdited && !hasVisited && !forcePersist) {
        return null;
      }

      const activePlaceStops = tourStops.map((stop) => stop.place!).filter(Boolean);
      const placesToSave =
        orderedPlacesForSave.length > 0 ? orderedPlacesForSave : activePlaceStops;

      const shouldDeferActiveSave =
        !forceCreate &&
        tourStarted &&
        !optimizedOrder &&
        !savedTourOrder &&
        routePlaceStops.length > 1;
      if (shouldDeferActiveSave) {
        pendingEditSaveRef.current = true;
        return tourIdRef.current;
      }

      const nextCurrentStopIndex = placesToSave.findIndex(
        (place) => !(nextProgress[place.id]?.visited && isVerifiedVisit(nextProgress[place.id]))
      );
      const remainingStops = placesToSave.filter(
        (place) => !(nextProgress[place.id]?.visited && isVerifiedVisit(nextProgress[place.id]))
      );
      const allEventsComplete = routeDetails.events.every(({ id }) => {
        const progress = eventProgress[id];
        return Boolean(progress?.expired || (progress?.attended && isVerifiedVisit(progress)));
      });
      const computedStatus = remainingStops.length === 0 && allEventsComplete ? 'completed' : 'active';
      const status = forcedStatus ?? computedStatus;
      const debugNavigableRoute = allStopsForPersistence.map((stop, i) => ({
        order: i + 1,
        kind: stop.place ? 'place' : 'event',
        stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
      }));
      console.log('[DEBUG] saveUserTour (persistTourIfNeeded) navigableRoute:', debugNavigableRoute, 'allStopsForPersistenceIds:', allStopsForPersistence.map(s => s.id));

      const savedId = await saveUserTour({
        tourId: tourIdRef.current,
        userId: user.id,
        userName: user.name || '',
        userEmail: user.email || '',
        route: routeDetails.route,
        title: route.params?.tourName || routeDetails.route.name,
        places: placesToSave,
        events: routeDetails.events,
        placeProgress: nextProgress,
        eventProgress,
        currentStopIndex:
          nextCurrentStopIndex < 0 ? placesToSave.length : nextCurrentStopIndex,
        isEdited,
        status,
        startedAt: nextStartedAt || new Date().toISOString(),
        completedAt: status === 'completed' ? new Date().toISOString() : null,
        navigableRoute: allStopsForPersistence.map((stop, i) => ({
          order: i + 1,
          kind: stop.place ? 'place' : 'event',
          stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
        })),
        allPlacesAndEvents: buildAllPlacesArray(allStopsForPersistence),
      });
      tourIdRef.current = savedId;
      setTourId(savedId);
      return savedId;
    },
    [
      allStopsForPersistence,
      buildAllPlacesArray,
      eventProgress,
      isEdited,
      orderedPlacesForSave,
      route.params?.tourName,
      routeDetails,
      routePlaceStops,
      savedTourOrder,
      tourStarted,
      tourStops,
      tourId,
      user?.email,
      user?.id,
      user?.name,
      optimizedOrder,
    ]
  );
  const pauseTourState = useCallback(async (showPausedToast = true) => {
    if (leavingRef.current || isCompletedTour) {
      return tourId || null;
    }

    leavingRef.current = true;
    setTourStarted(false);
    setIsPausedTour(true);
    setSelectedStop(null);
    setSelectedEvent(null);
    const savedId = await persistTourIfNeeded(placeProgress, startedAt, 'paused').catch(() => null);
    if (showPausedToast) {
      showInfo('Tour Paused', 'You can resume this tour anytime.');
    }
    // `persistTourIfNeeded` may create the document during this call. Use the
    // ref as the authoritative ID so the screen we navigate back to updates
    // the exact paused card instead of leaving a stale/duplicate route.
    return savedId || tourIdRef.current || tourId || null;
  }, [isCompletedTour, persistTourIfNeeded, placeProgress, startedAt, tourId]);

  // If the user disables device location while the tour is active, the OS
  // cannot be intercepted before the Settings change. Detect it as soon as
  // the app returns, pause safely, and prevent a route from continuing on a
  // stale position.
  useEffect(() => {
    if (!locationUnavailable || !tourStarted || !isOnline || locationPauseAlertRef.current) return;

    locationPauseAlertRef.current = true;
    setCurrentLocation(null);

    // A process restored directly into an already-active tour has not yet had
    // a live fix in this session. Keep that tour suspended in place so Open
    // Settings -> location ON can continue it and rebuild the road route.
    if (locationBlockedOnEntryRef.current) {
      showLocationRequiredAlert({ blocking: true });
      return;
    }

    // Pause/persist in the background, but show the actionable settings modal
    // immediately. Waiting for Firestore here made the screen appear stuck.
    pausedByLocationRef.current = true;
    locationPausePromiseRef.current = pauseTourState(false);
    showLocationRequiredAlert({ blocking: true });
  }, [isOnline, locationUnavailable, pauseTourState, tourStarted]);

  useEffect(() => {
    if (!tourStarted) {
      if (offlineAlertTimerRef.current) {
        clearTimeout(offlineAlertTimerRef.current);
        offlineAlertTimerRef.current = null;
      }
      offlineAlertRef.current = false;
      return;
    }

    if (!isOnline) {
      // Wait before warning: NetInfo can temporarily report unreachable on a
      // weak connection even though the route currently on screen is usable.
      if (offlineAlertRef.current) return;

      offlineAlertRef.current = true;
      offlineAlertTimerRef.current = setTimeout(() => {
        offlineAlertTimerRef.current = null;
        void checkInternetConnection().then((stillOffline) => {
          if (!tourStartedRef.current) {
            offlineAlertRef.current = false;
            return;
          }

          if (!stillOffline) {
            offlineAlertRef.current = false;
            return;
          }

          // Navigation keeps its last valid route while offline. The user can
          // close this warning and continue; it is shown only once per outage.
          showInternetRequiredAlert({ blocking: false, closeLabel: 'Close' });
        });
      }, OFFLINE_TOUR_ALERT_DELAY_MS);
      return () => {
        if (offlineAlertTimerRef.current) {
          clearTimeout(offlineAlertTimerRef.current);
          offlineAlertTimerRef.current = null;
        }
      };
    }

    if (offlineAlertTimerRef.current) {
      clearTimeout(offlineAlertTimerRef.current);
      offlineAlertTimerRef.current = null;
    }

    if (offlineAlertRef.current) {
      offlineAlertRef.current = false;
      CustomAlert.dismiss();
      if (tourStarted && locationUnavailable) {
        locationPauseAlertRef.current = true;
        showLocationRequiredAlert({ blocking: true });
      }
    }
  }, [isOnline, locationUnavailable, tourStarted]);

  useEffect(() => {
    // Allow the warning to be shown again if this mounted screen is later
    // resumed successfully and location is disabled a second time.
    if (!locationUnavailable) {
      if (locationPauseAlertRef.current && isOnline && !offlineAlertRef.current) {
        CustomAlert.dismiss();
      }
      locationPauseAlertRef.current = false;
    }
  }, [isOnline, locationUnavailable]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' || (!tourStarted && !pausedByLocationRef.current)) return;

      let cancelled = false;
      const refreshRouteFromResumedLocation = () => {
        // The native foreground service may have advanced the location while
        // an old Directions request was still pending. Invalidate that stale
        // request before the map becomes visible, so return-from-background
        // never briefly draws a route back to an old position.
        routeRequestSequenceRef.current += 1;
        routeRequestInFlightRef.current = null;
        lastRouteRequestAtRef.current = 0;
        setRouteRetryNonce((value) => value + 1);
      };
      const resumeLocationPausedTour = async () => {
        if (!pausedByLocationRef.current) return;
        await locationPausePromiseRef.current;
        if (cancelled) return;

        leavingRef.current = false;
        pausedByLocationRef.current = false;
        locationPausePromiseRef.current = null;
        setIsPausedTour(false);
        setTourStarted(true);
        persistTourIfNeeded(placeProgress, startedAt, 'active', true).catch(() => null);
      };

      const verifyLocationService = async () => {
        if (!(await requestLocationPermission()) || cancelled) {
          if (!cancelled) {
            setLocationStatusChecked(true);
            setLocationUnavailable(true);
            locationPauseAlertRef.current = true;
            showLocationRequiredAlert({ blocking: true });
          }
          return;
        }

        // A JS GPS watcher can be suspended while the screen is locked. Read
        // the fix written by the native foreground service first so the map
        // and the active route recover immediately on unlock.
        const nativeStatus = await getNativeTourLocationStatus();
        if (cancelled) return;
        if (nativeStatus?.locationEnabled === false) {
          nativeLocationDisabledRef.current = true;
          setLocationUnavailable(true);
          // The Open Settings action dismisses the modal before Android comes
          // back to the app. If location is still off, present it again.
          locationPauseAlertRef.current = true;
          showLocationRequiredAlert({ blocking: true });
          return;
        }
        if (nativeStatus?.locationEnabled === true) {
          nativeLocationDisabledRef.current = false;
          locationBlockedOnEntryRef.current = false;
          setLocationStatusChecked(true);
          setLocationUnavailable(false);
          await startNativeTourLocation(tourIdRef.current);

          // A running tour is paused while its required GPS service is off.
          // Returning from Location Settings with GPS enabled resumes only
          // that automatic pause; a user-initiated pause stays paused.
          await resumeLocationPausedTour();
        }

        // Android's foreground service keeps collecting locations while the
        // React runtime is suspended. Replay that bounded native history in
        // timestamp order, so the grey travelled line stays attached to the
        // user's real path after returning to the app.
        const lastTimestamp = lastAcceptedLocationFixRef.current?.timestamp ?? 0;
        const backgroundSamples = await getNativeTourLocationSamples(lastTimestamp);
        let replayedLocation = false;
        for (const sample of backgroundSamples.sort(
          (left, right) => Number(left.timestamp) - Number(right.timestamp),
        )) {
          if (cancelled) return;
          const latitude = Number(sample.latitude);
          const longitude = Number(sample.longitude);
          const accuracy = Number(sample.accuracy);
          if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude) ||
            (Number.isFinite(accuracy) && accuracy > MAX_ACCEPTED_GPS_ACCURACY_METERS)
          ) continue;
          replayedLocation = applyLiveLocationFix([longitude, latitude], {
            accuracy,
            timestamp: Number(sample.timestamp),
            speed: Number(sample.speed),
          }) || replayedLocation;
        }
        if (replayedLocation) refreshRouteFromResumedLocation();

        const nativeAge = Number(nativeStatus?.timestamp) > 0
          ? Date.now() - Number(nativeStatus?.timestamp)
          : Number.POSITIVE_INFINITY;
        const nativeLatitude = Number(nativeStatus?.latitude);
        const nativeLongitude = Number(nativeStatus?.longitude);
        if (
          nativeStatus &&
          nativeAge <= MAX_INITIAL_FIX_AGE_MS &&
          Number.isFinite(nativeLatitude) &&
          Number.isFinite(nativeLongitude)
        ) {
          const nativeAccuracy = Number(nativeStatus.accuracy);
          const next: [number, number] = [nativeLongitude, nativeLatitude];
          setLocationUnavailable(false);
          const accepted = applyLiveLocationFix(next, {
            accuracy: nativeAccuracy,
            timestamp: Number(nativeStatus.timestamp),
            speed: Number(nativeStatus.speed),
          });
          if (accepted) refreshRouteFromResumedLocation();
          return;
        }

        try {
          const next = await getCurrentPositionAsync(6000);
          if (cancelled) return;
          if (applyLiveLocationFix(next)) refreshRouteFromResumedLocation();
          setLocationUnavailable(false);
          await resumeLocationPausedTour();
        } catch {
          // A resume-time timeout is also common while Android reacquires a
          // cold GPS fix. The watcher is the debounced source of truth for
          // location-disabled handling, so never pause from this one probe.
          return;
        }
      };

      verifyLocationService();
    });

    return () => subscription.remove();
  }, [applyLiveLocationFix, persistTourIfNeeded, placeProgress, startedAt, tourStarted]);

  // Expose tour-active state to the TabNavigator so it can intercept any
  // tab press while a tour is running. Reading route.params from the
  // navigator level is more reliable than chasing parent listeners.
  useEffect(() => {
    navigation.setParams({ tourActive: tourStarted });
  }, [navigation, tourStarted]);

  // Intercept back navigation when tour is active — offer pause or stay
  const handlePreventRemove = useCallback((e: any) => {
    if (!tourStarted) return;
    if (leavingRef.current) return;
    CustomAlert.alert(
      'Leave Tour?',
      'Your tour will be paused. You can resume from where you left off.',
      [
        { text: 'Stay on Tour', style: 'cancel' },
        {
          text: 'Pause & Leave',
          onPress: async () => {
            await pauseTourState();
            navigation.dispatch(e.data.action);
          },
        },
      ]
    );
  }, [tourStarted, pauseTourState, navigation]);

  usePreventRemove(tourStarted, handlePreventRemove);

  // Tab and drawer leave actions ask this screen to pause through the
  // `pauseAndLeave` param. Drawer navigation waits for the pause to finish.
  useEffect(() => {
    if (!tourStarted) {
      leavingRef.current = false;
      return;
    }
    const pauseAndLeave = route.params?.pauseAndLeave;
    if (!pauseAndLeave) return;

    pauseTourState()
      .then((savedId) => {
        navigation.setParams({ pauseAndLeave: undefined });
        navigation.navigate('MyTour', {
          tourUpdate: {
            tourId: savedId || tourId || undefined,
            routeId: routeId,
            status: 'paused',
            updatedAt: new Date().toISOString(),
          },
        });
        finishDrawerTourPause(pauseAndLeave, true);
      })
      .catch(() => {
        finishDrawerTourPause(pauseAndLeave, false);
      });
  }, [navigation, pauseTourState, route.params?.pauseAndLeave, routeId, tourId, tourStarted]);

  const handleStopFavorite = async (place: FirebasePlace) => {
    if (isFavorite(place.id)) {
      await removeFromFavorites(place.id, 'Place');
      showInfo('Removed from Favorites', 'You have Removed from favorites successfully');
      return;
    }

    await addToFavorites({
      id: place.id,
      title: place.name,
      description: place.description || place.address || 'Location',
      rating: String(place.rating || 0),
      image: place.imageUrl || '',
      category: 'Place',
      routeName: 'RecommendationDetials',
      routeParams: { item: place },
      city_name: place.city_name,
      country: place.country,
    });
    const activeTourId = tourIdRef.current || tourId;
    if (activeTourId) {
      await recordTourFavoritedPlace(activeTourId, place.id).catch(() => { });
    }
    showSuccess('Added to Favorites', 'You have Added to favorites successfully');
  };

  const handleCurrentLocation = useCallback(async (zoom = true) => {
    const currentLoc = currentLocationRef.current;
    if (currentLoc && zoom) {
      cameraRef.current?.setCamera({
        centerCoordinate: currentLoc,
        zoomLevel: 15,
        animationDuration: 500,
        animationMode: 'easeTo',
      });
      setFollowMode('follow');
    }

    const getFix = (enableHighAccuracy: boolean) => new Promise<{
      coordinate: Coord;
      timestamp: number;
      accuracy: number;
    }>((resolve, reject) => {
      Geolocation.getCurrentPosition(
        (pos) => {
          const { longitude, latitude, accuracy } = pos.coords;
          if (
            !isFreshGpsPosition(pos) ||
            !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
            !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
            !Number.isFinite(accuracy) || accuracy <= 0 ||
            accuracy > MAX_ACCEPTED_GPS_ACCURACY_METERS
          ) {
            reject(new Error('No reliable GPS position'));
            return;
          }
          resolve({ coordinate: [longitude, latitude], timestamp: Number(pos.timestamp), accuracy });
        },
        reject,
        { enableHighAccuracy, timeout: enableHighAccuracy ? 5000 : 10000, maximumAge: 0 },
      );
    });

    try {
      if (!(await requestLocationPermission())) return;
      const fix = await getFix(true).catch(() => getFix(false));
      if (nativeLocationDisabledRef.current) return;
      if (applyLiveLocationFix(fix.coordinate, fix)) {
        lastMapLocationFixRef.current = fix;
      }
      const pos = currentLocationRef.current;
      if (zoom && pos) {
        cameraRef.current?.setCamera({
          centerCoordinate: pos,
          zoomLevel: 15,
          animationDuration: 500,
          animationMode: 'easeTo',
        });
        setFollowMode('follow');
      }
    } catch {
      // The live watcher can still provide a usable fix.
    }
  }, [applyLiveLocationFix]);

  const handleNavigationRecenter = useCallback(async () => {
    setSelectedStop(null);
    setSelectedEvent(null);
    setFollowMode('follow');
    setRecenterRequest(request => request + 1);

    if (!currentLocationRef.current) {
      await handleCurrentLocation(false);
      if (!currentLocationRef.current) {
        showInfo('Location unavailable', 'Waiting for your current GPS location.');
      }
    }
  }, [handleCurrentLocation]);

  useEffect(() => {
    handleCurrentLocation(false);
  }, [handleCurrentLocation]);

  // On a fresh install Android may still be resolving the first permission
  // dialog/GPS fix when the screen mounts. The recenter button works because
  // it retries this exact request later, so do the same automatically.
  useEffect(() => {
    if (!tourStarted && !routeDetails) return;

    let cancelled = false;
    const retryInitialLocation = async () => {
      // A cold Android GPS fix can need several seconds after permission is
      // granted. Retry automatically so the user never has to press recenter
      // just to start the first route.
      for (let attempt = 0; attempt < 8; attempt += 1) {
        if (cancelled || currentLocationRef.current) return;
        await handleCurrentLocation(false);
        if (cancelled || currentLocationRef.current) return;
        await new Promise<void>((resolve) => setTimeout(resolve, 2000));
      }
    };

    retryInitialLocation();
    return () => {
      cancelled = true;
    };
  }, [handleCurrentLocation, routeDetails, tourStarted]);

  const prepareVerification = async (
    destinationName: string,
    destinationCoordinate: [number, number],
  ): Promise<[number, number] | null> => {
    if (verificationLocationPendingRef.current) return null;
    verificationLocationPendingRef.current = true;
    setVerificationLocationPending(true);
    try {
      verificationGateFixRef.current = null;
      // Reuse a recent accurate watcher fix; request GPS only when that fix is
      // unavailable. The same helper is used before confirming the photo.
      const captureCoordinates = await getCoordinatesForVerification();
      if (!captureCoordinates) {
        const lastKnownFix = [lastAcceptedLocationFixRef.current, lastMapLocationFixRef.current]
          .sort((left, right) => (right?.timestamp ?? 0) - (left?.timestamp ?? 0))
          .find((fix) => fix &&
            Number.isFinite(fix.accuracy) &&
            fix.accuracy <= MAX_ACCEPTED_GPS_ACCURACY_METERS &&
            Date.now() - fix.timestamp <= 5 * 60_000);
        const lastKnownDistance = lastKnownFix
          ? distanceMetersBetween(lastKnownFix.coordinate, destinationCoordinate)
          : null;
        const distanceLabel = lastKnownDistance === null
          ? null
          : lastKnownDistance >= 1000
            ? `${(lastKnownDistance / 1000).toFixed(1)} km`
            : `${Math.round(lastKnownDistance)} m`;
        const message = nativeLocationDisabledRef.current
          ? 'Turn on your device location and allow Precise Location, then try again.'
          : lastKnownDistance !== null && lastKnownDistance > VISIT_DISTANCE_THRESHOLD_METERS
            ? `${destinationName} was about ${distanceLabel} from your last known location. We need an updated GPS reading to check the 100-meter limit. Try again when you are near the destination.`
            : 'We could not get a current, accurate location reading. Keep device location and Precise Location on, then try again.';
        CustomAlert.alert(
          'Location Not Ready',
          message,
          [{ text: 'OK', style: 'cancel' }],
        );
        return null;
      }

      setCurrentLocation(captureCoordinates);
      const distance = distanceMetersBetween(captureCoordinates, destinationCoordinate);
      if (distance > VISIT_DISTANCE_THRESHOLD_METERS) {
        CustomAlert.alert(
          'Too Far Away',
          `You must be within 100 meters of ${destinationName} to verify this location.`,
          [{ text: 'OK', style: 'cancel' }],
        );
        return null;
      }

      verificationGateFixRef.current = {
        coordinate: captureCoordinates,
        destinationCoordinate,
        checkedAt: Date.now(),
      };
      return captureCoordinates;
    } finally {
      verificationLocationPendingRef.current = false;
      setVerificationLocationPending(false);
    }
  };

  const getCoordinatesForVerification = async (
    destinationCoordinate?: [number, number],
  ): Promise<[number, number] | null> => {
    // The active GPS watcher already validates freshness and accuracy. Use its
    // recent fix instead of waiting for a second high-accuracy OS request.
    const liveFix = lastAcceptedLocationFixRef.current;
    if (
      !nativeLocationDisabledRef.current &&
      liveFix &&
      Date.now() - liveFix.timestamp <= MAX_INITIAL_FIX_AGE_MS &&
      liveFix.accuracy <= MAX_ACCEPTED_GPS_ACCURACY_METERS
    ) {
      return liveFix.coordinate;
    }

    // On Android the foreground location service can keep a fresh fix even
    // while the camera modal has paused the JS watcher.
    const nativeStatus = await getNativeTourLocationStatus();
    if (nativeStatus?.locationEnabled === false) {
      nativeLocationDisabledRef.current = true;
      return null;
    }
    if (nativeStatus?.locationEnabled === true) {
      nativeLocationDisabledRef.current = false;
    }
    const nativeTimestamp = Number(nativeStatus?.timestamp);
    const nativeAccuracy = Number(nativeStatus?.accuracy);
    const nativeLatitude = Number(nativeStatus?.latitude);
    const nativeLongitude = Number(nativeStatus?.longitude);
    if (
      nativeStatus &&
      nativeTimestamp > 0 &&
      Date.now() - nativeTimestamp <= MAX_INITIAL_FIX_AGE_MS &&
      Number.isFinite(nativeAccuracy) &&
      nativeAccuracy <= MAX_ACCEPTED_GPS_ACCURACY_METERS &&
      Number.isFinite(nativeLatitude) &&
      Number.isFinite(nativeLongitude)
    ) {
      return [nativeLongitude, nativeLatitude];
    }

    // The map may have just obtained a valid network-assisted fix while its
    // high-accuracy watcher is still waiting for a satellite fix.
    const mapFix = lastMapLocationFixRef.current;
    if (
      !nativeLocationDisabledRef.current &&
      mapFix &&
      Date.now() - mapFix.timestamp <= VERIFICATION_MAP_FIX_MAX_AGE_MS &&
      Number.isFinite(mapFix.accuracy) &&
      mapFix.accuracy <= MAX_ACCEPTED_GPS_ACCURACY_METERS
    ) {
      return mapFix.coordinate;
    }

    // Camera/confirmation can pause the JS GPS watcher. The location that
    // opened this exact stop's camera remains usable briefly if neither live
    // source has a newer fix and the device's location service is still on.
    const gateFix = verificationGateFixRef.current;
    if (
      destinationCoordinate &&
      !nativeLocationDisabledRef.current &&
      gateFix &&
      Date.now() - gateFix.checkedAt <= VERIFICATION_GATE_FIX_MAX_AGE_MS &&
      gateFix.destinationCoordinate[0] === destinationCoordinate[0] &&
      gateFix.destinationCoordinate[1] === destinationCoordinate[1]
    ) {
      return gateFix.coordinate;
    }

    const permitted = await requestLocationPermission();
    if (!permitted) {
      console.warn('[MyTourStart] Verification location permission unavailable');
      return null;
    }

    return waitForVerificationLocation()
      .then((coordinate) => {
        if (nativeLocationDisabledRef.current) return null;
        return coordinate;
      })
      .catch(() => null);
  };

  // The highlighted destination pin sits above the regular stop marker. Send
  // its tap to the same small details card as a normal marker; the user then
  // chooses Confirm Visit before the camera opens.
  const handleActiveDestinationPress = () => {
    const stop = nearestPendingStop;
    if (!stop || isStopComplete(stop)) return;
    handleMarkerPress(stop);
  };

  const handlePauseTour = async () => {
    if (isCompletedTour || isPausingTour) {
      return;
    }
    setIsPausingTour(true);
    try {
      const savedId = await pauseTourState();
      navigation.navigate('MyTour', {
        tourUpdate: {
          tourId: savedId || tourId || undefined,
          routeId: routeId,
          status: 'paused',
          updatedAt: new Date().toISOString(),
        },
      });
    } finally {
      if (routeScreenMountedRef.current) {
        setIsPausingTour(false);
      }
    }
  };


  const offerLocationVerification = (
    destination: Coord,
    photoIssue: 'blurry' | 'missing_identifiers',
    complete: (coords: Coord, verifiedByLocation: boolean) => Promise<boolean>,
  ) => ({
    verified: false as const,
    reason: photoIssue === 'blurry'
      ? 'The photo is too blurry to confirm the stop.'
      : 'The photo does not show enough identifiable features to confirm the stop.',
    continueWithLocation: async (): Promise<boolean | VerificationFailure> => {
      const coords = await getCurrentPositionAsync(8_000, 35).catch(() => null);
      if (!coords || nativeLocationDisabledRef.current ||
        !coords.every(Number.isFinite) || Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90) {
        return {
          verified: false,
          retryable: true,
          reason: 'Could not confirm your precise location. Turn on Precise Location and try again.',
        };
      }
      if (distanceMetersBetween(coords, destination) > VISIT_DISTANCE_THRESHOLD_METERS) {
        return {
          verified: false,
          retryable: true,
          reason: 'Move within 100 meters of this stop to confirm your visit.',
        };
      }
      return complete(coords, true);
    },
  });

  const handleEventVerification = async (imageUri: string) => {
    const event = scanTargetEvent || selectedEvent || selectedStop?.event;
    if (!event) {
      return false;
    }

    const eventMeta = event as any;
    const eventCoordinate: [number, number] = [
      Number(event.coordinates?.longitude || 0),
      Number(event.coordinates?.latitude || 0),
    ];
    const locationCheckStartedAt = Date.now();
    const [isOnline, captureCoordinates] = await Promise.all([
      checkInternetConnection(),
      ALLOW_ANY_IMAGE_FOR_TESTING
        ? Promise.resolve(currentLocation || eventCoordinate)
        : getCoordinatesForVerification(eventCoordinate),
    ]);
    console.log('[MyTourStart] Event verification prerequisites:', {
      elapsedMs: Date.now() - locationCheckStartedAt,
      hasCoordinates: Boolean(captureCoordinates),
    });
    if (!isOnline) {
      return {
        verified: false,
        retryable: true,
        reason: 'No internet connection. Please reconnect and retry with the same photo.',
      } satisfies VerificationFailure;
    }

    const captureDistanceMeters = captureCoordinates
      ? distanceMetersBetween(captureCoordinates, eventCoordinate)
      : undefined;
    if (!ALLOW_ANY_IMAGE_FOR_TESTING && !captureCoordinates) {
      return {
        verified: false,
        retryable: true,
        reason: 'Could not confirm your location right now. Check that Precise Location is enabled, then retry with the same photo.',
      } satisfies VerificationFailure;
    }
    if (!ALLOW_ANY_IMAGE_FOR_TESTING && captureDistanceMeters !== undefined && captureDistanceMeters > VISIT_DISTANCE_THRESHOLD_METERS) {
      return {
        verified: false,
        reason: `You must be within 100 meters of ${event.title} to verify this location.`,
      } satisfies VerificationFailure;
    }
    const aiMatch = await verifyPlaceImageMatch({
      title: event.title,
      location: eventMeta.location || event.address || event.city_name || event.country,
      imageUrl: eventMeta.imageUrl || event.coverImage || '',
      targetCoordinates: eventCoordinate,
      captureCoordinates: captureCoordinates || undefined,
      captureDistanceMeters,
      verificationRadius: VISIT_DISTANCE_THRESHOLD_METERS,
    }, imageUri, { connectivityChecked: true });
    const eventLocationMatched = Boolean(
      captureCoordinates &&
      captureDistanceMeters !== undefined &&
      captureDistanceMeters <= VISIT_DISTANCE_THRESHOLD_METERS,
    );

    const complete = async (coords: Coord, verifiedByLocation: boolean) => {
      try {
        const visitedAt = new Date().toISOString();
        const nextEventProgress = {
          ...(eventProgress || {}),
          [event.id]: {
            ...((eventProgress || {})[event.id] || {}),
            attended: true,
            visited: true,
            visitedAt,
            proofImageUri: imageUri,
            verifiedByGemini: aiMatch.matched,
            verifiedByLocation,
            verificationConfidence: aiMatch.confidence,
          },
        };

        // Persist updated event progress immediately so event shows as visited
        // in `all_places` when saved to Firestore.
        const activePlaceStops = tourStops.map((stop) => stop.place!).filter(Boolean);
        const placesToSave =
          orderedPlacesForSave.length > 0 ? orderedPlacesForSave : activePlaceStops;

        const nextCurrentStopIndex = placesToSave.findIndex(
          (place) => !placeProgress[place.id]?.visited
        );

        // Check if all places AND events are complete
        const checkRemainingPlaces = activePlaceStops.filter((place) => {
          const progress = placeProgress[place.id];
          return !(progress?.visited && isVerifiedVisit(progress));
        });
        const checkRemainingEvents = (routeDetails?.events || []).filter((event) => {
          const eventProg = nextEventProgress[event.id];
          return !Boolean((eventProg?.attended && isVerifiedVisit(eventProg)) || eventProg?.expired);
        });
        const computedStatus = (checkRemainingPlaces.length === 0 && checkRemainingEvents.length === 0) ? 'completed' : 'active';

        const eventSaveStartedAt = Date.now();
        const savedId = await saveUserTour({
          tourId: tourIdRef.current,
          userId: user?.id || '',
          userName: user?.name || '',
          userEmail: user?.email || '',
          route: routeDetails!.route,
          title: route.params?.tourName || routeDetails!.route.name,
          places: placesToSave,
          events: routeDetails!.events,
          placeProgress,
          eventProgress: nextEventProgress,
          currentStopIndex:
            nextCurrentStopIndex < 0 ? placesToSave.length : nextCurrentStopIndex,
          isEdited,
          status: computedStatus,
          startedAt: startedAt || new Date().toISOString(),
          completedAt: computedStatus === 'completed' ? new Date().toISOString() : null,
          navigableRoute: allStopsForPersistence.map((stop, i) => ({
            order: i + 1,
            kind: stop.place ? 'place' : 'event',
            stop_id: stop.place ? stop.place.id : stop.event ? stop.event.id : '',
          })),
          allPlacesAndEvents: buildAllPlacesArray(allStopsForPersistence),
        });
        console.log('[MyTourStart] Verified event save:', {
          elapsedMs: Date.now() - eventSaveStartedAt,
        });
        if (savedId) {
          tourIdRef.current = savedId;
          setTourId(savedId);
        }

        preserveCurrentActiveLeg();
        setEventProgress(nextEventProgress);
        setSelectedEvent(null);
        setSelectedStop(null);
        setTourOrigin((prev) => prev || coords);
        setCurrentLocation(coords);
        showSuccess('Event Attended', `You checked in at ${event.title}.`);
        if (savedId) void recordInboxNotification(user?.id, {
          id: `event-visit:${savedId}:${event.id}`,
          title: 'Event attended',
          body: `You checked in at ${event.title}.`,
        });

        // Show completion modal if tour is now complete
        if (computedStatus === 'completed') {
          setRoadSegments([]);
          setAirSegments([]);
          setAccessSegmentsByLeg([]);
          setRouteLegMetrics([]);
          roadSegmentsRef.current = [];
          airSegmentsRef.current = [];
          accessSegmentsByLegRef.current = [];
          routeLegMetricsRef.current = [];
          setTourStarted(false);
          setTourActionVisible(false);
          setIsCompletedTour(true);
          setTourCompletedVisible(true);
        }

        return true;
      } catch {
        showError(
          'Verification Failed',
          'Unable to verify your location right now.'
        );
        return false;
      }
    };

    if (aiMatch.photoIssue && eventLocationMatched && !ALLOW_ANY_IMAGE_FOR_TESTING) {
      return offerLocationVerification(eventCoordinate, aiMatch.photoIssue, complete);
    }
    if (!ALLOW_ANY_IMAGE_FOR_TESTING && (!aiMatch.matched || !eventLocationMatched)) {
      return {
        verified: false,
        retryable: aiMatch.retryable,
        reason: aiMatch.reason || getVerificationFailureMessage(
          event.title,
          aiMatch.matched,
          eventLocationMatched,
          Boolean(captureCoordinates),
        ),
      } satisfies VerificationFailure;
    }

    const coords = ALLOW_ANY_IMAGE_FOR_TESTING
      ? currentLocation || eventCoordinate
      : captureCoordinates;
    return coords ? complete(coords, false) : false;
  };

  const handleVisitVerification = async (imageUri: string) => {
    if (scanForEvent || selectedStop?.event) {
      return handleEventVerification(imageUri);
    }

    const place = selectedStop?.place;
    if (!selectedStop || !place) {
      return false;
    }

    const locationCheckStartedAt = Date.now();
    const [isOnline, captureCoordinates] = await Promise.all([
      checkInternetConnection(),
      ALLOW_ANY_IMAGE_FOR_TESTING
        ? Promise.resolve(currentLocation || selectedStop.coordinate)
        : getCoordinatesForVerification(selectedStop.coordinate),
    ]);
    console.log('[MyTourStart] Place verification prerequisites:', {
      elapsedMs: Date.now() - locationCheckStartedAt,
      hasCoordinates: Boolean(captureCoordinates),
    });
    if (!isOnline) {
      return {
        verified: false,
        retryable: true,
        reason: 'No internet connection. Please reconnect and retry with the same photo.',
      } satisfies VerificationFailure;
    }

    const placeMeta = place as any;
    const captureDistanceMeters = captureCoordinates
      ? distanceMetersBetween(captureCoordinates, selectedStop.coordinate)
      : undefined;
    if (!ALLOW_ANY_IMAGE_FOR_TESTING && !captureCoordinates) {
      return {
        verified: false,
        retryable: true,
        reason: 'Could not confirm your location right now. Check that Precise Location is enabled, then retry with the same photo.',
      } satisfies VerificationFailure;
    }
    if (!ALLOW_ANY_IMAGE_FOR_TESTING && captureDistanceMeters !== undefined && captureDistanceMeters > VISIT_DISTANCE_THRESHOLD_METERS) {
      return {
        verified: false,
        reason: `You must be within 100 meters of ${place.name} to verify this location.`,
      } satisfies VerificationFailure;
    }
    const aiMatch = await verifyPlaceImageMatch({
      title: place.name,
      location: place.address || place.city_name || place.country,
      imageUrl: place.imageUrl || placeMeta.image || placeMeta.coverImage || '',
      targetCoordinates: selectedStop.coordinate,
      captureCoordinates: captureCoordinates || undefined,
      captureDistanceMeters,
      verificationRadius: VISIT_DISTANCE_THRESHOLD_METERS,
    }, imageUri, { connectivityChecked: true });

    const placeLocationMatched = Boolean(
      captureCoordinates &&
      captureDistanceMeters !== undefined &&
      captureDistanceMeters <= VISIT_DISTANCE_THRESHOLD_METERS,
    );

    const complete = async (coords: Coord, verifiedByLocation: boolean) => {
      try {
        // Gate confirmation by the SAME ordering used everywhere else
        // (optimized road-distance order). Straight-line nearest gives a
        // different answer in cities and confuses the user — e.g. the beep
        // fires at Urdu Bazar but a straight-line check insists Mall Road
        // is "nearer" because km distance is smaller.
        const expectedNextStop = orderedRemainingStops[0];

        if (expectedNextStop && expectedNextStop.id !== selectedStop.id) {
          showInfo(
            'Next Stop First',
            `Please confirm your next stop in route order first: ${expectedNextStop.title}.`
          );
          return false;
        }

        const visitedAt = new Date().toISOString();
        const pointsEarned = Number(place.points || 10);
        const nextProgress = {
          ...placeProgress,
          [selectedStop.id]: {
            ...placeProgress[selectedStop.id],
            visited: true,
            visitedAt,
            proofImageUri: imageUri,
            pointsEarned,
            verifiedByGemini: aiMatch.matched,
            verifiedByLocation,
            verificationConfidence: aiMatch.confidence,
            addedByUser:
              placeProgress[selectedStop.id]?.addedByUser ||
              extraPlaceIds.includes(selectedStop.id),
          },
        };

        const nextStartedAt = startedAt || new Date().toISOString();
        let savedTourId: string | null = tourId;
        const saveStartedAt = Date.now();
        try {
          savedTourId = await persistTourIfNeeded(nextProgress, nextStartedAt, undefined, verifiedByLocation);
        } catch (error) {
          if (!ALLOW_ANY_IMAGE_FOR_TESTING) {
            throw error;
          }
        } finally {
          console.log('[MyTourStart] Verified visit save:', {
            elapsedMs: Date.now() - saveStartedAt,
          });
        }

        setTourOrigin((prev) => prev || coords);
        setCurrentLocation(coords);
        preserveCurrentActiveLeg();
        setPlaceProgress(nextProgress);
        setTourStarted(true);
        setStartedAt(nextStartedAt);

        if (savedTourId) void recordInboxNotification(user?.id, {
          id: `place-visit:${savedTourId}:${place.id}`,
          title: 'Visit completed',
          body: `You verified your visit to ${place.name}.`,
        });

        if (user?.id && savedTourId && pointsEarned > 0) {
          // The tour visit is already saved. Points are independent bookkeeping;
          // do not leave the confirmation spinner up for a second network write.
          addUserVisitPoints({
            userId: user.id,
            tourId: savedTourId,
            placeId: place.id,
            pointsToAdd: pointsEarned,
          }).then(() => {
            dispatch(setUserPoints((user.points || 0) + pointsEarned));
          }).catch((err) => {
            console.warn('[MyTourStart] failed to add visit points', err);
          });
        }
        // Check if all places and events are now complete with the updated progress
        // A better approach: recalculate what remaining stops would be with the new progress
        const checkRemainingStops = tourStops.filter((stop) => {
          const progress = nextProgress[stop.id];
          return !(progress?.visited && isVerifiedVisit(progress));
        });
        const checkRemainingEvents = (routeDetails?.events || []).filter((event) => {
          const eventProg = eventProgress[event.id];
          return !Boolean((eventProg?.attended && isVerifiedVisit(eventProg)) || eventProg?.expired);
        });
        const allDone = checkRemainingStops.length === 0 && checkRemainingEvents.length === 0;

        if (allDone) {
          setRoadSegments([]);
          setAirSegments([]);
          setAccessSegmentsByLeg([]);
          setRouteLegMetrics([]);
          roadSegmentsRef.current = [];
          airSegmentsRef.current = [];
          accessSegmentsByLegRef.current = [];
          routeLegMetricsRef.current = [];
          setTourStarted(false);
          setTourActionVisible(false);
          setIsCompletedTour(true);
          setTourCompletedVisible(true);
        }

        return true;
      } catch {
        showError(
          'Verification Failed',
          'Unable to verify your location right now.'
        );
        return false;
      }
    };

    if (aiMatch.photoIssue && placeLocationMatched && !ALLOW_ANY_IMAGE_FOR_TESTING) {
      return offerLocationVerification(selectedStop.coordinate, aiMatch.photoIssue, complete);
    }
    if (!ALLOW_ANY_IMAGE_FOR_TESTING && (!aiMatch.matched || !placeLocationMatched)) {
      return {
        verified: false,
        retryable: aiMatch.retryable,
        reason: aiMatch.reason || getVerificationFailureMessage(
          place.name,
          aiMatch.matched,
          placeLocationMatched,
          Boolean(captureCoordinates),
        ),
      } satisfies VerificationFailure;
    }

    const coords = ALLOW_ANY_IMAGE_FOR_TESTING
      ? currentLocation || selectedStop.coordinate
      : captureCoordinates;
    return coords ? complete(coords, false) : false;
  };

  const centerCoordinate = useMemo<[number, number]>(() => {
    return currentLocation || orderedPlaceStops[0]?.coordinate || [-118.3014, 34.063];
  }, [currentLocation, orderedPlaceStops]);

  if (loading) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator size="large" color={COLORS.BUTTON_COLOR} />
      </View>
    );
  }
  if (loadError) {
    return (
      <View style={styles.loadingScreen}>
        <Text style={styles.tourLoadError}>{loadError}</Text>
        <ActionTouchable
          accessibilityRole="button"
          style={styles.tourLoadRetry}
          onPress={() => setLoadAttempt((attempt) => attempt + 1)}
        >
          <Text style={styles.tourLoadRetryText}>Retry opening tour</Text>
        </ActionTouchable>
        <ActionTouchable accessibilityRole="button" onPress={() => navigation.goBack()}>
          <Text style={styles.tourLoadBackText}>Back to My Tours</Text>
        </ActionTouchable>
      </View>
    );
  }
  return (
    <View style={styles.container}>
      <TopHeader title="My Tour" onBack={isCompletedTour ? navigation.goBack : undefined} />
      <View style={styles.background}>
        <View
          style={styles.mapContainer}
          onLayout={({ nativeEvent: { layout: { width, height } } }) => {
            setMapSize(previous => previous.width === width && previous.height === height
              ? previous : { width, height });
          }}
        >
          {Config.MAPBOX_TOKEN && mapReady ? (
            <Mapbox.MapView
              ref={mapRef}
              style={styles.map}
              styleURL={Mapbox.StyleURL.Street}
              projection="mercator"
              logoEnabled={false}
              attributionEnabled={false}
              compassEnabled={false}
              scaleBarEnabled={false}
              rotateEnabled
              pitchEnabled
              scrollEnabled
              zoomEnabled
              surfaceView={false}
              onDidFinishLoadingMap={() => {
                setNativeMapReady(true);
              }}
              onDidFinishLoadingStyle={() => {
                // On a fresh Android install the style can finish after the
                // map event. Either event is sufficient to safely issue the
                // first camera update.
                setNativeMapReady(true);
              }}
              onMapLoadingError={() => {
                console.warn('[MyTourStart] Mapbox loading error');
              }}
              onCameraChanged={(state) => {
                if (state.gestures.isGestureActive && followMode === 'follow') {
                  setFollowMode('free');
                }
                if (state.gestures.isGestureActive || followMode === 'free') {
                  const heading = state.properties.heading;
                  setBrowseHeading(previous =>
                    headingDifferenceDegrees(previous, heading) >= 1 ? heading : previous);
                }
                if (selectedStop) {
                  updateSelectedStopPosition(selectedStop).catch(() => { });
                }
              }}
              onPress={() => {
                setSelectedStop(null);
                setSelectedEvent(null);
              }}
            >
              <Mapbox.Camera
                ref={cameraRef}
                // Mapbox's built-in follow uses unfiltered native GPS and can
                // jump while a car is stopped. The controlled camera effect
                // follows the validated `currentLocation` instead.
                followUserLocation={false}
                defaultSettings={{
                  centerCoordinate,
                  zoomLevel: 12.6,
                  pitch: 0,
                  heading: 0,
                }}
                animationMode="easeTo"
                animationDuration={900}
              />

              {Platform.OS === 'ios' && (
                <Mapbox.UserLocation visible={false} onUpdate={handleIOSMapLocation} />
              )}

              {(!isCompletedTour || completedRouteStatus === 'ready') && completedAccessConnectorDots.features.length > 0 && (
                <Mapbox.ShapeSource id="completedAccessRouteDots" shape={completedAccessConnectorDots}>
                  <Mapbox.CircleLayer id="completedAccessRouteDotsLayer" style={accessConnectorDotLayerStyle} />
                </Mapbox.ShapeSource>
              )}

              {!isCompletedTour && accessConnectorDots.features.length > 0 && (
                <Mapbox.ShapeSource key={`access-route-${routeGeometryVersion}`} id="tourAccessRouteDots" shape={accessConnectorDots}>
                  <Mapbox.CircleLayer id="tourAccessRouteDotsLayer" style={accessConnectorDotLayerStyle} />
                </Mapbox.ShapeSource>
              )}

              {!isCompletedTour && routeLine.features.length > 0 && (
                <Mapbox.ShapeSource
                  key={`future-route-${routeGeometryVersion}`}
                  id="tourRouteLine"
                  shape={routeLine}
                >
                  <Mapbox.LineLayer
                    id="tourRouteLineLayer"
                    filter={['!', ['has', 'approximate']]}
                    style={activeRouteLine.features.length ? laterRouteOutlineStyle : pendingRouteLineLayerStyle}
                  />
                  <Mapbox.LineLayer
                    id="approximateTourRouteLineLayer"
                    filter={['has', 'approximate']}
                    style={activeRouteLine.features.length ? laterApproximateRouteStyle : approximateRouteLineLayerStyle}
                  />
                </Mapbox.ShapeSource>
              )}

              {!isCompletedTour && activeRouteLine.features.length > 0 && (
                <Mapbox.ShapeSource
                  key={`active-route-${routeGeometryVersion}`}
                  id="activePendingRouteLine"
                  shape={activeRouteLine}
                >
                  <Mapbox.LineLayer
                    id="activePendingRouteLineLayer"
                    filter={['==', ['get', 'approximate'], false]}
                    style={activeRouteOutlineStyle}
                  />
                  <Mapbox.LineLayer
                    id="approximateActiveRouteLineLayer"
                    filter={['==', ['get', 'approximate'], true]}
                    style={approximateRouteLineLayerStyle}
                  />
                </Mapbox.ShapeSource>
              )}

              {(!isCompletedTour || completedRouteStatus === 'ready') && completedRouteLine.features.length > 0 && (
                <Mapbox.ShapeSource id="completedTourRouteLine" shape={completedRouteLine}>
                  <Mapbox.LineLayer id="completedTourRouteCasing" style={completedRouteCasingStyle} />
                  <Mapbox.LineLayer id="completedTourRouteLineLayer" style={completedRouteFillStyle} />
                </Mapbox.ShapeSource>
              )}

              {(!isCompletedTour || completedRouteStatus === 'ready') && actualTravelledOffRoadDots.features.length > 0 && (
                <Mapbox.ShapeSource id="actualTravelledOffRoadDots" shape={actualTravelledOffRoadDots}>
                  <Mapbox.CircleLayer
                    id="actualTravelledOffRoadDotsLayer"
                    style={travelledOffRoadDotLayerStyle}
                  />
                </Mapbox.ShapeSource>
              )}

              {shouldShowTourStartMarker && tourOrigin ? (
                <Mapbox.PointAnnotation
                  id="tourStartMarker"
                  coordinate={[...tourOrigin]}
                  anchor={{ x: 0.5, y: 0.5 }}
                >
                  <View style={tourStartMarkerStyles.outer} pointerEvents="none">
                    <View style={tourStartMarkerStyles.inner} />
                  </View>
                </Mapbox.PointAnnotation>
              ) : null}

              {distanceLabels.features.length > 0 && (
                <Mapbox.ShapeSource id="distanceLabels" shape={distanceLabels}>
                  <Mapbox.SymbolLayer id="distanceLabelLayer" style={distanceLabelStyle} />
                </Mapbox.ShapeSource>
              )}

              {/* Stop name labels — native Mapbox rendering, visible at every zoom level */}
              <Mapbox.ShapeSource id="unvisitedStopLabels" shape={unvisitedStopLabels}>
                <Mapbox.SymbolLayer id="unvisitedStopNameLayer" style={stopNameLabelStyle} />
              </Mapbox.ShapeSource>
              <Mapbox.ShapeSource id="visitedStopLabels" shape={visitedStopLabels}>
                <Mapbox.SymbolLayer id="visitedStopNameLayer" style={visitedStopNameLabelStyle} />
              </Mapbox.ShapeSource>

              {tourStops.map((stop) => {
                const visited = Boolean(placeProgress[stop.id]?.visited);
                const isNextPending =
                  !visited && nearestPendingStop?.id === stop.id;
                return (
                  <Mapbox.MarkerView
                    key={stop.id}
                    id={stop.id}
                    coordinate={[...stop.coordinate]}
                    anchor={{ x: 0.5, y: 1 }}
                    allowOverlap
                    allowOverlapWithPuck
                  >
                    <ActionTouchable
                      activeOpacity={0.8}
                      onPress={() => handleMarkerPress(stop)}
                      style={styles.markerTapArea}
                    >
                      {visited ? (
                        <GrayMapIcon width={35} height={46} />
                      ) : isNextPending ? (
                        <PulsingPin />
                      ) : (
                        <BlueMapIcon width={35} height={46} />
                      )}
                    </ActionTouchable>
                  </Mapbox.MarkerView>
                );
              })}

              {tourStarted
                ? activeTodayEventStops.filter((stop) => !(tourStarted && nearestPendingStop?.id === stop.id)).map((stop) => (
                    <Mapbox.MarkerView
                      key={`event-${stop.id}`}
                      id={`event-${stop.id}`}
                      coordinate={[...stop.coordinate]}
                      anchor={{ x: 0.5, y: 0.5 }}
                      allowOverlap
                      allowOverlapWithPuck
                    >
                      <ActionTouchable
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        accessibilityLabel={`Show event ${stop.title}`}
                        onPress={() => handleMarkerPress(stop)}
                        style={styles.markerTapArea}
                      >
                        <MarkerPulse centered color={EVENT_MARKER_COLOR} />
                        <View style={styles.eventMarker}>
                          <EventMarkerIcon event={stop.event!} />
                        </View>
                      </ActionTouchable>
                    </Mapbox.MarkerView>
                ))
                : null}

              {tourStarted
                ? expiredTodayEventStops.map((stop) => (
                  <Mapbox.MarkerView
                    key={`event-expired-${stop.id}`}
                    id={`event-expired-${stop.id}`}
                    coordinate={[...stop.coordinate]}
                    anchor={{ x: 0.5, y: 0.5 }}
                    allowOverlap
                    allowOverlapWithPuck
                  >
                    <ActionTouchable
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel={`Show passed event ${stop.title}`}
                      onPress={() => handleMarkerPress(stop)}
                      style={styles.markerTapArea}
                    >
                      <MarkerPulse centered color="#EAB308" />
                      <View style={styles.eventMarker}>
                        <EventMarkerIcon event={stop.event!} />
                      </View>
                    </ActionTouchable>
                  </Mapbox.MarkerView>
                ))
                : null}

              {tourStarted
                ? completedTodayEventStops.map((stop) => (
                  <Mapbox.MarkerView
                    key={`event-completed-${stop.id}`}
                    id={`event-completed-${stop.id}`}
                    coordinate={[...stop.coordinate]}
                    anchor={{ x: 0.5, y: 0.5 }}
                    allowOverlap
                    allowOverlapWithPuck
                  >
                    <ActionTouchable
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel={`Show completed event ${stop.title}`}
                      onPress={() => handleMarkerPress(stop)}
                      style={styles.markerTapArea}
                    >
                      <MarkerPulse centered color="#9AA3AF" />
                      <View style={styles.eventMarker}>
                        <EventMarkerIcon event={stop.event!} />
                      </View>
                    </ActionTouchable>
                  </Mapbox.MarkerView>
                ))
                : null}

              {currentLocation && currentMarkerNeedsStandalonePin ? (
                <Mapbox.MarkerView
                  id="currentUserLocationMarker"
                  coordinate={[
                    ...(snappedUserLocation || (tourStarted ? currentLocation : displayedUserLocation) || currentLocation),
                  ]}
                  anchor={{ x: 0.5, y: 0.5 }}
                  allowOverlap
                  allowOverlapWithPuck
                  isSelected
                  style={styles.currentUserLocationMarker}
                >
                  <UserHeadingMarker
                    rotation={
                      tourStarted && followMode === 'follow'
                        ? ((userHeading - cameraHeading + 360) % 360)
                        : (((tourStarted ? userHeading : deviceHeading ?? userHeading) -
                          browseHeading + 360) % 360)
                    }
                  />
                </Mapbox.MarkerView>
              ) : null}

              {tourStarted && nearestPendingStop ? (
                <Mapbox.MarkerView
                  id="activeDestinationMarker"
                  coordinate={[...nearestPendingStop.coordinate]}
                  anchor={{ x: 0.5, y: nearestPendingStop.event ? 0.5 : 1 }}
                  allowOverlap
                  allowOverlapWithPuck
                >
                  <ActionTouchable
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={`Show ${nearestPendingStop.title}`}
                    onPress={handleActiveDestinationPress}
                    style={[styles.markerTapArea, styles.activeDestinationMarker]}
                  >
                    {nearestPendingStop.event ? (
                      <>
                        <MarkerPulse centered color={EVENT_MARKER_COLOR} />
                        <View style={styles.eventMarker}>
                          <EventMarkerIcon event={nearestPendingStop.event} />
                        </View>
                      </>
                    ) : <PulsingPin />}
                  </ActionTouchable>
                </Mapbox.MarkerView>
              ) : null}
            </Mapbox.MapView>
          ) : (
            <View style={styles.mapFallback}>
              <Text style={styles.mapFallbackText}>
                {Config.MAPBOX_TOKEN ? 'Loading map...' : 'Mapbox token missing'}
              </Text>
            </View>
          )}
        </View>

        {isCompletedTour && completedRouteStatus !== 'ready' && (
          <View style={styles.locationLoadingOverlay}>
            {completedRouteStatus === 'loading' ? (
              <>
                <ActivityIndicator size="small" color={COLORS.BUTTON_COLOR} />
                <Text style={styles.locationLoadingText}>Loading completed route…</Text>
              </>
            ) : (
              <ActionTouchable
                accessibilityRole="button"
                onPress={() => setCompletedRouteRetry(attempt => attempt + 1)}
              >
                <Text style={styles.locationLoadingText}>Could not load the full route. Tap to retry.</Text>
              </ActionTouchable>
            )}
          </View>
        )}

        {tourStarted && locationStatusChecked && !currentLocation && !locationUnavailable ? (
          <View style={styles.locationLoadingOverlay} pointerEvents="none">
            <ActivityIndicator size="small" color={COLORS.BUTTON_COLOR} />
            <Text style={styles.locationLoadingText}>Getting your current location…</Text>
          </View>
        ) : null}

        {tourStarted && nearestPendingStop && currentLocation ? (
          <NextStopBanner
            compact={compactNavigation}
            onLayout={({ nativeEvent: { layout } }) => setBannerBottom(layout.y + layout.height)}
            stopName={nearestPendingStop.title}
            distanceMeters={
              navigationProgress?.nextStopDistanceMeters ??
              distanceMetersBetween(currentLocation, nearestPendingStop.coordinate)
            }
          />
        ) : null}

        {tourStarted ? (
          <NavigationSummaryCard
            compact={compactNavigation}
            onLayout={({ nativeEvent: { layout } }) => setSummaryHeight(layout.height)}
            arrivalTime={estimatedArrivalTime}
            remainingDurationSeconds={navigationProgress?.totalDurationSeconds}
            remainingDistanceMeters={navigationProgress?.totalDistanceMeters}
            totalLocations={allStopsForPersistence.length}
            remainingLocations={orderedRemainingStops.length}
            isPausing={isPausingTour}
            onPause={handlePauseTour}
            loadingMessage={!currentLocation ? 'Waiting for an accurate GPS fix…' : undefined}
            errorMessage={!currentLocation
              ? locationUnavailable
                ? 'Location unavailable. Turn on Precise Location and retry.'
                : gpsFixWaitExpired
                  ? 'GPS fix is taking too long. Please retry.'
                  : undefined
              : routeCalculationError?.stopsKey === pendingRouteStopsKey
                ? routeCalculationError.message
                : undefined}
            onRetry={retryRouteCalculation}
            bottomInset={safeAreaInsets.bottom}
          />
        ) : null}

        {tourStarted ? (
          <RecenterButton
            active={followMode === 'free'}
            bottomOffset={summaryBottom + 12}
            onPress={handleNavigationRecenter}
          />
        ) : null}

        {!tourStarted ? (
          <View style={styles.distancePill}>
            <Text style={styles.distancePillText}>
              {routeDistanceKm > 0 ? `${routeDistanceKm.toFixed(1)} km route` : 'Route loading'}
            </Text>
          </View>
        ) : null}

        {!tourStarted ? (
          <ActionTouchable
            activeOpacity={0.85}
            style={styles.currentLocationBtn}
            onPress={() => handleCurrentLocation()}
          >
            <View style={styles.currentLocationOuter}>
              <View style={styles.currentLocationInner} />
            </View>
          </ActionTouchable>
        ) : null}

        {selectedStop && (
          <ActionTouchable
            activeOpacity={1}
            onPress={() => { }}
            style={[
              styles.detailCard,
              styles.detailCardPosition,
              { left: cardPosition.x, top: cardPosition.y },
            ]}
          >
            <View style={styles.topRow}>
              <ImageBackground
                source={{ uri: selectedStop.place?.imageUrl || currentRoute.image }}
                style={styles.cardImage}
              >

                <View style={styles.pill}>
                  <WhiteFork width={10} height={10} />
                  <Text style={styles.pillText}>Location</Text>
                </View>
                <ActionTouchable
                  onPress={() =>
                    selectedStop.place && handleStopFavorite(selectedStop.place)
                  }
                  style={{ marginTop: 8, marginRight: 8 }}
                >
                  {selectedStop.place && isFavorite(selectedStop.place.id) ? (
                    <RedHeartIcon width={16} height={16} />
                  ) : (
                    <WhiteHeart width={16} height={16} />
                  )}
                </ActionTouchable>
              </ImageBackground>
            </View>

            <View style={styles.textBlock}>
              <Text style={styles.cardTitle}>{selectedStop.title}</Text>
              <Text style={styles.cardSubtitle}
                numberOfLines={expanded ? undefined : 3}
              >
                {selectedStop.place?.description || selectedStop.place?.address || 'Favorite place'}
              </Text>
              <ActionTouchable onPress={() => setExpanded(!expanded)}>
                <Text style={styles.readMore}>
                  {expanded ? "Show Less" : "Read More"}
                </Text>
              </ActionTouchable>
            </View>

            <View style={styles.divider} />

            <View style={styles.infoRow}>
              <View style={styles.infoItem}>
                <StarIcon width={9} height={9} />
                <Text style={styles.infoText}>{String(selectedStop.place?.rating || 0)}</Text>
              </View>
              <View style={styles.infoItem}>
                <LocationIcon width={8} height={8} />
                <Text style={styles.infoText}>{selectedStop.place?.city_name || routeDetails?.route.city_name}</Text>
              </View>
              <View style={styles.infoItem}>
                <TimeIcon width={8} height={8} />
                <Text style={styles.openText}>Open Now</Text>
              </View>
            </View>

            {!isCompletedTour ? (
              <View style={styles.bottomRow}>
                <ActionTouchable
                  style={[
                    styles.confirmBtn,
                    (verificationLocationPending || !selectedStopIsNearestPending ||
                      Boolean(placeProgress[selectedStop.id]?.visited)) &&
                    styles.confirmBtnDisabled,
                  ]}
                  onPress={async () => {
                    if (!selectedStopIsNearestPending) {
                      const nearestTitle = nearestPendingStop?.title || 'the nearest location';
                      showInfo(
                        'Nearest Stop Required',
                        `Please confirm ${nearestTitle} before this stop.`
                      );
                      return;
                    }

                    const coords = await prepareVerification(selectedStop.title, selectedStop.coordinate);
                    if (!coords) return;
                    setScanForEvent(false);
                    setScanVisible(true);
                  }}
                  disabled={verificationLocationPending || Boolean(placeProgress[selectedStop.id]?.visited)}
                >
                  <Text style={styles.confirmText}>
                    {verificationLocationPending
                      ? 'Getting location…'
                      : placeProgress[selectedStop.id]?.visited
                      ? 'Visited'
                      : selectedStopIsNearestPending
                        ? 'Confirm Visit'
                        : 'Nearest Stop Only'}
                  </Text>
                </ActionTouchable>

                <ActionTouchable
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  onPress={() => handleDeleteStop(selectedStop.id)}
                >
                  <DeleteWhiteIcon width={24} height={24} />
                </ActionTouchable>
              </View>
            ) : null}
            {!isCompletedTour && !placeProgress[selectedStop.id]?.visited && !selectedStopIsNearestPending ? (
              <Text style={styles.nearestStopHint}>
                Confirm {nearestPendingStop?.title || 'the nearest location'} first to unlock this stop.
              </Text>
            ) : null}
          </ActionTouchable>
        )}

        {!isCompletedTour && !tourStarted ? (
          <View style={styles.rowButtons}>
            <ActionTouchable
              style={[
                styles.startTourBtn,
                isPausingTour && styles.startTourBtnLoading,
              ]}
              onPress={handlePauseTour}
              disabled={isPausingTour}
            >
              {isPausingTour ? (
                <View style={styles.pauseLoadingContent}>
                  <ActivityIndicator size="small" color={COLORS.WHITE} />
                  <Text style={[styles.btnText, { color: COLORS.WHITE }]}>
                    Pausing...
                  </Text>
                </View>
              ) : (
                <Text style={[styles.btnText, { color: COLORS.WHITE }]}>
                  Pause Tour
                </Text>
              )}
            </ActionTouchable>
          </View>
        ) : null}

        <EventDetailModal
          visible={Boolean(selectedEvent) && !scanVisible && !eventDetailDismissing}
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
          onDismiss={() => {
            // iOS fires this once the event modal has fully animated out — the
            // safe moment to present the scan modal without a presentation race.
            if (eventScanTimerRef.current) {
              clearTimeout(eventScanTimerRef.current);
              eventScanTimerRef.current = null;
            }
            if (pendingEventScanRef.current) {
              pendingEventScanRef.current = false;
              setScanVisible(true);
            }
          }}
          statusMessage={
            selectedEvent && (eventProgress[selectedEvent.id]?.expired || isEventTimeExpired(selectedEvent))
              ? 'This event was scheduled for today, but its time has passed. It is marked complete on your route.'
              : selectedEvent && eventProgress[selectedEvent.id]?.attended
                ? 'You have already checked in to this event.'
                : selectedEvent && nearestPendingStop?.id === selectedEvent.id
                  ? 'This is your next route stop. Confirm attendance when you arrive.'
                  : undefined
          }
          statusTone={
            selectedEvent && (eventProgress[selectedEvent.id]?.expired || isEventTimeExpired(selectedEvent))
              ? 'warning'
              : selectedEvent && eventProgress[selectedEvent.id]?.attended
                ? 'success'
                : 'info'
          }
          primaryActionLabel={
            verificationLocationPending
              ? 'Getting location…'
              : selectedEvent && eventProgress[selectedEvent.id]?.attended
              ? 'Attended'
              : selectedEvent &&
                (eventProgress[selectedEvent.id]?.expired || isEventTimeExpired(selectedEvent))
                ? undefined
                : 'Confirm Attendance'
          }
          onPrimaryAction={
            selectedEvent &&
              !eventProgress[selectedEvent.id]?.attended &&
              !eventProgress[selectedEvent.id]?.expired &&
              !isEventTimeExpired(selectedEvent)
              ? async () => {
                if (
                  nearestPendingStop &&
                  nearestPendingStop.id !== selectedEvent.id
                ) {
                  showInfo(
                    'Next Stop First',
                    `Please complete ${nearestPendingStop.title} first.`
                  );
                  return;
                }
                const eventCoordinate: [number, number] = [
                  Number(selectedEvent.coordinates?.longitude || 0),
                  Number(selectedEvent.coordinates?.latitude || 0),
                ];
                const coords = await prepareVerification(selectedEvent.title, eventCoordinate);
                if (!coords) return;
                setScanForEvent(true);
                setScanTargetEvent(selectedEvent);
                if (Platform.OS === 'ios') {
                  // iOS can't present the scan modal while the event modal is
                  // still on screen. Hide the event modal but keep it MOUNTED
                  // (don't null selectedEvent) so its dismissal completes
                  // cleanly — nulling it here unmounts the modal mid-dismiss
                  // and leaves iOS unable to present the next modal. The scan
                  // modal is then opened from whichever fires first: the native
                  // onDismiss callback, or this fallback timer.
                  pendingEventScanRef.current = true;
                  setEventDetailDismissing(true);
                  if (eventScanTimerRef.current) {
                    clearTimeout(eventScanTimerRef.current);
                  }
                  eventScanTimerRef.current = setTimeout(() => {
                    eventScanTimerRef.current = null;
                    if (pendingEventScanRef.current) {
                      pendingEventScanRef.current = false;
                      setScanVisible(true);
                    }
                  }, 500);
                } else {
                  setSelectedEvent(null);
                  setScanVisible(true);
                }
              }
              : undefined
          }
          primaryDisabled={verificationLocationPending || Boolean(selectedEvent && eventProgress[selectedEvent.id]?.attended)}
          secondaryActionLabel={
            selectedEvent &&
              !eventProgress[selectedEvent.id]?.attended &&
              !eventProgress[selectedEvent.id]?.expired &&
              !isEventTimeExpired(selectedEvent)
              ? 'Skip for today'
              : undefined
          }
          onSecondaryAction={
            selectedEvent
              ? () => handleDismissTodayEvent(selectedEvent.id)
              : undefined
          }
          onRemoveFromTour={
            selectedEvent
              ? () => handleRemoveEventFromTour(selectedEvent.id)
              : undefined
          }
        />

        <ScanVerifyModal
          visible={scanVisible}
          referenceImageUrl={
            scanForEvent || selectedStop?.event
              ? (scanTargetEvent as any)?.imageUrl || scanTargetEvent?.coverImage ||
                (selectedEvent as any)?.imageUrl || selectedEvent?.coverImage ||
                (selectedStop?.event as any)?.imageUrl || selectedStop?.event?.coverImage || ''
              : selectedStop?.place?.imageUrl || (selectedStop?.place as any)?.image ||
                (selectedStop?.place as any)?.coverImage || ''
          }
          title={
            scanForEvent
              ? scanTargetEvent?.title || selectedEvent?.title || 'this event'
              : selectedStop?.title || 'this location'
          }
          successPoints={
            scanForEvent ? 0 : Number(selectedStop?.place?.points || 10)
          }
          onClose={() => {
            verificationGateFixRef.current = null;
            setScanVisible(false);
            setScanForEvent(false);
            pendingEventScanRef.current = false;
            setEventDetailDismissing(false);
            if (eventScanTimerRef.current) {
              clearTimeout(eventScanTimerRef.current);
              eventScanTimerRef.current = null;
            }
            if (scanForEvent) {
              setScanTargetEvent(null);
              setSelectedEvent(null);
            } else {
              setSelectedStop(null);
            }
          }}
          onScanSuccess={handleVisitVerification}
        />


        {tourCompletedVisible ? (
          <View style={styles.completionOverlay}>
            <ActionTouchable
              activeOpacity={1}
              style={styles.completionBackdrop}
              onPress={() => setTourCompletedVisible(false)}
            />
            <View style={styles.completionCard}>
              <Text style={styles.completionEmoji}>🎉</Text>
              <Text style={styles.completionTitle}>Tour Completed Successfully</Text>
              <Text style={styles.completionText}>
                Amazing! You&apos;ve successfully visited all locations and earned
                a total of {totalEarnedPoints} points. Ready for your next
                adventure?
              </Text>
              <View style={styles.completionActions}>
                <ActionTouchable
                  style={styles.completionCancelBtn}
                  onPress={() => setTourCompletedVisible(false)}
                >
                  <Text style={styles.completionCancelText}>Cancel</Text>
                </ActionTouchable>
                <ActionTouchable
                  style={styles.completionPrimaryBtn}
                  onPress={() => {
                    setTourCompletedVisible(false);
                    navigation.navigate('MyTour', {
                      tourUpdate: {
                        tourId: tourId || undefined,
                        routeId: routeId,
                        status: 'completed',
                        updatedAt: new Date().toISOString(),
                      },
                    });
                  }}
                >
                  <Text style={styles.completionPrimaryText}>Back To My Tour</Text>
                </ActionTouchable>
              </View>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
};

export default MyTourStart;

const styles = StyleSheet.create({
  loadingScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.BACKGROUND,
  },
  tourLoadError: {
    color: COLORS.TEXT_PRIMARY,
    fontFamily: FONT_FAMILY.InterTight_Medium,
    fontSize: 16,
    textAlign: 'center',
    marginHorizontal: 28,
    marginBottom: 20,
  },
  tourLoadRetry: {
    backgroundColor: COLORS.BUTTON_COLOR,
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 13,
  },
  tourLoadRetryText: {
    color: COLORS.WHITE,
    fontFamily: FONT_FAMILY.InterTight_Medium,
    fontSize: 15,
  },
  tourLoadBackText: {
    color: COLORS.BUTTON_COLOR,
    fontFamily: FONT_FAMILY.InterTight_Medium,
    fontSize: 14,
    marginTop: 20,
  },
  container: {
    flex: 1,
    backgroundColor: COLORS.BACKGROUND,
  },
  background: {
    flex: 1,
    justifyContent: 'space-between',
    paddingBottom: 30,
    backgroundColor: '#F6F2EC',
  },
  mapContainer: {
    ...StyleSheet.absoluteFill,
    zIndex: 1,
  },
  map: {
    flex: 1,
  },
  mapFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  mapFallbackText: {
    color: COLORS.TEXT_PRIMARY,
    fontFamily: FONT_FAMILY.InterTight_Medium,
    fontSize: 13,
  },
  locationLoadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(246, 242, 236, 0.58)',
    zIndex: 20,
  },
  locationLoadingText: {
    marginTop: 10,
    color: COLORS.TEXT_PRIMARY,
    fontFamily: FONT_FAMILY.InterTight_Medium,
    fontSize: 14,
  },
  distancePill: {
    position: 'absolute',
    top: 18,
    left: 24,
    paddingHorizontal: 14,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.WHITE,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  distancePillText: {
    color: COLORS.TEXT_PRIMARY,
    fontFamily: FONT_FAMILY.InterTight_Medium,
    fontSize: 12,
  },
  markerTapArea: {
    width: 70,
    height: 70,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeDestinationMarker: {
    zIndex: 1000,
    elevation: 1000,
  },
  currentUserLocationMarker: {
    zIndex: 2000,
    elevation: 2000,
  },
  eventMarker: {
    backgroundColor: EVENT_MARKER_COLOR,
    shadowColor: '#9A460E',
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 8,
  },
  todayEventBanner: {
    position: 'absolute',
    top: 52,
    left: 16,
    right: 16,
    backgroundColor: 'rgba(244, 106, 58, 0.92)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    zIndex: 20,
  },
  todayEventBannerText: {
    color: COLORS.WHITE,
    fontSize: FONT_SIZE.SMALL_TEXT,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
  },
  eventActionCard: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 96,
    backgroundColor: COLORS.WHITE,
    borderRadius: 16,
    padding: 16,
    zIndex: 120,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 8,
  },
  eventActionTitle: {
    fontSize: 16,
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
    color: COLORS.TEXT_PRIMARY,
  },
  eventActionMeta: {
    marginTop: 4,
    fontSize: 12,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    color: COLORS.TEXT_SECONDARY,
  },
  eventActionHint: {
    marginTop: 8,
    fontSize: 11,
    lineHeight: 16,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    color: COLORS.TEXT_SECONDARY,
  },
  eventActionRow: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  skipEventBtn: {
    marginTop: 10,
    alignSelf: 'flex-start',
  },
  skipEventText: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
    color: COLORS.BUTTON_COLOR,
  },
  closeEventCardBtn: {
    marginTop: 8,
    alignSelf: 'flex-end',
  },
  currentLocationBtn: {
    position: 'absolute',
    right: 34,
    bottom: 138,
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: COLORS.TEXT_PRIMARY,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 12,
  },
  currentLocationOuter: {
    width: 25,
    height: 25,
    borderRadius: 13,
    borderWidth: 3,
    borderColor: COLORS.WHITE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  currentLocationInner: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: COLORS.WHITE,
  },
  detailCard: {
    padding: 8,
    width: 192,
    backgroundColor: COLORS.WHITE,
    // borderWidth: 3,
    // borderColor: COLORS.BUTTON_COLOR,
    // height:192,
    borderRadius: 10,
    overflow: 'hidden',
    // elevation: 10,
    zIndex: 100,
  },
  detailCardPosition: {
    position: 'absolute',
    zIndex: 100,
  },
  cardImage: {
    width: '100%',
    height: 90,
    borderRadius: 6,
    overflow: 'hidden',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    // paddingHorizontal:8

  },
  topRow: {
    // marginTop: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pill: {
    paddingVertical: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    borderRadius: 10,
    marginTop: 8,
    marginLeft: 8,
    // backgroundColor:'#00000060'
    backgroundColor: "rgba(0, 0, 0, 0.32)"
  },
  pillText: {
    fontSize: 9,
    fontFamily: FONT_FAMILY.InterTight_Medium,
    color: COLORS.WHITE,
  },
  textBlock: {
    marginTop: 4,
  },
  cardTitle: {
    fontSize: 16,
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
    color: COLORS.TEXT_PRIMARY,
  },
  cardSubtitle: {
    fontSize: 12,
    // lineHeight: 17,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    color: COLORS.TEXT_SECONDARY,
  },
  divider: {
    marginTop: 8,
    height: 1,
    backgroundColor: '#E8E8E8',
  },
  infoRow: {
    marginTop: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    rowGap: 6,
  },
  infoItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  infoText: {
    fontSize: 10,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    color: COLORS.TEXT_PRIMARY,
  },
  openText: {
    fontSize: 10,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    color: COLORS.TEXT_GREEN,
  },
  bottomRow: {
    marginTop: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  confirmBtn: {
    flex: 1,
    height: 42,
    borderRadius: 21,
    marginRight: 8,
    backgroundColor: '#F46A3A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnDisabled: {
    backgroundColor: '#E6B7AA',
  },
  confirmText: {
    color: COLORS.WHITE,
    fontSize: 13,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
  },
  nearestStopHint: {
    marginTop: 8,
    fontSize: 11,
    lineHeight: 16,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    color: COLORS.LOGOUT_TEXT,
  },
  rowButtons: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 24,
    flexDirection: 'row',
    paddingHorizontal: 24,
    gap: 12,
    zIndex: 30,
  },
  favoriteBtn: {
    flex: 1,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.WHITE,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  startTourBtn: {
    flex: 1,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.BUTTON_COLOR,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startTourBtnLoading: {
    opacity: 0.8,
  },
  pauseLoadingContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  actionOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 110,
    justifyContent: 'flex-end',
  },
  actionBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  actionSheet: {
    backgroundColor: COLORS.WHITE,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 24,
    paddingTop: 22,
    paddingBottom: 34,
    gap: 12,
  },
  actionTitle: {
    textAlign: 'center',
    color: COLORS.TEXT_PRIMARY,
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
    fontSize: 20,
    marginBottom: 4,
  },
  actionPrimaryBtn: {
    height: 54,
    borderRadius: 27,
    backgroundColor: COLORS.BUTTON_COLOR,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionPrimaryText: {
    color: COLORS.WHITE,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
    fontSize: 16,
  },
  actionDangerBtn: {
    height: 54,
    borderRadius: 27,
    backgroundColor: '#FEECEC',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#F7B5B5',
  },
  actionDangerText: {
    color: '#D92D20',
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
    fontSize: 16,
  },
  actionCancelBtn: {
    height: 54,
    borderRadius: 27,
    backgroundColor: COLORS.WHITE,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#D0D5DD',
  },
  actionCancelText: {
    color: COLORS.TEXT_PRIMARY,
    fontFamily: FONT_FAMILY.InterTight_Medium,
    fontSize: 16,
  },
  completionOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 120,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  completionBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  completionCard: {
    width: '100%',
    backgroundColor: COLORS.WHITE,
    borderRadius: 26,
    paddingHorizontal: 20,
    paddingTop: 28,
    paddingBottom: 24,
    alignItems: 'center',
  },
  completionEmoji: {
    fontSize: 34,
  },
  completionTitle: {
    marginTop: 10,
    fontSize: 20,
    textAlign: 'center',
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
    color: COLORS.TEXT_PRIMARY,
  },
  completionText: {
    marginTop: 12,
    textAlign: 'center',
    lineHeight: 22,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    color: COLORS.TEXT_SECONDARY,
  },
  completionActions: {
    width: '100%',
    flexDirection: 'row',
    gap: 12,
    marginTop: 22,
  },
  completionCancelBtn: {
    flex: 1,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: '#D0D5DD',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.WHITE,
  },
  completionPrimaryBtn: {
    flex: 1,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.BUTTON_COLOR,
  },
  completionCancelText: {
    fontFamily: FONT_FAMILY.InterTight_Medium,
    color: COLORS.TEXT_PRIMARY,
    fontSize: FONT_SIZE.SMALL_TEXT,
  },
  completionPrimaryText: {
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
    color: COLORS.WHITE,
    fontSize: FONT_SIZE.SMALL_TEXT,
  },
  btnText: {
    fontSize: 14,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
  },
  // Add Location action sheet button
  actionSecondaryBtn: {
    height: 54,
    borderRadius: 27,
    backgroundColor: COLORS.WHITE,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: COLORS.BUTTON_COLOR,
  },
  actionSecondaryText: {
    color: COLORS.BUTTON_COLOR,
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
    fontSize: 16,
  },

  readMore: {
    // marginTop: 8,
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.BUTTON_COLOR,
  },
});
