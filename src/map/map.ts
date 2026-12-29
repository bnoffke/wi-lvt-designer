// The tax-change map: one area set (area plans, alder districts, census tracts or
// block groups) when zoomed out, sites (parcel shapes from the stmsn PMTiles) when
// zoomed in, or sites at every zoom. Values arrive as feature-state keyed by
// site_parcel_id / area name, and colors are paint expressions over that state,
// so a recalculation never rebuilds features. Loaded lazily (its own chunk).
import {
  Map as MaplibreMap, addProtocol, setWorkerUrl,
  type ExpressionSpecification, type GeoJSONSource, type MapMouseEvent, type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import basemap from './basemap.json';
import { MAP_COLORS } from './colors';

export const CENTER: [number, number] = [-89.4012, 43.0731];
export const BOUNDS: [[number, number], [number, number]] = [[-89.95, 42.85], [-88.95, 43.3]];
/** Sites tiles start at this zoom; areas cross-fade out over the window. */
const FADE_START = 12;
const FADE_END = 12.7;
const DATA_BEFORE: string = (basemap as { metadata: { data_before: string } }).metadata.data_before;


/** ACS figures shown in a census area's tooltip; NaN where not published. */
export interface AreaCensus {
  income: number;
  incomeMoe: number;
  renterShare: number;
  renterShareMoe: number;
  /** Share of its people inside the city; census figures cover the whole area. */
  inCity: number;
}

export interface AreaShape {
  /** Key: the area's name, or its GEOID for census areas. */
  name: string;
  /** Display name. */
  label: string;
  census?: AreaCensus;
  geometry: GeoJSON.Geometry;
}

export type Hover = { kind: 'site'; id: string } | { kind: 'area'; name: string };

export interface MapHooks {
  hover(h: Hover | null, x: number, y: number): void;
  click(siteId: string | null): void;
}

export interface MapView {
  /** Push named per-feature values (one array per name, aligned with ids); NaN clears a value. */
  setStates(source: 'sites' | 'areas', ids: string[], values: Record<string, ArrayLike<number>>): void;
  /**
   * Color by one value, interpolating between [value, color] stops; features without
   * it get `none`. `areaStops`, if given, color the areas on their own scale.
   */
  paint(key: string, stops: Array<[number, string]>, none?: string, areaStops?: Array<[number, string]>): void;
  select(siteId: string | null, lngLat?: [number, number] | null): void;
  /** Replace the area shapes; their feature-states are cleared, so push values again. */
  setAreas(areas: AreaShape[]): void;
  /**
   * `areas`: areas zoomed out, cross-fading to sites from zoom 12. `parcels`: sites
   * at every zoom (the sites tiles start at zoom 9), areas as outlines only.
   */
  setOverlay(mode: 'areas' | 'parcels'): void;
  /** Resolves on the next idle (tiles loaded and drawn). */
  idle(): Promise<void>;
  resize(): void;
  /** The MapLibre map, for QA scripts. */
  raw: MaplibreMap;
}

let protocolAdded = false;

export async function createMapView(container: HTMLElement, sitesUrl: string, areas: AreaShape[], hooks: MapHooks): Promise<MapView> {
  if (!protocolAdded) {
    setWorkerUrl(workerUrl);
    addProtocol('pmtiles', new Protocol().tile);
    protocolAdded = true;
  }
  const map = new MaplibreMap({
    container,
    style: basemap as unknown as StyleSpecification,
    center: CENTER,
    zoom: 10.9,
    minZoom: 9.5,
    maxZoom: 18,
    maxBounds: BOUNDS,
    renderWorldCopies: false,
    fadeDuration: 150,
    attributionControl: { compact: true },
    dragRotate: false,
    pitchWithRotate: false,
    cooperativeGestures: true,
  });
  map.touchZoomRotate.disableRotation();
  await new Promise<void>((r) => map.once('load', () => r()));
  // The credits open expanded; on a phone they sit under the legend, so start them folded to their (i) button.
  if (container.clientWidth < 560) {
    map.once('idle', () => container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
  }

  map.addSource('areas', {
    type: 'geojson', promoteId: 'name',
    data: { type: 'FeatureCollection', features: areas.map((a) => ({ type: 'Feature', geometry: a.geometry, properties: { name: a.name } })) },
  });
  map.addSource('sites', {
    type: 'vector', url: `pmtiles://${sitesUrl}`, promoteId: { sites: 'site_parcel_id' },
    attribution: 'Parcels: City of Madison Assessor, via Strong Towns Madison',
  });
  const ramp = (a: number, b: number) =>
    ['interpolate', ['linear'], ['zoom'], FADE_START, a, FADE_END, b] as unknown as ExpressionSpecification;
  const state = (k: string) => ['boolean', ['feature-state', k], false] as unknown as ExpressionSpecification;

  map.addLayer({ id: 'areas-fill', type: 'fill', source: 'areas', paint: { 'fill-color': MAP_COLORS.none, 'fill-opacity': ramp(0.85, 0) } }, DATA_BEFORE);
  // Some census areas take in the lakes: the basemap's water, drawn again over the
  // area colors, keeps open water from reading as taxed land.
  const water = (basemap as unknown as StyleSpecification).layers.find((l) => l.id === 'water');
  if (water) map.addLayer({ ...water, id: 'areas-water' }, DATA_BEFORE);
  map.addLayer({ id: 'sites-fill', type: 'fill', source: 'sites', 'source-layer': 'sites', minzoom: FADE_START, paint: { 'fill-color': MAP_COLORS.none, 'fill-opacity': ramp(0, 0.92), 'fill-antialias': false } }, DATA_BEFORE);
  map.addLayer({
    id: 'sites-line', type: 'line', source: 'sites', 'source-layer': 'sites', minzoom: 13.5,
    paint: { 'line-color': '#ffffff', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, 0.55], 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.3, 17, 1] },
  }, DATA_BEFORE);
  map.addLayer({
    id: 'areas-line', type: 'line', source: 'areas', layout: { 'line-join': 'round' },
    paint: { 'line-color': '#1d3a52', 'line-opacity': ramp(0.55, 0.25), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 14, 1.6] },
  });
  map.addLayer({ id: 'areas-hover', type: 'line', source: 'areas', paint: { 'line-color': '#111418', 'line-width': ['case', state('hover'), 2.5, 0], 'line-opacity': ramp(1, 0) } });
  map.addLayer({ id: 'sites-hover', type: 'line', source: 'sites', 'source-layer': 'sites', minzoom: FADE_START, paint: { 'line-color': '#111418', 'line-width': ['case', state('hover'), 1.5, 0], 'line-opacity': 0.85 } });
  map.addLayer({ id: 'sites-sel-casing', type: 'line', source: 'sites', 'source-layer': 'sites', minzoom: FADE_START, paint: { 'line-color': '#111418', 'line-width': ['case', state('sel'), 5, 0] } });
  map.addLayer({ id: 'sites-sel', type: 'line', source: 'sites', 'source-layer': 'sites', minzoom: FADE_START, paint: { 'line-color': MAP_COLORS.select, 'line-width': ['case', state('sel'), 2.5, 0] } });

  // ---- hover and click ------------------------------------------------------
  let hovered: { source: string; sourceLayer?: string; id: string } | null = null;
  const setHover = (ref: typeof hovered) => {
    if (hovered && (!ref || ref.id !== hovered.id || ref.source !== hovered.source)) map.setFeatureState(hovered, { hover: false });
    if (ref) map.setFeatureState(ref, { hover: true });
    hovered = ref;
  };
  let overlay: 'areas' | 'parcels' = 'areas';
  const pick = (e: MapMouseEvent): Hover | null => {
    const sitesOn = overlay === 'parcels' || map.getZoom() >= (FADE_START + FADE_END) / 2;
    const f = map.queryRenderedFeatures(e.point, { layers: [sitesOn ? 'sites-fill' : 'areas-fill'] })[0];
    if (!f || f.id == null) return null;
    return sitesOn ? { kind: 'site', id: String(f.id) } : { kind: 'area', name: String(f.id) };
  };
  let raf = 0, last: MapMouseEvent | null = null;
  map.on('mousemove', (e) => {
    last = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!last) return;
      const h = pick(last);
      setHover(h ? (h.kind === 'site' ? { source: 'sites', sourceLayer: 'sites', id: h.id } : { source: 'areas', id: h.name }) : null);
      map.getCanvas().style.cursor = h?.kind === 'site' ? 'pointer' : '';
      const r = container.getBoundingClientRect();
      hooks.hover(h, r.left + last.point.x, r.top + last.point.y);
    });
  });
  map.on('mouseout', () => { setHover(null); hooks.hover(null, 0, 0); });
  map.on('click', (e) => {
    const h = pick(e);
    if (h?.kind === 'site') hooks.click(h.id);
    else if (h?.kind === 'area') map.flyTo({ center: e.lngLat, zoom: Math.max(map.getZoom(), 13.4) });
  });

  let selected: string | null = null;
  return {
    setStates(source, ids, values) {
      const ref = source === 'sites' ? { source, sourceLayer: 'sites', id: '' } : { source, id: '' };
      const keys = Object.keys(values), st: Record<string, number | null> = {};
      for (let i = 0; i < ids.length; i++) {
        ref.id = ids[i]!;
        for (const k of keys) { const v = values[k]![i]!; st[k] = Number.isFinite(v) ? v : null; }
        map.setFeatureState(ref, st);
      }
    },
    paint(key, stops, none = MAP_COLORS.none, areaStops = stops) {
      const value = ['feature-state', key] as unknown as ExpressionSpecification;
      const color = (st: Array<[number, string]>) => [
        'case', ['!=', ['typeof', value], 'number'], none,
        ['interpolate', ['linear'], value, ...st.flat()],
      ] as unknown as ExpressionSpecification;
      map.setPaintProperty('sites-fill', 'fill-color', color(stops));
      map.setPaintProperty('areas-fill', 'fill-color', color(areaStops));
    },
    select(siteId, lngLat) {
      if (selected) map.removeFeatureState({ source: 'sites', sourceLayer: 'sites', id: selected }, 'sel');
      selected = siteId;
      if (siteId) map.setFeatureState({ source: 'sites', sourceLayer: 'sites', id: siteId }, { sel: true });
      if (siteId && lngLat) map.flyTo({ center: lngLat, zoom: Math.max(map.getZoom(), 16), essential: true });
    },
    setAreas(next) {
      map.removeFeatureState({ source: 'areas' });
      (map.getSource('areas') as GeoJSONSource).setData({
        type: 'FeatureCollection',
        features: next.map((a) => ({ type: 'Feature', geometry: a.geometry, properties: { name: a.name } })),
      });
    },
    setOverlay(mode) {
      if (mode === overlay) return;
      overlay = mode;
      // Below its minzoom a layer fetches no tiles, so the wide low-zoom sites
      // tiles are only downloaded when parcels are pinned.
      const min = mode === 'parcels' ? 0 : FADE_START;
      for (const id of ['sites-fill', 'sites-hover', 'sites-sel-casing', 'sites-sel']) map.setLayerZoomRange(id, min, 24);
      map.setPaintProperty('sites-fill', 'fill-opacity', mode === 'parcels' ? 0.92 : ramp(0, 0.92));
      map.setPaintProperty('areas-fill', 'fill-opacity', mode === 'parcels' ? 0 : ramp(0.85, 0));
      map.setPaintProperty('areas-line', 'line-opacity', mode === 'parcels' ? 0.35 : ramp(0.55, 0.25));
    },
    idle: () => new Promise((r) => {
      map.once('idle', () => r());
      map.triggerRepaint();
    }),
    resize: () => map.resize(),
    raw: map,
  };
}

