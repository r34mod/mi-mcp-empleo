import type { Coordinates } from "../domain/job-offer.js";

const EARTH_RADIUS_KM = 6371.0088;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Calcula la distancia geodésica en kilómetros entre dos puntos WGS84
 * usando la fórmula de Haversine.
 */
export function haversineDistanceKm(origin: Coordinates, target: Coordinates): number {
  const dLat = toRadians(target.lat - origin.lat);
  const dLon = toRadians(target.lon - origin.lon);
  const lat1 = toRadians(origin.lat);
  const lat2 = toRadians(target.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);

  const a = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

export function isWithinRadiusKm(
  origin: Coordinates,
  target: Coordinates,
  radiusKm: number
): boolean {
  if (radiusKm < 0) return false;
  return haversineDistanceKm(origin, target) <= radiusKm;
}
