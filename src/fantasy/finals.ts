// Cricsheet's downloads → the IPL matches in them. The last week's matches come as one small zip
// (recently_added_7_male_json.zip, about 0.3 MB), so nothing asks for the whole archive.

import type { CricsheetMatch } from './cricsheet';

export interface FinalSource {
  /** IPL matches added lately. `since` is what the last call returned; null means nothing has changed since then. */
  recent(since: string | null): Promise<{ stamp: string; matches: [string, CricsheetMatch][] } | null>;
}

const URL_RECENT = 'https://cricsheet.org/downloads/recently_added_7_male_json.zip';
const MAX_BYTES = 30_000_000;

export const cricsheet = (get: typeof fetch = fetch): FinalSource => ({
  async recent(since) {
    const r = await get(URL_RECENT, since ? { headers: { 'if-modified-since': since } } : {});
    if (r.status === 304) return null;
    if (!r.ok) throw new Error(`Cricsheet: HTTP ${r.status}`);
    const stamp = r.headers.get('last-modified') ?? '';
    if (since && stamp === since) { await r.body?.cancel(); return null; }
    const buf = await r.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) throw new Error('Cricsheet: the file is far bigger than expected');
    const matches: [string, CricsheetMatch][] = [];
    for await (const [name, text] of unzip(new Uint8Array(buf), n => /^\d+\.json$/.test(n))) {
      if (!text.includes('"Indian Premier League"')) continue;
      const m = JSON.parse(text) as CricsheetMatch;
      if (m.info?.event?.name === 'Indian Premier League') matches.push([name.replace('.json', ''), m]);
    }
    return { stamp, matches };
  },
});

/** The files of a zip, one at a time: stored or deflated, no zip64 (these are small). */
export async function* unzip(b: Uint8Array, want: (name: string) => boolean): AsyncGenerator<[string, string]> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), text = new TextDecoder();
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Not a zip file');
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(at, true) !== 0x02014b50) throw new Error('Broken zip file');
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), nameLen = v.getUint16(at + 28, true);
    const name = text.decode(b.subarray(at + 46, at + 46 + nameLen)), local = v.getUint32(at + 42, true);
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    if (!want(name)) continue;
    const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), raw = b.slice(from, from + size);
    if (method === 0) { yield [name, text.decode(raw)]; continue; }
    if (method !== 8) throw new Error(`Zip method ${method}`);
    yield [name, await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()];
  }
}
