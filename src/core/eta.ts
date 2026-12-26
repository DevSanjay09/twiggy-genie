import type { LatLng } from "./types";

const EARTH_RADIUS_KM = 6371.0;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function travelMinutes(from: LatLng, to: LatLng, speedKmph = 20): number {
  const safeSpeed = speedKmph > 0 ? speedKmph : 20;
  return (haversineKm(from, to) / safeSpeed) * 60;
}

export function estimateEtaMinutes(
  prepMinutes: number,
  restaurant: LatLng,
  destination: LatLng,
  speedKmph = 20,
): number {
  return Math.ceil(prepMinutes + travelMinutes(restaurant, destination, speedKmph));
}

export function cartEtaMinutes(
  prepMinutesList: number[],
  restaurant: LatLng,
  destination: LatLng,
  speedKmph = 20,
): number {
  const longestPrep = prepMinutesList.length > 0 ? Math.max(...prepMinutesList) : 0;
  return estimateEtaMinutes(longestPrep, restaurant, destination, speedKmph);
}

export function cityCentroid(points: LatLng[]): LatLng {
  if (points.length === 0) {
    throw new Error("Cannot compute centroid of empty point list");
  }
  let latSum = 0;
  let lngSum = 0;
  for (const p of points) {
    latSum += p.lat;
    lngSum += p.lng;
  }
  return {
    lat: latSum / points.length,
    lng: lngSum / points.length,
  };
}
