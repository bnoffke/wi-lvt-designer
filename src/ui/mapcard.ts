// The map card: overlay and % / $ toggles, legend, address search, the selected
// property, and recoloring the map when the selected phase's (ratio, exemption)
// changes.
//
// A recolor is: roll parcel bills up to sites and areas (~1 ms), push them as
// feature-state (~15 ms for ~65k sites), then MapLibre applies the states and
// repaints (~150-300 ms). While a phase dot is dragged the map waits for release.
import { AREA_SET_KEYS, AREA_SETS, type AreaSet, type Overlay } from '../config/overlays';
import { f64, readColumns, remote, strs } from '../data/assets';
import { loadAddresses, searchAddresses, siteGroups, type AddressIndex } from '../data/lvt';
import { asset, type Manifest } from '../data/manifest';
import { divergingStops, niceCeil, quantileBreaks, sequentialStops } from '../map/colors';
import type { AreaCensus, AreaShape, Hover, MapView } from '../map/map';
import { rollup, type Rollup } from '../model/rollup';
import { soleParcel } from '../data/property';
import { MAXABS, PROP, type Ctx, type Unit } from '../state';
import { $, el, table } from './dom';
import { dusd, exText, pct, ratioText, usd } from './format';
import { hideTip, showTip, type TipRow } from './tip';

export interface MapCard {
  /** Call after every state change; recolors only when the phase's point moved. */
  update(): void;
  /** Select a site and fly to it. */
  select(siteId: string | null, lngLat?: [number, number] | null): void;
}

export interface Perf {
  /** Last recolor: roll-up + feature-state push, ms. */
  recolorMs: number;
  /** Last recolor until the map was idle again, ms. */
  recolorIdleMs: number;
  recolors: number;
  mapReadyMs: number;
  /** The MapLibre map once loaded (QA scripts). */
  map?: unknown;
}

export const perf: Perf = { recolorMs: NaN, recolorIdleMs: NaN, recolors: 0, mapReadyMs: NaN };

