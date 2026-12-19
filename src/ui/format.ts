// Number formatting shared by the page and the map.

const abs$ = (x: number) => '$' + Math.abs(Math.round(x)).toLocaleString('en-US');

export const pct = (x: number, dp = 0): string => {
  const s = (Math.abs(x) * 100).toFixed(dp);
  return (+s === 0 ? '' : x > 0 ? '+' : '−') + s + '%';
};
export const share = (x: number): string => (x * 100).toFixed(1) + '%';
export const usd = (x: number): string => (x < 0 ? '−' : '') + abs$(x);
export const dusd = (x: number): string => {
  const r = Math.round(x);
  return (r === 0 ? '' : r > 0 ? '+' : '−') + abs$(r);
};
export const musd = (x: number): string => '$' + (x / 1e6).toFixed(1) + 'M';
export const k$ = (v: number): string => (v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : '$' + Math.round(v / 1000) + 'k');
export const ratioText = (d: number): string => {
  if (d > 0.995) return 'Land only';
  const r = 1 / (1 - d);
  return '1:' + (r < 9.95 ? r.toFixed(1).replace(/\.0$/, '') : String(Math.round(r)));
};
export const exText = (e: number): string => (e < 500 ? '$0' : '$' + Math.round(e / 1000) + 'k');
export const word = (x: number): string => (Math.abs(x) < 0.005 ? 'about the same' : x < 0 ? 'pays less' : 'pays more');
export const count = (n: number): string => n.toLocaleString('en-US');
