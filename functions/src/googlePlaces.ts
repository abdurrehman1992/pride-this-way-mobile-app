import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const placesKey = defineSecret('GOOGLE_PLACES_API_KEY');
const placesEndpoint = 'https://places.googleapis.com/v1';
const placeTypes = new Set([
  'restaurant', 'cafe', 'bakery', 'park', 'museum', 'tourist_attraction',
  'shopping_mall', 'art_gallery', 'amusement_park', 'historical_landmark',
]);

type Attribution = { displayName?: string; uri?: string; photoUri?: string };
type Photo = { name?: string; googleMapsUri?: string; authorAttributions?: Attribution[] };
type Place = {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  editorialSummary?: { text?: string };
  rating?: number;
  userRatingCount?: number;
  primaryTypeDisplayName?: { text?: string };
  googleMapsUri?: string;
  photos?: Photo[];
  attributions?: Array<{ provider: string; providerUri?: string }>;
};

export const googleNearbyPlaces = onCall(
  { region: 'us-central1', secrets: [placesKey], timeoutSeconds: 45 },
  async request => {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to search for places.');

    const { latitude, longitude, types } = request.data || {};
    if (
      !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180
    ) throw new HttpsError('invalid-argument', 'A valid search location is required.');

    const includedTypes = Array.isArray(types)
      ? [...new Set(types.filter(type => typeof type === 'string' && placeTypes.has(type)))].slice(0, 5)
      : [];
    const key = placesKey.value();
    const candidates = new Map<string, Place>();
    let radiusKm = 5;

    for (const radius of [5, 10, 15, 20]) {
      radiusKm = radius;
      const response = await fetch(`${placesEndpoint}/places:searchNearby`, {
        method: 'POST',
        signal: AbortSignal.timeout(5000),
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': [
            'id', 'displayName', 'formattedAddress', 'location', 'editorialSummary',
            'rating', 'userRatingCount', 'primaryTypeDisplayName', 'googleMapsUri',
            'photos', 'attributions',
          ].map(field => `places.${field}`).join(','),
        },
        body: JSON.stringify({
          ...(includedTypes.length ? { includedTypes } : {}),
          maxResultCount: 20,
          rankPreference: 'DISTANCE',
          locationRestriction: { circle: { center: { latitude, longitude }, radius: radius * 1000 } },
        }),
      });
      if (!response.ok) throw new HttpsError('unavailable', 'Google Places search is unavailable.');
      const payload = await response.json() as { places?: Place[] };
      for (const place of payload.places || []) {
        if (place.id && place.displayName?.text && place.location) candidates.set(place.id, place);
      }
      if (candidates.size >= 8) break;
    }

    const places = [...candidates.values()].slice(0, 20);
    const results = [];
    for (let index = 0; index < places.length; index += 5) {
      const batch = await Promise.all(places.slice(index, index + 5).map(async place => {
        const photo = place.photos?.[0];
        let imageUrl: string | undefined;
        if (photo?.name && /^places\/[\w-]+\/photos\/[\w-]+$/.test(photo.name)) {
          try {
            const media = await fetch(`${placesEndpoint}/${photo.name}/media?maxWidthPx=800&skipHttpRedirect=true`, {
              headers: { 'X-Goog-Api-Key': key },
              signal: AbortSignal.timeout(3500),
            });
            if (media.ok) {
              const { photoUri } = await media.json() as { photoUri?: string };
              imageUrl = photoUri;
            }
          } catch {
            // A missing photo should not prevent the place from being shown.
          }
        }
        return { ...place, photos: undefined, imageUrl, photoAttributions: photo?.authorAttributions, photoMapsUri: photo?.googleMapsUri };
      }));
      results.push(...batch);
    }

    return { places: results, radiusKm };
  },
);