/** `useProperty` makes a parcel the grid's property lens. */
export function mountMapCard(ctx: Ctx, manifest: Manifest, onState: () => void, useProperty: (pid: string) => void): MapCard {
  const { data, model, S } = ctx;
  const status = $('map-status');
  let view: MapView | null = null;
  let applied = '';
  let timer = 0;
  let addresses: AddressIndex | null = null;
  let siteAddr: Map<string, string> | null = null;

  const siteBufs: Rollup = { n: data.siteIds.length, today: new Float64Array(data.siteIds.length), plan: new Float64Array(data.siteIds.length) };
  const siteIndex = new Map(data.siteIds.map((s, i) => [s, i]));
  const bufs = (n: number): Rollup => ({ n, today: new Float64Array(n), plan: new Float64Array(n) });
  /** Per area set: names, each taxed parcel's index (-1 none), roll-up buffers, lot areas. */
  const sets = Object.fromEntries(AREA_SET_KEYS.map((k) => {
    const { names, of } = data.areas[k], n = names.length;
    return [k, { names, of, index: new Map(names.map((s, i) => [s, i])), r: bufs(n), lot: new Float64Array(n) }];
  })) as Record<AreaSet, { names: string[]; of: Int32Array; index: Map<string, number>; r: Rollup; lot: Float64Array }>;
  /** The shown areas by name, for their labels and census figures. */
  let shapes = new Map<string, AreaShape>();
  const setShapes = (shp: AreaShape[]) => { shapes = new Map(shp.map((a) => [a.name, a])); };
  /** The area set picked (kept while parcels are shown), and the one the map holds. */
  let areaSet: AreaSet = S.overlay === 'parcels' ? 'area_plans' : S.overlay;
  let shownSet: AreaSet | null = null;

  // The $ scale is fixed for the whole page (the 75th percentile of changes at
  // land only, where they are largest), so colors compare across phases.
  const landOnly = rollup(model, data.land, data.impr, data.site, data.siteIds.length, 1, 0);
  const usdMax = (() => {
    const dv: number[] = [];
    for (let i = 0; i < landOnly.n; i++) if (landOnly.today[i]! > 0) dv.push(Math.abs(landOnly.plan[i]! - landOnly.today[i]!));
    dv.sort((a, b) => a - b);
    return niceCeil(dv[Math.floor(dv.length * 0.75)] ?? 1000);
  })();

  // Lot area of each area: the sum of its sites' lots (a site counts toward the
  // area of its first taxed parcel).
  for (const x of Object.values(sets)) {
    const siteArea = new Int32Array(data.siteIds.length).fill(-1);
    for (let k = 0; k < data.site.length; k++) if (siteArea[data.site[k]!]! < 0) siteArea[data.site[k]!] = x.of[k]!;
    siteArea.forEach((a, s) => { if (a >= 0) x.lot[a] = x.lot[a]! + data.siteLot[s]!; });
  }

  // Tax per sq ft of lot is skewed (a tower pays 100× a house per sq ft), so its
  // scale steps through quantiles of today's and land-only values pooled; it is
  // fixed for the page, so phases compare.
  const lotStops = (() => {
    const v: number[] = [];
    for (let i = 0; i < landOnly.n; i++) {
      const a = data.siteLot[i]!;
      if (a > 0 && landOnly.today[i]! > 0) v.push(landOnly.today[i]! / a, landOnly.plan[i]! / a);
    }
    v.sort((a, b) => a - b);
    return sequentialStops(quantileBreaks(v, [0.02, 0.15, 0.35, 0.55, 0.75, 0.9, 0.98]));
  })();
  const perSqft = (v: number) => (v >= 10 ? '$' + v.toFixed(0) : '$' + v.toFixed(2));

  // ---- overlay toggle ------------------------------------------------------
  const overlayButtons = [...document.querySelectorAll<HTMLButtonElement>('#overlay button')];
  overlayButtons.forEach((b) => b.addEventListener('click', () => {
    S.overlay = b.dataset.o as Overlay;
    applyOverlay();
    onState();
  }));

  /** Point the map at the picked overlay, loading an area set's shapes once. */
  let areaReq = 0;
  function applyOverlay() {
    overlayButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.o === S.overlay)));
    if (S.overlay !== 'parcels') areaSet = S.overlay;
    subtitle();
    if (!view) return;
    view.setOverlay(S.overlay === 'parcels' ? 'parcels' : 'areas');
    if (shownSet === areaSet) return;
    const want = areaSet, req = ++areaReq;
    void loadAreaSet(manifest, want).then((shp) => {
      if (req !== areaReq || !view) return;
      view.setAreas(shp);
      setShapes(shp);
      shownSet = want;
      applied = '';
      recolor();
    }).catch((e) => console.error(e));
  }

  // ---- unit toggle and legend ---------------------------------------------
  const unitButtons = [...document.querySelectorAll<HTMLButtonElement>('#unit button')];
  unitButtons.forEach((b) => b.addEventListener('click', () => {
    S.unit = b.dataset.unit as Unit;
    paint();
    onState();
  }));

  const stopsFor = () => (S.unit === 'lot' ? lotStops : divergingStops(S.unit === 'pct' ? MAXABS : usdMax));

  function legend() {
    const stops = stopsFor();
    const grad = `linear-gradient(90deg, ${stops.map(([, c], i) => `${c} ${(i / (stops.length - 1)) * 100}%`).join(', ')})`;
    const [d, e] = S.path[S.phase]!;
    const lo = stops[0]![0], mid = stops[Math.floor(stops.length / 2)]![0], hi = stops[stops.length - 1]![0];
    const f = (v: number) => (S.unit === 'pct' ? pct(v) : dusd(v));
    $('legend').replaceChildren(
      el('div', { class: 't' }, S.unit === 'pct' ? 'Change in tax' : S.unit === 'usd' ? 'Change in tax, dollars a year' : 'Tax per sq ft of lot, a year'),
      el('div', { class: 'bar', style: `background:${grad}` }),
      S.unit === 'lot'
        ? el('div', { class: 'ticks' }, el('span', {}, perSqft(lo)), el('span', {}, perSqft(mid)), el('span', {}, perSqft(hi) + '+'))
        : el('div', { class: 'ticks' }, el('span', {}, f(lo)), el('span', {}, 'no change'), el('span', {}, f(hi) + '+')),
      el('div', { class: 'keys' }, el('span', {}, el('i', { style: 'background:#d3d8dd' }), 'Exempt'), el('span', {}, `${ratioText(d)}, ${exText(e)}`)),
    );
  }

  function paint() {
    unitButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.unit === S.unit)));
    legend();
    view?.paint(S.unit === 'pct' ? 'c' : S.unit === 'usd' ? 'u' : 's', stopsFor());
    subtitle();
  }

  function subtitle() {
    const areas = S.overlay === 'parcels' ? '' : AREA_SETS[S.overlay].plural;
    $('map-sub').textContent = S.unit === 'lot'
      ? "Each property's modeled tax divided by its lot area, on one scale for every phase. Weighting the tax toward land makes it follow location, so neighbors look more alike."
        + (areas ? ` Zoomed out, ${areas} show their total tax over their total lot area.` : '')
      : "Change in each property's tax from today." + (areas ? ` Zoomed out, ${areas} show the change for all their parcels.` : '');
  }

  // ---- recolor ---------------------------------------------------------------
  function recolor() {
    timer = 0;
    if (!view) return;
    const [d, e] = S.path[S.phase]!;
    const k = `${d}|${e}|${shownSet}`;
    if (k === applied) return;
    applied = k;
    const t0 = performance.now();
    rollup(model, data.land, data.impr, data.site, siteBufs.n, d, e, siteBufs);
    push('sites', data.siteIds, siteBufs, data.siteLot);
    if (shownSet) { // the only set hover reads; picking another recolors
      const x = sets[shownSet];
      rollup(model, data.land, data.impr, x.of, x.r.n, d, e, x.r);
      push('areas', x.names, x.r, x.lot);
    }
    perf.recolorMs = performance.now() - t0;
    perf.recolors++;
    void view.idle().then(() => {
      perf.recolorIdleMs = performance.now() - t0;
      if (!timer && applied === k) status.hidden = true;
    });
    legend();
    picked();
  }

  const cBuf = new Float64Array(Math.max(siteBufs.n, ...AREA_SET_KEYS.map((k) => sets[k].r.n)));
  const uBuf = new Float64Array(cBuf.length);
  const sBuf = new Float64Array(cBuf.length);
  function push(source: 'sites' | 'areas', ids: string[], r: Rollup, lot: Float64Array) {
    for (let i = 0; i < r.n; i++) {
      const t = r.today[i]!;
      cBuf[i] = t > 0 ? r.plan[i]! / t - 1 : NaN;
      uBuf[i] = t > 0 ? r.plan[i]! - t : NaN;
      sBuf[i] = t > 0 && lot[i]! > 0 ? r.plan[i]! / lot[i]! : NaN;
    }
    view!.setStates(source, ids, { c: cBuf.subarray(0, r.n), u: uBuf.subarray(0, r.n), s: sBuf.subarray(0, r.n) });
  }

  // Applying ~65k feature-states costs MapLibre ~150-300 ms of main-thread time
  // whatever the zoom (it walks every cached tile), so while a dot is dragged
  // the map waits and recolors once on release; the matrix and charts stay live.
  function schedule() {
    if (!view || timer) return;
    const [d, e] = S.path[S.phase]!;
    if (`${d}|${e}|${shownSet}` === applied) return;
    if (ctx.dragging()) {
      status.hidden = false;
      status.replaceChildren('Release to update the map');
      return;
    }
    status.hidden = false;
    status.replaceChildren(el('span', { class: 'spinner' }), 'Updating the map…');
    timer = requestAnimationFrame(recolor);
  }

  // ---- hover --------------------------------------------------------------
  function siteBills(i: number) {
    return { today: siteBufs.today[i]!, plan: siteBufs.plan[i]! };
  }

  function onHover(h: Hover | null, x: number, y: number) {
    if (!h) return hideTip();
    const yr = S.phase === 0 ? 'Today' : `Phase ${S.phase}`;
    if (h.kind === 'area') {
      const set = shownSet ? sets[shownSet] : null, i = set?.index.get(h.name);
      if (!set || i === undefined) return hideTip();
      const t = set.r.today[i]!, p = set.r.plan[i]!, a = set.lot[i]!, shp = shapes.get(h.name);
      const label = shp?.label ?? h.name, acs = shp?.census ? censusRows(shp.census) : [];
      if (S.unit === 'lot' && a > 0) return showTip(x, y, label, [[perSqft(p / a), `per sq ft of lot, ${yr.toLowerCase()}`], [perSqft(t / a), 'today'], ...acs]);
      return showTip(x, y, label, [[pct(p / t - 1, 1), `all parcels, ${yr.toLowerCase()}`], [dusd(p - t), 'a year in total'], ...acs]);
    }
    const i = siteIndex.get(h.id);
    const title = siteAddr?.get(h.id) ?? 'Property';
    if (i === undefined) return showTip(x, y, title, [['Exempt', 'or no assessed value']]);
    const { today, plan } = siteBills(i), lot = data.siteLot[i]!;
    if (S.unit === 'lot' && lot > 0) {
      return showTip(x, y, title, [[perSqft(plan / lot), `per sq ft of lot, ${yr.toLowerCase()}`], [perSqft(today / lot), 'today'],
        [Math.round(lot).toLocaleString('en-US'), 'sq ft of lot'], ['', groupName(i)]]);
    }
    showTip(x, y, title, [[pct(plan / today - 1, 1), `${yr.toLowerCase()} vs today`], [usd(plan), `a year, from ${usd(today)}`], ['', groupName(i)]]);
  }

  const siteGroup = siteGroups(data);
  const groupName = (site: number) => ctx.groups[siteGroup[site]!]?.name ?? '';

  // ---- selected property ---------------------------------------------------
  function picked() {
    const host = $('picked');
    const i = S.sel ? siteIndex.get(S.sel) : undefined;
    if (!S.sel) { host.hidden = true; return; }
    host.hidden = false;
    const title = siteAddr?.get(S.sel) ?? `Property ${S.sel}`;
    const clear = el('button', { type: 'button', class: 'quiet' }, 'Clear');
    clear.addEventListener('click', () => select(null));
    if (i === undefined) {
      host.replaceChildren(el('div', { class: 'head' }, el('b', {}, title), el('span', {}, 'Exempt, or no assessed value'), clear));
      return;
    }
    const parcels: number[] = [];
    for (let k = 0; k < data.site.length; k++) if (data.site[k] === i) parcels.push(k);
    const bill = (d: number, e: number) => {
      const r = model.rate(d, e);
      let s = 0;
      for (const k of parcels) { const b = data.impr[k]!; s += r * (data.land[k]! + (1 - d) * (b > e ? b - e : 0)); }
      return s;
    };
    const today = bill(0, 0);
    const bills = S.path.map(([d, e]) => bill(d, e));
    const now = bills[S.phase]!;
    const land = parcels.reduce((s, k) => s + data.land[k]!, 0), impr = parcels.reduce((s, k) => s + data.impr[k]!, 0);
    // One tax bill: offer it as the grid's property. A condo building has one per
    // unit, so those are picked by unit address in the grid's search instead.
    const pid = addresses ? soleParcel(data, addresses, i) : null;
    const tools = el('span', { class: 'tools' });
    if (pid && !(S.lens === PROP && S.prop === pid)) {
      const use = el('button', { type: 'button', class: 'quiet' }, 'Shade the grid for this property');
      use.addEventListener('click', () => useProperty(pid));
      tools.append(use);
    } else if (!pid && parcels.length > 1) {
      tools.append(el('span', { class: 'hint' }, `${parcels.length} tax bills: search a unit's address above the grid to design around one`));
    }
    tools.append(clear);
    host.replaceChildren(
      el('div', { class: 'head' },
        el('b', {}, title),
        el('span', {}, `${groupName(i)}${parcels.length > 1 ? ` · ${parcels.length} parcels` : ''} · land ${usd(land)}, buildings ${usd(impr)}${data.siteLot[i]! > 0 ? ` · ${Math.round(data.siteLot[i]!).toLocaleString('en-US')} sq ft lot` : ''}`),
        tools),
      el('div', { class: 'scroll', id: 'picked-table' }),
    );
    table('picked-table', ['', ...S.path.map((_, y) => (y === 0 ? 'Today' : `P${y}`))], [
      ['Tax', ...bills.map((b) => usd(b))],
      ['Change', ...bills.map((b) => (b === today ? '' : `${pct(b / today - 1)}`))],
      ...(data.siteLot[i]! > 0 ? [['Per sq ft of lot', ...bills.map((b) => perSqft(b / data.siteLot[i]!))]] : []),
    ]);
    const tr = host.querySelectorAll('tr');
    tr.forEach((row) => row.children[S.phase + 1]?.classList.add('sel-col'));
    host.querySelector('.head span')!.append(` · ${S.phase === 0 ? 'today' : `phase ${S.phase}`}: ${usd(now)} (${pct(now / today - 1, 1)})`);
  }

  function select(siteId: string | null, lngLat?: [number, number] | null) {
    S.sel = siteId;
    view?.select(siteId, lngLat);
    picked();
    onState();
  }

  // ---- search ----------------------------------------------------------------
  const ensureAddresses = async () => {
    if (addresses) return addresses;
    const a = await loadAddresses(manifest);
    if (addresses) return addresses;
    addresses = a;
    siteAddr = new Map();
    addresses.siteId.forEach((s, k) => { if (!siteAddr!.has(s)) siteAddr!.set(s, addresses!.addr[k]!); });
    return addresses;
  };
  mountSearch($('search'), ensureAddresses, (k) => {
    const a = addresses!;
    select(a.siteId[k]!, a.lngLat[k]);
  });

  // ---- boot -------------------------------------------------------------------
  status.hidden = false;
  status.replaceChildren(el('span', { class: 'spinner' }), 'Loading the map…');
  legend();
  $('h-map').textContent = `Who pays more, property by property`;
  const t0 = performance.now();
  void (async () => {
    try {
      const first = areaSet;
      const [{ createMapView }, areas] = await Promise.all([import('../map/map'), loadAreaSet(manifest, first)]);
      view = await createMapView($('map'), manifest.layers.sites.url, areas, {
        hover: onHover,
        click: (id) => select(id),
      });
      shownSet = first;
      setShapes(areas);
      perf.map = view.raw;
      applyOverlay();
      paint();
      recolor();
      if (S.sel) {
        view.select(S.sel);
        void ensureAddresses().then(() => {
          const k = addresses!.siteId.indexOf(S.sel!);
          if (k >= 0) view!.select(S.sel, addresses!.lngLat[k]);
          picked();
        });
      }
      await view.idle();
      perf.mapReadyMs = performance.now() - t0;
      status.hidden = true;
      // Addresses for tooltips, once the map is up.
      void ensureAddresses().then(() => picked()).catch(() => undefined);
    } catch (e) {
      console.error(e);
      status.replaceChildren(`The map could not load: ${e instanceof Error ? e.message : String(e)}`);
    }
  })();
  addEventListener('resize', () => view?.resize());

  applyOverlay();

  return {
    update() {
      applyOverlay();
      schedule();
      legend();
      if (S.sel) picked();
    },
    select(siteId, lngLat) { select(siteId, lngLat); },
  };
}

