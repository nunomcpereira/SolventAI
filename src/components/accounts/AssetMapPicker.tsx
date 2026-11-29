"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, CircleMarker } from "leaflet";

export interface AssetMapPickerLabels {
  showMap: string;
  hideMap: string;
  municipality: string;
  searchAddress: string;
  search: string;
  notFound: string;
  clickHint: string;
  point: string;
  noPoint: string;
  clearPoint: string;
  osmNotice: string;
}

const PORTUGAL: [number, number] = [39.6, -8.0];
const NOMINATIM = "https://nominatim.openstreetmap.org";
/** Leaflet draws SVG attributes, which can't read CSS variables: a fixed blue. */
const MARKER = "#1d4ed8";

/**
 * The municipality (concelho) in a Nominatim address. In Portugal Nominatim puts the
 * concelho under "city" or "town" (e.g. Gondomar for Rio Tinto) and the district under
 * "county", so the district is only a last resort.
 */
function municipalityOf(address: Record<string, string> | undefined): string | undefined {
  if (!address) return undefined;
  return address["municipality"] ?? address["city"] ?? address["town"] ?? address["village"] ?? address["county"];
}

/**
 * A property's point on an OpenStreetMap map, saved with its form as hidden latitude /
 * longitude inputs, plus its municipality (filled from the point, editable). The map only
 * loads — and only then asks OpenStreetMap for tiles — when the person opens it; picking a
 * point or searching an address asks OpenStreetMap's Nominatim.
 */
export function AssetMapPicker({
  latitude,
  longitude,
  municipality,
  labels,
}: {
  latitude?: number;
  longitude?: number;
  municipality?: string;
  labels: AssetMapPickerLabels;
}) {
  const [open, setOpen] = useState(false);
  const [point, setPoint] = useState<{ lat: number; lng: number } | undefined>(
    latitude !== undefined && longitude !== undefined ? { lat: latitude, lng: longitude } : undefined,
  );
  const [place, setPlace] = useState(municipality ?? "");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<string | undefined>();
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const marker = useRef<CircleMarker | null>(null);
  const pointRef = useRef(point);
  pointRef.current = point;

  async function lookUpMunicipality(lat: number, lng: number) {
    try {
      const res = await fetch(`${NOMINATIM}/reverse?format=jsonv2&zoom=10&accept-language=pt&lat=${lat}&lon=${lng}`);
      const json = (await res.json()) as { address?: Record<string, string> };
      const found = municipalityOf(json.address);
      if (found) setPlace(found);
    } catch {
      // Leave the municipality as it was; it can be typed in.
    }
  }

  const leaflet = useRef<typeof import("leaflet") | null>(null);

  /** Shows the point on the map (creating the marker the first time). */
  function showMarker(lat: number, lng: number) {
    const L = leaflet.current;
    const m = map.current;
    if (!L || !m) return;
    if (marker.current) marker.current.setLatLng([lat, lng]);
    else marker.current = L.circleMarker([lat, lng], { radius: 8, color: MARKER, weight: 3, fillColor: MARKER, fillOpacity: 0.4 }).addTo(m);
  }

  function place_(lat: number, lng: number, zoom?: number) {
    setPoint({ lat, lng });
    if (zoom !== undefined) map.current?.setView([lat, lng], zoom);
    showMarker(lat, lng);
  }

  function clearPoint() {
    setPoint(undefined);
    marker.current?.remove();
    marker.current = null;
  }

  useEffect(() => {
    if (!open || !box.current || map.current) return;
    let cancelled = false;
    void import("leaflet").then((L) => {
      if (cancelled || !box.current) return;
      const start = pointRef.current;
      const m = L.map(box.current).setView(start ? [start.lat, start.lng] : PORTUGAL, start ? 15 : 6);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(m);
      leaflet.current = L;
      map.current = m;
      if (start) showMarker(start.lat, start.lng);
      m.on("click", (e) => {
        place_(e.latlng.lat, e.latlng.lng);
        void lookUpMunicipality(e.latlng.lat, e.latlng.lng);
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(
    () => () => {
      map.current?.remove();
      map.current = null;
      marker.current = null;
    },
    [],
  );

  async function search() {
    if (!query.trim()) return;
    setMessage(undefined);
    try {
      const res = await fetch(`${NOMINATIM}/search?format=jsonv2&limit=1&countrycodes=pt&addressdetails=1&accept-language=pt&q=${encodeURIComponent(query.trim())}`);
      const [hit] = (await res.json()) as { lat: string; lon: string; address?: Record<string, string> }[];
      if (!hit) {
        setMessage(labels.notFound);
        return;
      }
      place_(Number(hit.lat), Number(hit.lon), 16);
      const found = municipalityOf(hit.address);
      if (found) setPlace(found);
    } catch {
      setMessage(labels.notFound);
    }
  }

  const coords = point ? `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : labels.noPoint;
  return (
    <div className="flex flex-col gap-2 col-span-2 md:col-span-8" data-testid="asset-map">
      <input type="hidden" name="latitude" value={point ? String(point.lat) : ""} />
      <input type="hidden" name="longitude" value={point ? String(point.lng) : ""} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 eyebrow min-w-[160px]">
          {labels.municipality}
          <input
            name="municipality"
            value={place}
            onChange={(e) => setPlace(e.target.value)}
            className="border border-outline-variant rounded-lg px-2 py-1.5 text-body-sm bg-surface-container-lowest focus:outline-none focus:border-primary"
          />
        </label>
        <span className="text-body-sm text-on-surface-variant">
          {labels.point}: <span className="font-mono text-on-surface">{coords}</span>
        </span>
        {point ? (
          <button type="button" onClick={clearPoint} className="text-label-sm text-status-danger underline underline-offset-4">
            {labels.clearPoint}
          </button>
        ) : null}
        <button type="button" onClick={() => setOpen((v) => !v)} className="text-label-sm text-primary underline underline-offset-4" aria-expanded={open}>
          {open ? labels.hideMap : labels.showMap}
        </button>
      </div>
      {open ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void search();
                }
              }}
              placeholder={labels.searchAddress}
              aria-label={labels.searchAddress}
              className="border border-outline-variant rounded-lg px-2 py-1.5 text-body-sm bg-surface-container-lowest focus:outline-none focus:border-primary flex-1 min-w-[200px]"
            />
            <button type="button" onClick={() => void search()} className="text-label-sm text-primary underline underline-offset-4">
              {labels.search}
            </button>
            {message ? <span className="text-label-sm text-status-danger">{message}</span> : null}
          </div>
          <div ref={box} className="h-[280px] w-full rounded-sm border border-outline-variant z-0" />
          <p className="text-label-sm text-on-surface-variant">
            {labels.clickHint} {labels.osmNotice}
          </p>
        </>
      ) : null}
    </div>
  );
}
