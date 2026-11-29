/**
 * Navigation utilities for ambulance routing, turn-by-turn guidance,
 * bearing calculation, and geometry calculations.
 */

export interface NavigationStep {
  instruction: string;
  type: string;
  modifier: string;
  road_name?: string;
  distance_meters: number;
  duration_seconds: number;
  location: [number, number]; // [lat, lng]
  bearing?: number;
}

export interface NavigationRoute {
  distance_meters: number;
  duration_seconds: number;
  duration_minutes?: number;
  geometry: [number, number][]; // Array of [lat, lng]
  steps: NavigationStep[];
  routing_mode?: string;
  is_simulated?: boolean;
  attribution?: string;
}

/**
 * Calculates great-circle distance between two points in meters using Haversine formula.
 */
export function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000; // Earth radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const deltaPhi = toRad(lat2 - lat1);
  const deltaLam = toRad(lon2 - lon1);

  const a =
    Math.sin(deltaPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLam / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Calculates forward compass bearing in degrees (0-360) from point 1 to point 2.
 */
export function calculateBearing(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;

  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const deltaLam = toRad(lon2 - lon1);

  const y = Math.sin(deltaLam) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLam);

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Calculates perpendicular or nearest distance from a point to a route polyline in meters.
 */
export function minDistanceToRoute(
  lat: number,
  lng: number,
  geometry: [number, number][]
): number {
  if (!geometry || geometry.length === 0) return 0;
  if (geometry.length === 1) {
    return haversineDistance(lat, lng, geometry[0][0], geometry[0][1]);
  }

  let minDistance = Infinity;

  for (let i = 0; i < geometry.length - 1; i++) {
    const p1 = geometry[i];
    const p2 = geometry[i + 1];

    // Project point onto line segment in equirectangular projection approximation
    const d12 = haversineDistance(p1[0], p1[1], p2[0], p2[1]);
    if (d12 === 0) {
      const d = haversineDistance(lat, lng, p1[0], p1[1]);
      if (d < minDistance) minDistance = d;
      continue;
    }

    const d1 = haversineDistance(lat, lng, p1[0], p1[1]);
    const d2 = haversineDistance(lat, lng, p2[0], p2[1]);

    // Check if projection falls outside segment endpoints
    if (d1 ** 2 >= d2 ** 2 + d12 ** 2) {
      if (d2 < minDistance) minDistance = d2;
    } else if (d2 ** 2 >= d1 ** 2 + d12 ** 2) {
      if (d1 < minDistance) minDistance = d1;
    } else {
      // Perpendicular distance via Heron's formula / triangle area
      const s = (d1 + d2 + d12) / 2;
      const area = Math.sqrt(Math.max(0, s * (s - d1) * (s - d2) * (s - d12)));
      const perp = (2 * area) / d12;
      if (perp < minDistance) minDistance = perp;
    }
  }

  return minDistance === Infinity ? 0 : minDistance;
}

/**
 * Generates realistic fallback waypoints between start and destination coordinates.
 */
function generateFallbackWaypoints(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  steps = 12
): [number, number][] {
  const waypoints: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const fraction = i / steps;
    let lat = lat1 + fraction * (lat2 - lat1);
    let lon = lon1 + fraction * (lon2 - lon1);

    if (i > 0 && i < steps) {
      const jitter = Math.sin(fraction * Math.PI) * 0.0015;
      lat += jitter * (i % 2 === 0 ? 1 : -0.5);
      lon += jitter * (i % 2 === 0 ? -0.5 : 1);
    }
    waypoints.push([Number(lat.toFixed(6)), Number(lon.toFixed(6))]);
  }
  return waypoints;
}

/**
 * Generates turn-by-turn fallback steps when backend routing service is unreachable.
 */