const shapeCache = new Map<AreaSet, Promise<AreaShape[]>>();
/** An area set's shapes, fetched once per page. */
export function loadAreaSet(m: Manifest, k: AreaSet): Promise<AreaShape[]> {
  let p = shapeCache.get(k);
  if (!p) shapeCache.set(k, (p = loadAreas(m, k)));
  return p;
}

const CENSUS_COLUMNS = [
  'acs_median_household_income', 'acs_median_household_income_moe',
  'acs_renter_households_share', 'acs_renter_households_share_moe', 'pct_population_in_city',
];

/** Tooltip rows for a census area: income and renter share with their 90% margins. */
export function censusRows(c: AreaCensus): TipRow[] {
  const rows: TipRow[] = [];
  // The margin formula for shares breaks down (to ±0) at 0% and 100%.
  const edge = c.renterShare <= 0 || c.renterShare >= 1;
  const moe = (v: number, f: (x: number) => string) => (Number.isFinite(v) ? ` ± ${f(v)}` : '');
  if (Number.isFinite(c.income)) rows.push([usd(c.income) + moe(c.incomeMoe, usd), 'median household income']);
  if (Number.isFinite(c.renterShare)) rows.push([`${Math.round(c.renterShare * 100)}%` + (edge ? '' : moe(c.renterShareMoe * 100, (x) => `${Math.round(x)}`)), 'of households rent']);
  if (rows.length && c.inCity < 0.95) rows.push(['', 'census figures reach past the city line']);
  return rows;
}

