// One floating tooltip for charts, the matrix and the map.
import { $, el, key } from './dom';

/** [value, label, color?] */
export type TipRow = [string, string, string?];

let tip: HTMLElement | null = null;

export function showTip(x: number, y: number, title: string, rows: TipRow[]): void {
  tip ??= $('tip');
  tip.replaceChildren(el('div', { class: 't' }, title), ...rows.map(([v, l, c]) => {
    const r = el('div', { class: 'r' });
    if (c) r.append(key(c, true));
    r.append(el('b', {}, v), l);
    return r;
  }));
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(x + 14, innerWidth - w - 8)) + 'px';
  tip.style.top = (y - h - 12 < 8 ? y + 16 : y - h - 12) + 'px';
}

export function hideTip(): void {
  if (tip) tip.hidden = true;
}

/** Tooltip on pointer and on keyboard focus. */
export function keyTip(node: Element, title: string, rows: () => TipRow[]): void {
  const at = () => {
    const r = node.getBoundingClientRect();
    showTip(r.left + r.width / 2, r.top, title, rows());
  };
  node.addEventListener('focus', at);
  node.addEventListener('blur', hideTip);
  node.addEventListener('pointermove', (e) => showTip((e as PointerEvent).clientX, (e as PointerEvent).clientY, title, rows()));
  node.addEventListener('pointerleave', hideTip);
}
