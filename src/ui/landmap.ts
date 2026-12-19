// The land allocation map: each site's land share (land ÷ total value of its
// taxed parcels) or its LVAI (land share ÷ citywide share), optionally for one
// property class only. Area plans show the same when zoomed out.
import { loadAddresses, siteGroups, type AddressIndex, type ParcelData } from '../data/lvt';
import type { Manifest } from '../data/manifest';
import { landShareStops, lvaiStops, MAP_COLORS } from '../map/colors';
import type { Hover, MapView } from '../map/map';
import type { Model } from '../model/model';
import { $, el, table } from './dom';
import { count, pct, share, usd } from './format';
import { loadAreas, mountSearch } from './mapcard';
import { hideTip, showTip, type TipRow } from './tip';

export interface LandClass {
  key: string;
  name: string;
  short: string;
  /** CSS custom property. */
  color: string;
  /** Per parcel, 1 if in the class; null for every parcel. */
  mask: Uint8Array | null;
}

export interface LandState {
  metric: 'share' | 'lvai';
  filter: string;
  sel: string | null;
}

/** log2 of LVAI at the ends of the scale: ¼× to 4×. */
const LVAI_MAX = 2;
/** Filtered-out properties: drawn faintly so the selected class stands out. */
const FADED = 'rgba(205, 210, 216, 0.35)';

interface Sums { L: Float64Array; V: Float64Array; N: Int32Array }

