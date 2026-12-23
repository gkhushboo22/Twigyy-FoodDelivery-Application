import { AppError } from "@/domain/errors";
import { CITIES, type City } from "@/domain/types";

/**
 * Documented delivery speed assumption used for ETA calculation.
 * ETA = ceil(prepMinutes + (distanceKm / DELIVERY_SPEED_KMH) * 60)
 */
export const DELIVERY_SPEED_KMH = 20;

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export function haversineDistanceKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);

  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));

  return EARTH_RADIUS_KM * c;
}

export function calculateEtaMinutes(
  prepMinutes: number,
  from: Coordinates,
  to: Coordinates,
): number {
  const distanceKm = haversineDistanceKm(from, to);
  const travelMinutes = (distanceKm / DELIVERY_SPEED_KMH) * 60;
  return Math.ceil(prepMinutes + travelMinutes);
}

export function calculateCartEtaMinutes(
  prepMinutesList: readonly number[],
  from: Coordinates,
  to: Coordinates,
): number | null {
  if (prepMinutesList.length === 0) {
    return null;
  }
  const maxPrepMinutes = Math.max(...prepMinutesList);
  return calculateEtaMinutes(maxPrepMinutes, from, to);
}

const CITY_LOOKUP: Record<string, City> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  mumbai: "Mumbai",
  delhi: "Delhi",
  hyderabad: "Hyderabad",
  pune: "Pune",
  chennai: "Chennai",
};

export function normalizeCity(input: string): City {
  const key = input.trim().toLowerCase();
  const city = CITY_LOOKUP[key];
  if (!city) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Unsupported city "${input}". Supported cities: ${CITIES.join(", ")}.`,
    );
  }
  return city;
}

export function computeCityCenter(points: readonly Coordinates[]): Coordinates {
  if (points.length === 0) {
    throw new AppError("NOT_FOUND", "No restaurants found for city centre calculation.");
  }

  let latSum = 0;
  let lngSum = 0;
  for (const point of points) {
    latSum += point.lat;
    lngSum += point.lng;
  }

  return {
    lat: Number((latSum / points.length).toFixed(6)),
    lng: Number((lngSum / points.length).toFixed(6)),
  };
}
