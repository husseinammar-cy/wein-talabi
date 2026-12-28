export type LatLng = { lat: number; lng: number };
const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lerp(a: LatLng, b: LatLng, t: number): LatLng {
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

/** Point at fraction f (0..1) along a polyline, by distance. */
export function along(path: LatLng[], f: number): LatLng {
  if (path.length === 0) throw new Error("empty path");
  if (path.length === 1 || f <= 0) return path[0];
  if (f >= 1) return path[path.length - 1];
  const segs = path.slice(1).map((p, i) => distanceKm(path[i], p));
  const total = segs.reduce((s, x) => s + x, 0);
  let want = total * f;
  for (let i = 0; i < segs.length; i++) {
    if (want <= segs[i] || i === segs.length - 1) return lerp(path[i], path[i + 1], segs[i] === 0 ? 0 : Math.min(1, want / segs[i]));
    want -= segs[i];
  }
  return path[path.length - 1];
}

/** Gentle "street-like" route between two points: an L-shaped detour with a mid kink. */
export function makeRoute(a: LatLng, b: LatLng): LatLng[] {
  const mid1 = { lat: a.lat, lng: (a.lng + b.lng) / 2 };
  const mid2 = { lat: b.lat, lng: (a.lng + b.lng) / 2 };
  return [a, mid1, mid2, b];
}
