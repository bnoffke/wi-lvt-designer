// Small DOM helpers (no framework).

type Attrs = Record<string, string | number | boolean>;
type Child = Node | string;

export function $(id: string): HTMLElement {
  const n = document.getElementById(id);
  if (!n) throw new Error(`#${id} missing`);
  return n;
}

export function $input(id: string): HTMLInputElement {
  return $(id) as HTMLInputElement;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
}

export function sv(tag: string, attrs: Attrs = {}, text?: string | number): SVGElement {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = String(text);
  return n;
}

/** A CSS custom property's current value (theme- and dark-mode-aware). */
export const css = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const key = (color: string, line = false) => el('i', { class: 'key' + (line ? ' line' : ''), style: `background:${color}` });

export type Cell = string | Node | Array<string | Node>;

export function table(host: string, head: string[], rows: Cell[][], opts: { cls?: (i: number) => string } = {}): void {
  const t = el('table'), hr = el('tr');
  head.forEach((x) => hr.append(el('th', { scope: 'col' }, x)));
  t.append(el('thead', {}, hr));
  const b = el('tbody');
  rows.forEach((r, i) => {
    const c = opts.cls?.(i);
    const tr = el('tr', c ? { class: c } : {});
    r.forEach((cell) => {
      const td = el('td');
      td.append(...(Array.isArray(cell) ? cell : [cell]));
      tr.append(td);
    });
    b.append(tr);
  });
  t.append(b);
  $(host).replaceChildren(t);
}

/** [r, g, b] from #rrggbb. */
export const hex = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];

export function mix(a: string, b: string, t: number): string {
  const x = hex(a), y = hex(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, '0')).join('');
}
