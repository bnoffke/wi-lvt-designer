// Read named columns of a web asset with range requests (hyparquet): only the
// column chunks asked for are downloaded. Ported from madison-tax-map.
import { asyncBufferFromUrl, cachedAsyncBuffer, parquetMetadataAsync, parquetRead, type AsyncBuffer } from 'hyparquet';
import { decompress as zstd } from 'fzstd';
import type { WebAsset } from './manifest';

export interface Columns {
  n: number;
  col(name: string): ArrayLike<unknown> | undefined;
}

/** Columns the file lacks are skipped (col() returns undefined). */
export async function readColumns(file: AsyncBuffer, columns?: string[]): Promise<Columns> {
  const metadata = await parquetMetadataAsync(file);
  const n = Number(metadata.num_rows);
  const present = new Set(metadata.schema.slice(1).map((s) => s.name));
  const wanted = columns?.filter((c) => present.has(c));
  const parts = new Map<string, Array<{ start: number; data: ArrayLike<unknown> }>>();
  await parquetRead({
    file,
    metadata,
    columns: wanted,
    compressors: { ZSTD: (input, outputLength) => zstd(input, new Uint8Array(outputLength)) },
    onChunk: (c) => {
      let list = parts.get(c.columnName);
      if (!list) parts.set(c.columnName, (list = []));
      list.push({ start: c.rowStart, data: c.columnData });
    },
  });
  const cols = new Map<string, ArrayLike<unknown>>();
  for (const [name, list] of parts) {
    if (list.length === 1 && list[0]!.start === 0) {
      cols.set(name, list[0]!.data);
      continue;
    }
    const out = new Array<unknown>(n);
    for (const { start, data } of list) for (let i = 0; i < data.length && start + i < n; i++) out[start + i] = data[i];
    cols.set(name, out);
  }
  return { n, col: (name) => cols.get(name) };
}

/** Ranged reads of an asset; byteLength from the manifest saves a HEAD request. */
export async function remote(a: WebAsset): Promise<AsyncBuffer> {
  const url = new URL(a.url, location.href).href;
  return cachedAsyncBuffer(await asyncBufferFromUrl({ url, byteLength: a.bytes }));
}

export const f64 = (v: ArrayLike<unknown> | undefined, n: number): Float64Array => {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = v?.[i];
    out[i] = typeof x === 'number' ? x : typeof x === 'bigint' ? Number(x) : NaN;
  }
  return out;
};

export const strs = (v: ArrayLike<unknown> | undefined, n: number): (string | null)[] => {
  const out = new Array<string | null>(n);
  for (let i = 0; i < n; i++) {
    const x = v?.[i];
    out[i] = x == null || x === '' ? null : String(x);
  }
  return out;
};