function generateFallbackSteps(
  waypoints: [number, number][],
  totalDistance: number,
  totalDuration: number,
  destLabel = "Destination Scene"
): NavigationStep[] {
  if (waypoints.length < 2) {
    return [
      {
        instruction: `Proceed directly to ${destLabel}`,
        type: "depart",
        modifier: "straight",
        road_name: "Emergency Arterial",
        distance_meters: Math.round(totalDistance),
        duration_seconds: Math.round(totalDuration),
        location: waypoints[0] || [0, 0],
        bearing: 0,
      },
      {
        instruction: `Arrive at ${destLabel}`,
        type: "arrive",
        modifier: "straight",
        road_name: "Destination",
        distance_meters: 0,
        duration_seconds: 0,
        location: waypoints[waypoints.length - 1] || [0, 0],
        bearing: 0,
      },
    ];
  }

  const steps: NavigationStep[] = [];
  const numPts = waypoints.length;
  const avgDist = totalDistance / Math.max(1, numPts - 1);
  const avgDur = totalDuration / Math.max(1, numPts - 1);

  const initialBearing = calculateBearing(
    waypoints[0][0],
    waypoints[0][1],
    waypoints[1][0],
    waypoints[1][1]
  );

  steps.push({
    instruction: `Depart and head toward ${destLabel} on Main Arterial`,
    type: "depart",
    modifier: "straight",
    road_name: "Main Arterial",
    distance_meters: Math.round(avgDist),
    duration_seconds: Math.round(avgDur),
    location: waypoints[0],
    bearing: Math.round(initialBearing),
  });

  for (let i = 1; i < numPts - 1; i++) {
    const pPrev = waypoints[i - 1];
    const pCurr = waypoints[i];
    const pNext = waypoints[i + 1];

    const bIn = calculateBearing(pPrev[0], pPrev[1], pCurr[0], pCurr[1]);
    const bOut = calculateBearing(pCurr[0], pCurr[1], pNext[0], pNext[1]);
    let diff = (bOut - bIn + 360) % 360;
    if (diff > 180) diff -= 360;

    let modifier = "straight";
    let type = "continue";
    if (diff > 40) {
      modifier = diff > 80 ? "right" : "slight right";
      type = "turn";
    } else if (diff < -40) {
      modifier = diff < -80 ? "left" : "slight left";
      type = "turn";
    }

    const roadName = `Corridor Sector ${i}`;
    const instr =
      type === "turn"
        ? `Turn ${modifier} onto ${roadName}`
        : `Continue straight on ${roadName}`;

    steps.push({
      instruction: instr,
      type,
      modifier,
      road_name: roadName,
      distance_meters: Math.round(avgDist),
      duration_seconds: Math.round(avgDur),
      location: pCurr,
      bearing: Math.round(bOut),
    });
  }

  steps.push({
    instruction: `Arrive at ${destLabel}`,
    type: "arrive",
    modifier: "straight",
    road_name: "Scene Perimeter",
    distance_meters: 0,
    duration_seconds: 0,
    location: waypoints[waypoints.length - 1],
    bearing: steps.length > 0 ? steps[steps.length - 1].bearing : 0,
  });

  return steps;
}

/**
 * Fetches navigation route from backend /api/dispatch/route endpoint with local fallback.
 */
export async function fetchNavigationRoute(
  startLat: number,
  startLon: number,
  destLat: number,
  destLon: number,
  backendUrl = "http://localhost:8000",
  destLabel = "Destination Scene"
): Promise<NavigationRoute> {
  const cleanBase = backendUrl.replace(/\/+$/, "");
  const endpoint = `${cleanBase}/api/dispatch/route?start_lat=${startLat}&start_lon=${startLon}&dest_lat=${destLat}&dest_lon=${destLon}`;

  try {
    const res = await fetch(endpoint, {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.geometry) && data.geometry.length > 0) {
        return {
          distance_meters: data.distance_meters ?? 0,
          duration_seconds: data.duration_seconds ?? 0,
          duration_minutes: data.duration_minutes,
          geometry: data.geometry,
          steps: (data.steps ?? []).map((s: any) => ({
            instruction: s.instruction || "",
            type: s.type || "continue",
            modifier: s.modifier || "straight",
            road_name: s.road_name,
            distance_meters: s.distance_meters ?? 0,
            duration_seconds: s.duration_seconds ?? 0,
            location: s.location ?? [0, 0],
            bearing: s.bearing,
          })),
          routing_mode: data.routing_mode ?? "OSRM Live",
          is_simulated: Boolean(data.is_simulated),
          attribution: data.attribution,
        };
      }
    }
  } catch (err) {
    console.warn("Backend routing request failed, using client fallback:", err);
  }

  // Client-side deterministic emergency fallback
  const straightDist = haversineDistance(startLat, startLon, destLat, destLon);
  const estimatedDist = Math.round(straightDist * 1.32);
  const estimatedDur = Math.max(45, Math.round(estimatedDist / 11.11)); // ~40 km/h
  const waypoints = generateFallbackWaypoints(startLat, startLon, destLat, destLon);
  const steps = generateFallbackSteps(
    waypoints,
    estimatedDist,
    estimatedDur,
    destLabel
  );

  return {
    distance_meters: estimatedDist,
    duration_seconds: estimatedDur,
    duration_minutes: Number((estimatedDur / 60).toFixed(1)),
    geometry: waypoints,
    steps,
    routing_mode: "Deterministic Fallback",
    is_simulated: true,
    attribution: "Emergency Urban Tortuosity Model",
  };
}