/** An area set's shapes, labels and (census areas) ACS figures from its web asset. */
async function loadAreas(m: Manifest, set: AreaSet): Promise<AreaShape[]> {
  const { model, field, census } = AREA_SETS[set], a = asset(m, model);
  if (!a) return [];
  const c = await readColumns(await remote(a), [field, 'geom_4326_geojson', ...(census ? [census.nameField, ...CENSUS_COLUMNS] : [])]);
  const names = strs(c.col(field), c.n), geo = c.col('geom_4326_geojson');
  const titles = census ? strs(c.col(census.nameField), c.n) : [];
  const [income, incomeMoe, renterShare, renterShareMoe, inCity] = CENSUS_COLUMNS.map((k) => f64(c.col(k), c.n));
  const out: AreaShape[] = [];
  for (let i = 0; i < c.n; i++) {
    const raw = geo?.[i];
    const g = (typeof raw === 'string' ? JSON.parse(raw) : raw) as GeoJSON.Geometry | null;
    if (names[i] && g && typeof g === 'object' && 'type' in g) {
      out.push({
        name: names[i]!, geometry: g,
        label: census ? census.label(names[i]!, titles[i] ?? '') : names[i]!,
        ...(census ? { census: { income: income![i]!, incomeMoe: incomeMoe![i]!, renterShare: renterShare![i]!, renterShareMoe: renterShareMoe![i]!, inCity: inCity![i]! } } : {}),
      });
    }
  }
  return out;
}