export function mountLandMap(o: {
  data: ParcelData; model: Model; classes: LandClass[]; city: number; manifest: Manifest; S: LandState; onState: () => void;
}): { update(): void; raw(): unknown } {
  const { data, model, classes, city, manifest, S } = o;
  const nS = data.siteIds.length, nA = data.areaNames.length;
  const siteIndex = new Map(data.siteIds.map((s, i) => [s, i]));
  const areaIndex = new Map(data.areaNames.map((s, i) => [s, i]));
  const siteGroup = siteGroups(data);
  const status = $('map-status');
  let view: MapView | null = null;
  let applied = '';
  let addresses: AddressIndex | null = null;
  let siteAddr: Map<string, string> | null = null;
  const cls = () => classes.find((c) => c.key === S.filter) ?? classes[0]!;

  // Sums by site and area for one class, cached per class.
  const cache = new Map<string, { site: Sums; area: Sums }>();
  function sums(c: LandClass) {
    let hit = cache.get(c.key);
    if (hit) return hit;
    const site = { L: new Float64Array(nS), V: new Float64Array(nS), N: new Int32Array(nS) };
    const area = { L: new Float64Array(nA), V: new Float64Array(nA), N: new Int32Array(nA) };
    for (let k = 0; k < data.land.length; k++) {
      if (c.mask && !c.mask[k]) continue;
      const l = data.land[k]!, v = l + data.impr[k]!, s = data.site[k]!, a = data.area[k]!;
      site.L[s] = site.L[s]! + l; site.V[s] = site.V[s]! + v; site.N[s] = site.N[s]! + 1;
      if (a >= 0) { area.L[a] = area.L[a]! + l; area.V[a] = area.V[a]! + v; area.N[a] = area.N[a]! + 1; }
    }
    hit = { site, area };
    cache.set(c.key, hit);
    return hit;
  }

  const shareBuf = new Float64Array(Math.max(nS, nA)), logBuf = new Float64Array(shareBuf.length);
  function push(source: 'sites' | 'areas', ids: string[], x: Sums) {
    const n = ids.length;
    for (let i = 0; i < n; i++) {
      const s = x.N[i]! && x.V[i]! > 0 ? x.L[i]! / x.V[i]! : NaN;
      shareBuf[i] = s;
      logBuf[i] = Number.isFinite(s) ? Math.log2(Math.max(s / city, 1 / 64)) : NaN;
    }
    view!.setStates(source, ids, { a: shareBuf.subarray(0, n), v: logBuf.subarray(0, n) });
  }

  function recolor() {
    if (!view || applied === S.filter) return;
    applied = S.filter;
    const x = sums(cls());
    push('sites', data.siteIds, x.site);
    push('areas', data.areaNames, x.area);
  }

  // ---- controls and legend ----
  const metricButtons = [...document.querySelectorAll<HTMLButtonElement>('#lmetric button')];
  metricButtons.forEach((b) => b.addEventListener('click', () => { S.metric = b.dataset.m as LandState['metric']; update(); o.onState(); }));
  const select = $('lfilter') as HTMLSelectElement;
  classes.forEach((c) => select.append(el('option', { value: c.key }, c.key === 'all' ? 'All classes' : c.short === c.name ? c.name : `${c.short} (45th–55th pct)`)));
  select.addEventListener('change', () => { S.filter = select.value; update(); o.onState(); });

  const stops = () => (S.metric === 'share' ? landShareStops() : lvaiStops(LVAI_MAX));
  function legend() {
    const st = stops();
    const grad = `linear-gradient(90deg, ${st.map(([, c], i) => `${c} ${(i / (st.length - 1)) * 100}%`).join(', ')})`;
    const c = cls();
    $('legend').replaceChildren(
      el('div', { class: 't' }, S.metric === 'share' ? 'Land share of value' : 'Land value alignment index'),
      el('div', { class: 'bar', style: `background:${grad}` }),
      S.metric === 'share'
        ? el('div', { class: 'ticks' }, el('span', {}, '5% or less'), el('span', {}, '28%'), el('span', {}, '90%+'))
        : el('div', { class: 'ticks' }, el('span', {}, '¼× or less'), el('span', {}, '1×'), el('span', {}, '4×+')),
      ...(S.metric === 'lvai' ? [el('div', { class: 'ticks' }, el('span', {}, 'pays less'), el('span', {}, 'pays more'))] : []),
      el('div', { class: 'keys' },
        el('span', {}, el('i', { style: `background:${MAP_COLORS.none}` }), 'Exempt'),
        ...(c.mask ? [el('span', {}, el('i', { style: `background:${FADED};border:1px solid #c5cbd2` }), 'Other classes')] : [])),
    );
  }

  function update() {
    metricButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === S.metric)));
    select.value = S.filter;
    const c = cls();
    $('h-lmap').textContent = S.metric === 'share' ? 'Where land is most of the value' : 'Who pays more as tax shifts to land';
    $('lmap-sub').textContent = (S.metric === 'share'
      ? 'Each property\'s land value as a share of its total value. Darker green is more land.'
      : `Each property's land share divided by the citywide ${share(city)}. Orange properties (above 1) pay more as tax shifts to land, blue ones pay less. At land only with no exemption, the bill is multiplied by this number.`)
      + (c.mask ? ` Showing ${c.short.toLowerCase()} only.` : ' Zoomed out, area plans show their total land over their total value.');
    view?.paint(S.metric === 'share' ? 'a' : 'v', stops(), c.mask ? FADED : MAP_COLORS.none);
    recolor();
    legend();
    picked();
    if (view) view.select(S.sel);
  }

  // ---- figures for a site or area, for the selected class ----
  function figures(x: Sums, i: number): TipRow[] | null {
    if (!x.N[i] || !(x.V[i]! > 0)) return null;
    const s = x.L[i]! / x.V[i]!, l = s / city;
    return [
      [share(s), 'land share'],
      [`${l.toFixed(2)}×`, 'LVAI'],
      [pct(l - 1), 'at land only, no exemption'],
    ];
  }

  function onHover(h: Hover | null, px: number, py: number) {
    if (!h) return hideTip();
    const c = cls();
    if (h.kind === 'area') {
      const i = areaIndex.get(h.name);
      const rows = i === undefined ? null : figures(sums(c).area, i);
      return showTip(px, py, h.name, rows ? [...rows, [count(sums(c).area.N[i!]!), c.mask ? c.short.toLowerCase() : 'parcels']] : [['', `No ${c.mask ? c.short.toLowerCase() : 'taxable parcels'}`]]);
    }
    const title = siteAddr?.get(h.id) ?? 'Property';
    const i = siteIndex.get(h.id);
    if (i === undefined) return showTip(px, py, title, [['Exempt', 'or no assessed value']]);
    const rows = figures(sums(c).site, i);
    const g = groupName(i);
    showTip(px, py, title, rows ? [...rows, ['', g]] : [['', `No ${c.short.toLowerCase()} here`], ['', g]]);
  }

  // The site's class (the mode of its parcels'), named as in the class list.
  const groupClasses = classes.filter((c) => c.key !== 'all' && c.key !== 'typ');
  const groupName = (i: number) => groupClasses[siteGroup[i]!]?.name ?? '';

  // ---- selected property ----
  function picked() {
    const host = $('picked');
    if (!S.sel) { host.hidden = true; return; }
    host.hidden = false;
    const title = siteAddr?.get(S.sel) ?? `Property ${S.sel}`;
    const clear = el('button', { type: 'button', class: 'quiet' }, 'Clear');
    clear.addEventListener('click', () => choose(null));
    const i = siteIndex.get(S.sel);
    if (i === undefined) {
      host.replaceChildren(el('div', { class: 'head' }, el('b', {}, title), el('span', {}, 'Exempt, or no assessed value'), clear));
      return;
    }
    const c = cls();
    const all: number[] = [];
    for (let k = 0; k < data.site.length; k++) if (data.site[k] === i) all.push(k);
    const inClass = c.mask ? all.filter((k) => c.mask![k]) : all;
    const parcels = inClass.length ? inClass : all;
    const L = parcels.reduce((s, k) => s + data.land[k]!, 0), B = parcels.reduce((s, k) => s + data.impr[k]!, 0);
    const sh = L / (L + B), lv = sh / city;
    const today = model.rate(0, 0) * (L + B), landOnly = model.rate(1, 0) * L;
    const gName = groupName(i);
    const scope = (all.length === 1 ? '' : parcels.length === all.length ? ` · ${all.length} parcels` : ` · ${parcels.length} of ${all.length} parcels (${c.short.toLowerCase()})`)
      + (c.mask && !inClass.length ? ` · no ${c.short.toLowerCase()} here, so the whole property is shown` : '');
    host.replaceChildren(
      el('div', { class: 'head' }, el('b', {}, title), el('span', {}, `${gName}${scope}`), clear),
      el('div', { class: 'scroll', id: 'picked-table' }),
    );
    table('picked-table', ['Land', 'Buildings', 'Land share', 'LVAI', 'Tax today', 'At land only', 'Change'],
      [[usd(L), usd(B), share(sh), `${lv.toFixed(2)}×`, usd(today), usd(landOnly), pct(lv - 1, 1)]]);
  }

  function choose(siteId: string | null, lngLat?: [number, number] | null) {
    S.sel = siteId;
    view?.select(siteId, lngLat);
    picked();
    o.onState();
  }

  const ensureAddresses = async () => {
    if (addresses) return addresses;
    addresses = await loadAddresses(manifest);
    siteAddr = new Map();
    addresses.siteId.forEach((s, k) => { if (!siteAddr!.has(s)) siteAddr!.set(s, addresses!.addr[k]!); });
    return addresses;
  };
  mountSearch($('search'), ensureAddresses, (k) => choose(addresses!.siteId[k]!, addresses!.lngLat[k]));

  // ---- boot ----
  status.hidden = false;
  status.replaceChildren(el('span', { class: 'spinner' }), 'Loading the map…');
  update();
  void (async () => {
    try {
      const [{ createMapView }, areas] = await Promise.all([import('../map/map'), loadAreas(manifest)]);
      view = await createMapView($('map'), manifest.layers.sites.url, areas, { hover: onHover, click: (id) => choose(id) });
      update();
      if (S.sel) {
        void ensureAddresses().then(() => {
          const k = addresses!.siteId.indexOf(S.sel!);
          if (k >= 0) view!.select(S.sel, addresses!.lngLat[k]);
          picked();
        });
      }
      await view.idle();
      status.hidden = true;
      void ensureAddresses().then(() => picked()).catch(() => undefined);
    } catch (e) {
      console.error(e);
      status.replaceChildren(`The map could not load: ${e instanceof Error ? e.message : String(e)}`);
    }
  })();
  addEventListener('resize', () => view?.resize());
  return { update, raw: () => view?.raw };
}
