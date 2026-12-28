"use client";
import { useEffect, useRef } from "react";
import type L from "leaflet";
import "leaflet/dist/leaflet.css";

export type Pt = { lat: number; lng: number };
export type Marker = { id: string; pos: Pt; kind: "courier" | "home" | "order" | "active"; label?: string; onClick?: () => void; smooth?: boolean };
type Props = {
  markers: Marker[]; route?: Pt[]; className?: string; fit?: boolean;
  pin?: { pos: Pt; onMove: (p: Pt) => void };       // draggable customer pin
};
const ICON: Record<Marker["kind"], string> = { courier: "🛵", home: "🏠", order: "📦", active: "📍" };

/** Leaflet + OSM tiles (no key). Courier markers glide between GPS fixes (interpolated). */
export default function LiveMap({ markers, route, className = "h-72", fit = true, pin }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const Lr = useRef<typeof L | null>(null);
  const objs = useRef(new Map<string, { m: L.Marker; from: Pt; to: Pt; t0: number }>());
  const line = useRef<L.Polyline | null>(null);
  const pinM = useRef<L.Marker | null>(null);
  const fitted = useRef(-1);
  const raf = useRef(0);

  useEffect(() => {
    let dead = false;
    (async () => {
      const Leaflet = (await import("leaflet")).default;
      if (dead || !el.current) return;
      Lr.current = Leaflet;
      map.current = Leaflet.map(el.current, { zoomControl: false, attributionControl: true }).setView([33.3152, 44.3661], 12);
      Leaflet.control.zoom({ position: "bottomleft" }).addTo(map.current);
      Leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map.current);
      sync();
      const loop = () => {
        const now = performance.now();
        objs.current.forEach((o) => {
          const k = Math.min(1, (now - o.t0) / 1100);
          o.m.setLatLng([o.from.lat + (o.to.lat - o.from.lat) * k, o.from.lng + (o.to.lng - o.from.lng) * k]);
        });
        raf.current = requestAnimationFrame(loop);
      };
      raf.current = requestAnimationFrame(loop);
    })();
    return () => { dead = true; cancelAnimationFrame(raf.current); map.current?.remove(); map.current = null; objs.current.clear(); fitted.current = -1; };
    // eslint-disable-next-line
  }, []);

  function sync() {
    const Leaflet = Lr.current, m = map.current;
    if (!Leaflet || !m) return;
    const seen = new Set<string>();
    for (const mk of markers) {
      seen.add(mk.id);
      const cur = objs.current.get(mk.id);
      if (!cur) {
        const icon = Leaflet.divIcon({ className: "", html: `<div class="mk mk-${mk.kind}">${ICON[mk.kind]}</div>`, iconSize: [34, 34], iconAnchor: [17, 17] });
        const marker = Leaflet.marker([mk.pos.lat, mk.pos.lng], { icon, title: mk.label }).addTo(m);
        if (mk.onClick) marker.on("click", mk.onClick);
        objs.current.set(mk.id, { m: marker, from: mk.pos, to: mk.pos, t0: performance.now() });
      } else {
        const p = cur.m.getLatLng();
        cur.from = { lat: p.lat, lng: p.lng }; cur.to = mk.pos; cur.t0 = performance.now();
        if (!mk.smooth) { cur.m.setLatLng([mk.pos.lat, mk.pos.lng]); cur.from = mk.pos; }
        cur.m.off("click"); if (mk.onClick) cur.m.on("click", mk.onClick);
      }
    }
    objs.current.forEach((o, id) => { if (!seen.has(id)) { o.m.remove(); objs.current.delete(id); } });
    if (route && route.length > 1) {
      const ll = route.map((p) => [p.lat, p.lng] as [number, number]);
      if (!line.current) line.current = Leaflet.polyline(ll, { color: "#0e7c66", weight: 5, opacity: 0.8, dashArray: "2 8" }).addTo(m);
      else line.current.setLatLngs(ll);
    } else if (line.current) { line.current.remove(); line.current = null; }
    if (pin) {
      if (!pinM.current) {
        pinM.current = Leaflet.marker([pin.pos.lat, pin.pos.lng], { draggable: true, icon: Leaflet.divIcon({ className: "", html: `<div class="mk mk-home">📍</div>`, iconSize: [34, 34], iconAnchor: [17, 30] }) }).addTo(m);
        m.setView([pin.pos.lat, pin.pos.lng], 16);
        pinM.current.on("dragend", () => { const p = pinM.current!.getLatLng(); pin.onMove({ lat: p.lat, lng: p.lng }); });
        m.on("click", (e: L.LeafletMouseEvent) => { pinM.current?.setLatLng(e.latlng); pin.onMove({ lat: e.latlng.lat, lng: e.latlng.lng }); });
      }
    } else if (pinM.current) { pinM.current.remove(); pinM.current = null; }
    if (fit && markers.length && fitted.current !== markers.length) {
      const b = Leaflet.latLngBounds(markers.map((x) => [x.pos.lat, x.pos.lng] as [number, number]));
      if (markers.length === 1) m.setView(b.getCenter(), 15); else m.fitBounds(b, { padding: [40, 40], maxZoom: 16 });
      fitted.current = markers.length;
    }
  }
  useEffect(sync); // every render
  return <div ref={el} className={`w-full overflow-hidden rounded-2xl border ${className}`} style={{ borderColor: "var(--line)" }} />;
}
