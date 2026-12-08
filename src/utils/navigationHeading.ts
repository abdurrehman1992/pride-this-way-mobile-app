import {
  distanceMetersBetween,
  projectPointOnPolyline,
  type Coord,
} from './routeProgress';

const toRadians = (value: number) => (value * Math.PI) / 180;
const toDegrees = (value: number) => (value * 180) / Math.PI;

export const normalizeHeading = (heading: number): number =>
  ((heading % 360) + 360) % 360;

export const bearingBetween = (from: Coord, to: Coord): number | null => {
  if (distanceMetersBetween(from, to) < 5) {
    return null;
  }

  const fromLatitude = toRadians(from[1]);
  const toLatitude = toRadians(to[1]);
  const longitudeDelta = toRadians(to[0] - from[0]);
  const y = Math.sin(longitudeDelta) * Math.cos(toLatitude);
  const x =
    Math.cos(fromLatitude) * Math.sin(toLatitude) -
    Math.sin(fromLatitude) * Math.cos(toLatitude) * Math.cos(longitudeDelta);

  return normalizeHeading(toDegrees(Math.atan2(y, x)));
};

/** Smooth across the 0/360 boundary by always taking the shortest turn. */
export const smoothHeading = (
  current: number,
  target: number,
  factor = 0.35,
): number => {
  const delta = ((normalizeHeading(target) - normalizeHeading(current) + 540) % 360) - 180;
  return normalizeHeading(current + delta * factor);
};

/**
 * Returns the direction of the route ahead of the user's nearest point.
 * Looking several metres forward avoids pointing at a noisy single vertex
 * and keeps the navigation camera aligned with the road being followed.
 */
export const bearingAlongPolyline = (
  position: Coord,
  polyline: Coord[],
  lookAheadMeters = 24,
): number | null => {
  if (polyline.length < 2) return null;

  const projection = projectPointOnPolyline(position, polyline);
  const start = projection.point;
  let previous = start;
  let travelled = 0;

  for (let index = projection.segmentIndex + 1; index < polyline.length; index += 1) {
    const next = polyline[index];
    const segmentDistance = distanceMetersBetween(previous, next);
    if (segmentDistance <= 0.1) {
      previous = next;
      continue;
    }

    if (travelled + segmentDistance >= lookAheadMeters) {
      const ratio = Math.min(1, Math.max(0, (lookAheadMeters - travelled) / segmentDistance));
      const target: Coord = [
        previous[0] + (next[0] - previous[0]) * ratio,
        previous[1] + (next[1] - previous[1]) * ratio,
      ];
      return bearingBetween(start, target);
    }

    travelled += segmentDistance;
    previous = next;
  }

  return bearingBetween(start, polyline[polyline.length - 1]);
};

type OffRouteEvidence = {
  routeKey: string;
  count: number;
  lastFixAt: number;
  locationKey: string;
};

export const trackOffRouteEvidence = (
  previous: OffRouteEvidence | null,
  routeKey: string,
  position: Coord | null,
  now: number,
): OffRouteEvidence | null => {
  if (!position) return null;

  const locationKey = position.map(value => value.toFixed(6)).join(',');
  if (previous?.routeKey === routeKey && now - previous.lastFixAt <= 8000) {
    // A repeated render or a burst of fixes is not a second observation.
    if (previous.locationKey === locationKey || now - previous.lastFixAt < 750) {
      return previous;
    }
    return { routeKey, count: previous.count + 1, lastFixAt: now, locationKey };
  }

  return { routeKey, count: 1, lastFixAt: now, locationKey };
};

export const isCrossingRoad = (
  position: Coord,
  road: Coord[],
  course: number | null,
): boolean => {
  if (course === null || road.length < 2) return false;

  const projection = projectPointOnPolyline(position, road);
  // Close to the centreline, match the pin through ordinary turns even when
  // the phone's course briefly lags behind the vehicle.
  if (distanceMetersBetween(position, projection.point) < 5) return false;
  const segmentHeading = bearingBetween(
    road[projection.segmentIndex],
    road[projection.segmentIndex + 1],
  );
  const aheadHeading = bearingAlongPolyline(position, road, 12);
  // Compare against both directions for display. Reverse travel is handled
  // separately by backtracking detection.
  const crosses = (heading: number | null) => {
    if (heading === null) return false;
    const delta = Math.abs(normalizeHeading(course - heading + 180) - 180);
    return delta >= 55 && delta <= 125;
  };
  return crosses(segmentHeading ?? aheadHeading) && crosses(aheadHeading ?? segmentHeading);
};

export const getNavigationCameraPadding = (
  height: number,
  bannerBottom: number,
  summaryHeight: number,
  leftInset: number,
  rightInset: number,
) => {
  const top = Math.min(bannerBottom + 10, height * 0.35);
  const bottom = Math.min(summaryHeight + 12, height * 0.55);
  const visibleHeight = height - top - bottom;
  // Mapbox centers in the padded viewport. Extra top padding places the pin
  // two-thirds down the space between the banner and bottom card.
  return {
    paddingTop: Math.round(top + visibleHeight / 3),
    paddingBottom: Math.round(bottom),
    paddingLeft: Math.round(leftInset + 16),
    paddingRight: Math.round(rightInset + 16),
  };
};
