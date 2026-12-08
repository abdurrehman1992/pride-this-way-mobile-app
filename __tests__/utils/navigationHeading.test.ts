import { getNavigationCameraPadding, isCrossingRoad, trackOffRouteEvidence } from '../../src/utils/navigationHeading';

describe('off-route evidence', () => {
  it('counts sustained, distinct fixes instead of one GPS jump or a burst of updates', () => {
    const first = trackOffRouteEvidence(null, 'road-a', [74.3, 31.5], 1000);
    expect(first?.count).toBe(1);
    expect(trackOffRouteEvidence(first, 'road-a', [74.3, 31.5], 2000)).toBe(first);
    expect(trackOffRouteEvidence(first, 'road-a', [74.3001, 31.5], 1100)).toBe(first);
    const second = trackOffRouteEvidence(first, 'road-a', [74.3001, 31.5], 2000);
    const third = trackOffRouteEvidence(second, 'road-a', [74.3002, 31.5], 3000);
    expect(third?.count).toBe(3);
  });

  it('clears evidence when back on route and starts again after a route change or gap', () => {
    const first = trackOffRouteEvidence(null, 'road-a', [74.3, 31.5], 1000);
    expect(trackOffRouteEvidence(first, 'road-a', null, 2000)).toBeNull();
    expect(trackOffRouteEvidence(first, 'road-b', [74.3001, 31.5], 2000)?.count).toBe(1);
    expect(trackOffRouteEvidence(first, 'road-a', [74.3001, 31.5], 10000)?.count).toBe(1);
  });
});

describe('route alignment', () => {
  it('recognizes departure across a route while preserving parallel GPS drift', () => {
    const road: [number, number][] = [[0, 0], [0, 0.01]];
    expect(isCrossingRoad([0.0001, 0.002], road, 90)).toBe(true);
    expect(isCrossingRoad([0.0001, 0.002], road, 0)).toBe(false);
    expect(isCrossingRoad([0.0001, 0.002], road, 180)).toBe(false);
  });

  it('keeps matching through an ordinary turn with a lagging course', () => {
    const road: [number, number][] = [[0, 0], [0, 0.002], [0.01, 0.002]];
    expect(isCrossingRoad([0.00006, 0.00201], road, 0)).toBe(false);
  });
});

describe('navigation camera framing', () => {
  it('keeps the pin below the midpoint of the clear map and above the summary', () => {
    const padding = getNavigationCameraPadding(740, 105, 201, 0, 0);
    const pinY = (740 + padding.paddingTop - padding.paddingBottom) / 2;
    expect(pinY).toBeGreaterThan((105 + 740 - 201) / 2);
    expect(pinY).toBeLessThan(740 - 201);
  });

  it('reserves valid viewport space and accounts for landscape safe insets', () => {
    const padding = getNavigationCameraPadding(310, 110, 175, 35, 10);
    expect(padding.paddingTop + padding.paddingBottom).toBeLessThan(310);
    expect(padding.paddingLeft).toBe(51);
    expect(padding.paddingRight).toBe(26);
  });
});
