// Boot: manifest → parcels (web asset or IndexedDB) → model →
// page; the map loads in its own chunk behind it.
import './theme.css';
import { orderLabels, styleFor } from './config/groups';
import { loadAddresses, loadParcels, type ParcelData } from './data/lvt';
import { loadCensus, nearMedian, type CensusTable } from './data/census';
import { findProperty, propertyAt, type Property } from './data/property';
import { fetchManifest } from './data/manifest';
import { E_MAX, Model } from './model/model';
import { TenureModel } from './model/tenure';
import { clampPt, MAX_PHASES, phaseName, PROP, readHash, writeHash, type Ctx, type Group, type Lens, type State } from './state';
import { drawAdded } from './ui/added';
import { drawLines, drawPays, drawQuint } from './ui/charts';
import { $, $input, el } from './ui/dom';
import { usd } from './ui/format';
import { mountMapCard, mountSearch, perf, type MapCard } from './ui/mapcard';
import { bindDrag, drawMatrix, isDragging, matrixTable, resetHeatmap, suggestNext } from './ui/matrix';
import { drawTenure, mountTenure } from './ui/tenure';
import { drawMethod, drawShift, drawTiles } from './ui/sections';
import { mountToc } from './ui/toc';
import { hideTip } from './ui/tip';

const PLACE = 'City of Madison';

function setStatus(text: string, error = false) {
  const s = $('status');
  s.classList.toggle('error', error);
  s.replaceChildren(...(text ? [el('span', { class: 'spinner' }), text] : []));
}

function buildContext(data: ParcelData, tracts: CensusTable | null): Omit<Ctx, 'S' | 'lens' | 'prop' | 'update' | 'setPhase' | 'movePoint' | 'addPoint' | 'stopPlay' | 'dragging'> {
  const labels = orderLabels(data.labels);
  const styles = labels.map((l, i) => styleFor(l, i));
  const model = new Model({
    levy: data.levy,
    groups: styles.map((s, i) => ({ key: s.key, label: labels[i]!, home: s.home })),
    group: data.group, land: data.land, impr: data.impr,
  });
  const tenure = data.tenure ? new TenureModel(model, data.land, data.impr, data.tenure) : null;
  // Homes in tracts where that tenure's median income is near the city's.
  const { names, of } = data.areas.tracts;
  const owner = tenure && tracts ? nearMedian(tracts, names, 'owner') : null, renter = tenure && tracts ? nearMedian(tracts, names, 'renter') : null;
  const inside = (near: boolean[]) => (i: number) => near[of[tenure!.idx[i]!]!] === true;
  const own = owner && ((i: number) => tenure!.homes[i] === 1 && inside(owner.near)(i)), rent = renter && inside(renter.near);
  const income: Lens[] = tenure && own && rent ? [
    { key: 'ownmid', name: 'Median-income homeowners', agg: tenure.agg('own', own), homes: tenure.count('own', own) },
    { key: 'rentmid', name: 'Median-income renters', agg: tenure.agg('rent', rent), homes: tenure.count('rent', rent) },
  ] : [];
  const groups: Group[] = styles.map((style, i) => ({ key: style.key, label: labels[i]!, name: style.name, style, agg: model.group(style.key)! }));
  const lenses: Lens[] = [
    ...(model.homes.n ? [{ key: 'typ', name: 'Median-value home', agg: model.typical }] : []),
    ...(tenure ? [{ key: 'rent', name: 'Rental homes, 2+ units', agg: tenure.agg('rent') }] : []),
    ...income,
    ...groups.map((g) => ({ key: g.key, name: g.key === 'other' ? g.name : `All ${g.name.replace(/^./, (c) => c.toLowerCase())}`, agg: g.agg })),
  ];
  return { model, tenure, data, place: PLACE, groups, group: (k) => groups.find((g) => g.key === k), lenses, medians: income.length ? { owner: owner!.city, renter: renter!.city } : null };
}