export interface Search {
  /** Show this text in the field (the picked address), or clear it. */
  set(text: string): void;
  input: HTMLInputElement;
}

export function mountSearch(
  host: HTMLElement, load: () => Promise<AddressIndex>, onPick: (k: number) => void,
  opts: { id?: string; placeholder?: string; label?: string } = {},
): Search {
  const id = opts.id ?? 'search';
  let idx: AddressIndex | null = null;
  let hits: number[] = [];
  let active = -1;
  const input = el('input', {
    type: 'search', id: `${id}-q`, placeholder: opts.placeholder ?? 'Find an address…', 'aria-label': opts.label ?? 'Find an address',
    autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': `${id}-results`,
  });
  const list = el('ul', { class: 'search-results card', id: `${id}-results`, role: 'listbox' });
  list.hidden = true;
  const icon = el('span');
  icon.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  host.append(icon, input, list);

  const render = () => {
    list.replaceChildren();
    const q = input.value.trim();
    if (q.length < 2) { list.hidden = true; input.setAttribute('aria-expanded', 'false'); return; }
    if (!idx) list.append(el('li', { class: 'empty' }, 'Loading addresses…'));
    else if (!hits.length) list.append(el('li', { class: 'empty' }, 'No addresses found.'));
    else hits.forEach((k, i) => {
      const li = el('li', { role: 'option', id: `${id}-r${i}`, 'aria-selected': String(i === active) }, idx!.addr[k]!);
      li.addEventListener('mousedown', (e) => { e.preventDefault(); pick(i); });
      list.append(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-activedescendant', active >= 0 ? `${id}-r${active}` : '');
  };
  const pick = (i: number) => {
    const k = hits[i];
    if (k === undefined || !idx) return;
    input.value = idx.addr[k]!;
    list.hidden = true;
    input.blur();
    onPick(k);
  };
  const refresh = async () => {
    try { idx ??= await load(); } catch (e) { console.error(e); }
    hits = idx ? searchAddresses(idx, input.value) : [];
    active = hits.length ? 0 : -1;
    render();
  };
  let t = 0;
  input.addEventListener('focus', () => { void load().then((x) => { idx = x; }).catch(() => undefined); });
  input.addEventListener('input', () => { clearTimeout(t); render(); t = window.setTimeout(() => void refresh(), 120); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(hits.length - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(active); }
    else if (e.key === 'Escape') { list.hidden = true; input.blur(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 100));
  return { input, set: (text) => { input.value = text; } };
}