async function boot() {
  performance.mark('app:start');
  setStatus('Loading parcel data…');
  const manifest = await fetchManifest();
  // The page works without the tract figures, only with fewer groups to trace.
  const tracts = loadCensus(manifest, 'tracts').catch((err) => { console.warn(err); return null; });
  const data = await loadParcels(manifest);
  performance.mark('data:ready');
  setStatus('Building the model…');
  await new Promise((r) => setTimeout(r, 0)); // let the status paint
  const base = buildContext(data, await tracts);
  performance.mark('model:ready');

  let map: MapCard | null = null;
  let timer = 0;
  const lensKeys = base.lenses.map((l) => l.key);
  const S: State = readHash(location.hash, lensKeys);
  const last = () => S.path.length - 1;

  // ---- the property lens ---------------------------------------------------------
  // The parcel id in the URL is looked up in the address index, which loads on
  // demand; until then the grid says it is finding the property.
  const prop: Ctx['prop'] & { pid: string | null } = { pid: null, loading: false, p: null, missing: false };
  let propLens: Lens | null = null, propReq = 0;
  const lensOf = (): Lens | null => {
    if (S.lens !== PROP) return base.lenses.find((l) => l.key === S.lens) ?? base.lenses[0]!;
    const p = prop.p;
    if (!p?.agg) return null;
    if (propLens?.key !== `${PROP}:${p.pid}`) propLens = { key: `${PROP}:${p.pid}`, name: p.addr, agg: p.agg };
    return propLens;
  };
  function resolveProp() {
    const pid = S.lens === PROP ? S.prop : null;
    if (!pid || prop.pid === pid) return;
    Object.assign(prop, { pid, loading: true, p: null, missing: false });
    const req = ++propReq;
    loadAddresses(manifest).then((idx) => {
      if (req !== propReq) return;
      const p = findProperty(data, idx, pid);
      Object.assign(prop, { loading: false, p, missing: !p });
      if (p) {
        propSearch.set(p.addr);
        if (!S.sel) map?.select(p.site, p.lngLat);
      }
      update();
    }).catch((e) => {
      console.error(e);
      if (req !== propReq) return;
      Object.assign(prop, { loading: false, missing: true });
      update();
    });
  }
  function pickProperty(p: Property) {
    stopPlay();
    ++propReq;
    Object.assign(prop, { pid: p.pid, loading: false, p, missing: false });
    S.lens = PROP; S.prop = p.pid;
    propSearch.set(p.addr);
    if (S.sel !== p.site) map?.select(p.site, p.lngLat);
    update();
  }
  const propSearch = mountSearch($('prop-search'), () => loadAddresses(manifest), (k) => {
    void loadAddresses(manifest).then((idx) => pickProperty(propertyAt(data, idx, k)));
  }, { id: 'prop', placeholder: 'Address, or unit address', label: 'Find a property by address' });
  const useProperty = (pid: string) => {
    void loadAddresses(manifest).then((idx) => {
      const p = findProperty(data, idx, pid);
      if (p) { pickProperty(p); $('h-matrix').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    });
  };

  const ctx: Ctx = {
    ...base, S,
    lens: lensOf,
    prop,
    update,
    setPhase(i) { S.phase = Math.min(Math.max(i, 0), last()); update(); },
    movePoint(i, d, e) { if (i > 0 && i <= last()) { S.path[i] = clampPt(d, e); update(); } },
    addPoint(d, e) {
      stopPlay();
      if (last() >= MAX_PHASES) { edMsg = `A path can have up to ${MAX_PHASES} phases.`; return update(); }
      S.path.push(clampPt(d, e));
      S.phase = last();
      update();
    },
    stopPlay,
    dragging: isDragging,
  };
  const saveHash = () => history.replaceState(null, '', writeHash(S));

  // ---- exact-value editor for the selected phase ----------------------------
  let edMsg = '';
  /** The phase a field was typed into, so a commit on blur lands on it even if the selection moved. */
  const dirty: Record<'ed-ratio' | 'ed-ex', number | null> = { 'ed-ratio': null, 'ed-ex': null };
  function drawEditor() {
    const i = S.phase, [d, e] = S.path[i]!, fixed = i === 0;
    $('ed-phase').textContent = i === 0 ? 'Today' : `Phase ${i} of ${last()}`;
    if (dirty['ed-ratio'] === null) $input('ed-ratio').value = d >= 1 ? '∞' : String(+(1 / (1 - d)).toFixed(2));
    if (dirty['ed-ex'] === null) $input('ed-ex').value = Math.round(e).toLocaleString('en-US');
    $input('ed-ratio').disabled = $input('ed-ex').disabled = fixed;
    ($('remove') as HTMLButtonElement).hidden = fixed;
    $('ed-msg').textContent = edMsg || (fixed
      ? last() ? 'Today is fixed. Select a phase to edit it.' : 'Today is fixed. Double-click the grid to add phase 1.'
      : 'Type ∞ for land only.');
    edMsg = '';
  }
  function commitEditor(which: 'ed-ratio' | 'ed-ex') {
    const i = dirty[which];
    dirty[which] = null;
    if (i === null || i === 0 || i > last()) return drawEditor();
    const text = $input(which).value.replace(/[$,\s]/g, '').replace(/^1:/, '').toLowerCase(), [d, e] = S.path[i]!;
    if (which === 'ed-ratio' && /^(∞|inf|infinity|land(only)?)$/.test(text)) { stopPlay(); return ctx.movePoint(i, 1, e); }
    const v = Number(text);
    if (text === '' || !Number.isFinite(v)) { edMsg = 'Enter a number.'; return drawEditor(); }
    const [lo, hi] = which === 'ed-ratio' ? [1, Infinity] : [0, E_MAX], c = Math.min(Math.max(v, lo), hi);
    if (c !== v) edMsg = which === 'ed-ratio' ? 'The ratio starts at 1 (today).' : `Exemption runs from $0 to ${usd(E_MAX)}.`;
    stopPlay();
    if (which === 'ed-ratio') ctx.movePoint(i, 1 - 1 / c, e); else ctx.movePoint(i, d, c);
  }
  for (const id of ['ed-ratio', 'ed-ex'] as const) {
    $(id).addEventListener('input', () => { dirty[id] ??= S.phase; });
    $(id).addEventListener('change', () => commitEditor(id));
    $(id).addEventListener('keydown', (ev) => { if ((ev as KeyboardEvent).key === 'Enter') commitEditor(id); });
    $(id).addEventListener('focus', () => { stopPlay(); $input(id).select(); });
  }
  $('editor').addEventListener('submit', (ev) => ev.preventDefault());
  $('remove').addEventListener('click', () => {
    if (S.phase === 0) return;
    stopPlay();
    S.path.splice(S.phase, 1);
    S.phase = Math.min(S.phase, last());
    update();
  });

  // ---- controls --------------------------------------------------------------
  function stopPlay() {
    if (timer) { clearInterval(timer); timer = 0; }
    $('play').textContent = '▶';
    $('play').setAttribute('aria-label', 'Play through the phases');
  }
  $('play').addEventListener('click', () => {
    if (timer) return stopPlay();
    if (!last()) return;
    if (S.phase >= last()) S.phase = -1;
    $('play').textContent = '❚❚';
    $('play').setAttribute('aria-label', 'Pause');
    const tick = () => { S.phase++; update(); if (S.phase >= last()) stopPlay(); };
    timer = window.setInterval(tick, 900);
    tick();
  });
  $('phase').addEventListener('input', () => { stopPlay(); S.phase = Number($input('phase').value); update(); });
  $('add').addEventListener('click', () => { const [d, e] = suggestNext(S.path); ctx.addPoint(d, e); });
  $('clear').addEventListener('click', () => { stopPlay(); S.path = [[0, 0]]; S.phase = 0; update(); });
  $('copy').addEventListener('click', () => {
    saveHash();
    const done = (t: string) => { $('copy').textContent = t; setTimeout(() => { $('copy').textContent = 'Copy link'; }, 1500); };
    navigator.clipboard?.writeText(location.href).then(() => done('Copied'), () => done('Copy from the address bar'))
      ?? done('Copy from the address bar');
  });
  /** Forget the property lens's parcel (another lens was picked), and its map selection with it. */
  function clearProperty(deselect: boolean) {
    if (deselect && prop.p && S.sel === prop.p.site) {
      if (map) map.select(null); else S.sel = null;
    }
    ++propReq;
    Object.assign(prop, { pid: null, loading: false, p: null, missing: false });
    S.prop = null;
    propSearch.set('');
  }
  $('lens').addEventListener('change', () => {
    S.lens = ($('lens') as HTMLSelectElement).value;
    if (S.lens !== PROP) clearProperty(true);
    update();
    if (S.lens === PROP && !prop.p) propSearch.input.focus();
  });
  base.lenses.forEach((l) => $('lens').append(el('option', { value: l.key }, l.key === 'typ' ? 'Median-value home (45th–55th percentile)' : l.name)));
  $('lens').append(el('option', { value: PROP }, 'A specific property…'));

  function update() {
    hideTip();
    resolveProp();
    $('prop-ctl').hidden = S.lens !== PROP;
    const n = last(), p = $input('phase');
    p.max = String(n); p.value = String(S.phase); p.disabled = n === 0;
    ($('play') as HTMLButtonElement).disabled = n === 0;
    ($('add') as HTMLButtonElement).disabled = n >= MAX_PHASES;
    ($('clear') as HTMLButtonElement).disabled = n === 0;
    $('phaselab').textContent = S.phase === 0 ? `Today${n ? ` · ${n} phase${n > 1 ? 's' : ''}` : ''}` : `${phaseName(S.phase)} of ${n}`;
    ($('lens') as HTMLSelectElement).value = S.lens;
    $('path-note').textContent = n === 0
      ? 'Start from today: double-click (or double-tap) anywhere on the grid below to add phase 1, then keep double-clicking to add more. Each phase is a ratio and an exemption.'
      : `Your path has ${n} phase${n > 1 ? 's' : ''}. Double-click the grid to add phase ${n + 1}. The link in the address bar saves this path.`;
    drawMatrix(ctx); drawEditor(); matrixTable(ctx); drawTiles(ctx);
    map?.update();
    drawLines(ctx); drawPays(ctx); drawAdded(ctx); drawShift(ctx); drawQuint(ctx);
    if (!isDragging()) { drawTenure(ctx); saveHash(); }
  }

  bindDrag(ctx, () => { drawTenure(ctx); saveHash(); map?.update(); });
  $('where').textContent = `${PLACE}, Wisconsin · ${data.year} assessments and tax roll`;
  setStatus('');
  $('app').hidden = false;
  drawMethod(ctx);
  mountTenure(ctx, manifest);
  update();
  mountToc();
  performance.mark('page:painted');
  map = mountMapCard(ctx, manifest, saveHash, useProperty);
  if (prop.p && !S.sel) map.select(prop.p.site, prop.p.lngLat);
  map.update();

  addEventListener('hashchange', () => {
    const next = readHash(location.hash, lensKeys);
    Object.assign(S, next);
    if (S.lens !== PROP) clearProperty(false); // the URL already says what is selected
    update();
  });
  // Charts are drawn to the width of the content; one drawn while it isn't laid out is redrawn once it is.
  const sections = $('sections');
  let lastW = sections.clientWidth;
  new ResizeObserver(() => requestAnimationFrame(() => {
    const w = sections.clientWidth;
    if (w && w !== lastW) { lastW = w; update(); }
  })).observe(sections);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { resetHeatmap(); update(); });

  // For QA scripts (qa/*.py).
  (window as unknown as { __lvt: unknown }).__lvt = { ctx, perf, change: (k: string, d: number, e: number) => {
    const l = base.lenses.find((x) => x.key === k);
    return l ? base.model.change(l.agg, d, e) : NaN;
  } };
}

boot().catch((e) => {
  console.error(e);
  setStatus(`Could not load the data: ${e instanceof Error ? e.message : String(e)}`, true);
});
