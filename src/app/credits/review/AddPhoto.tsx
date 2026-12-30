'use client';
// The form for a photo somebody gave us: who it shows, the crop (drag, zoom, or arrow keys), who took it and how they
// said yes. The crop is made here, so the original never leaves the computer.

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { useRouter } from 'next/navigation';

export type Pick = { id: string; name: string; country: string; from: number; to: number; years: number[] };
type Crop = { x: number; y: number; zoom: number }; // the middle of the frame, in the photo's own pixels
const FW = 240, FH = 300, MIN = 150, OUT = 600;
const FIELD = 'h-11 w-full border border-frame bg-[#0a1238] px-3 text-base';
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function AddPhoto({ players, secret }: { players: Pick[]; secret: string | null }) {
  const router = useRouter();
  const [who, setWho] = useState<Pick | null>(null), [q, setQ] = useState('');
  const [img, setImg] = useState<ImageBitmap | null>(null), [crop, setCrop] = useState<Crop>({ x: 0, y: 0, zoom: 1 });
  const [mine, setMine] = useState(false), [date, setDate] = useState(''), [replace, setReplace] = useState(false);
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: string }>({});
  const view = useRef<HTMLCanvasElement>(null), drag = useRef<{ x: number; y: number } | null>(null), form = useRef<HTMLFormElement>(null);

  const found = useMemo(() => { const w = plain(q); return w.length < 2 ? [] : players.filter(p => plain(p.name).includes(w)).sort((a, b) => Number(a.years.length > 0) - Number(b.years.length > 0)).slice(0, 8); }, [players, q]);
  const years = players.find(p => p.id === who?.id)?.years ?? [];
  const taken = years.includes(Number(date.slice(0, 4))) && /^\d{4}/.test(date);
  const wide = img ? Math.min(img.width, img.height * 0.8) / crop.zoom : 0;
  const most = img ? Math.max(1, Math.min(img.width, img.height * 0.8) / MIN) : 1;

  /** Keeps the frame inside the photo. */
  const fit = (c: Crop): Crop => {
    if (!img) return c;
    const zoom = Math.min(Math.max(1, c.zoom), most), w = Math.min(img.width, img.height * 0.8) / zoom, h = w / 0.8;
    return { zoom, x: Math.min(Math.max(w / 2, c.x), img.width - w / 2), y: Math.min(Math.max(h / 2, c.y), img.height - h / 2) };
  };
  const draw = (to: HTMLCanvasElement, w: number) => {
    if (!img) return;
    to.width = w; to.height = Math.round(w / 0.8);
    const g = to.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, crop.x - wide / 2, crop.y - wide / 1.6, wide, wide / 0.8, 0, 0, to.width, to.height);
  };
  useEffect(() => { if (view.current) draw(view.current, FW * 2); });

  async function choose(file: File | undefined) {
    setState({});
    setImg(null);
    if (!file) return;
    try {
      const b = await createImageBitmap(file);
      if (Math.min(b.width, b.height * 0.8) < MIN) { setState({ error: `That photo is too small: it has to be at least ${MIN} pixels wide.` }); return; }
      setImg(b);
      setCrop({ x: b.width / 2, y: b.height / 2, zoom: 1 });
    } catch { setState({ error: 'This browser can\'t open that file. Save it as a JPEG and try again (iPhone photos may be HEIC).' }); }
  }
  const move = (dx: number, dy: number) => setCrop(c => fit({ ...c, x: c.x + dx, y: c.y + dy }));
  const onMove = (e: PointerEvent) => {
    if (!drag.current) return;
    const k = wide / FW;
    move((drag.current.x - e.clientX) * k, (drag.current.y - e.clientY) * k);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onKey = (e: KeyboardEvent) => {
    const s = wide / 20, by = ({ ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] } as Record<string, [number, number]>)[e.key];
    if (by) { e.preventDefault(); move(...by); }
    else if (e.key === '+' || e.key === '=') setCrop(c => fit({ ...c, zoom: c.zoom * 1.1 }));
    else if (e.key === '-') setCrop(c => fit({ ...c, zoom: c.zoom / 1.1 }));
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!who) return setState({ error: 'Choose the player first.' });
    if (!img) return setState({ error: 'Choose a photo first.' });
    const f = new FormData(e.currentTarget), out = document.createElement('canvas');
    draw(out, Math.max(MIN, Math.min(OUT, Math.floor(wide / 4) * 4)));
    const text = (k: string) => String(f.get(k) ?? '');
    setState({ busy: true });
    try {
      const r = await fetch('/credits/review/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        key: secret, id: who.id, date: date.trim(), mine, artist: text('artist'), how: text('how'), source: text('source'), nc: f.has('nc'), sure: f.has('sure'), replace: taken && replace, image: out.toDataURL('image/jpeg', 0.93),
      }) });
      const j = await r.json().catch(() => null) as { error?: string } | null;
      if (!r.ok) throw new Error(j?.error ?? `The server said ${r.status}.`);
      setState({ done: `Saved ${who.name}, ${date.slice(0, 4)}. Commit and push it to put it on the site.` });
      form.current?.reset();
      setWho(null); setQ(''); setImg(null); setDate(''); setMine(false); setReplace(false);
      router.refresh();
    } catch (x) { setState({ error: (x as Error).message }); }
  }

  if (!players.length) return <p className="border border-frame bg-[#0a1238] p-4 text-base">Adding photos needs the project&apos;s files. Run <code>npm run dev</code> on your computer and open this page there.</p>;
  return (
    <form ref={form} onSubmit={submit} aria-label="Add a photo" className="grid gap-5 border border-frame bg-[#0a1238]/60 p-4 md:grid-cols-[240px_minmax(0,1fr)]">
      <div>
        <div className="relative h-[300px] w-[240px] border border-frame bg-[#050819]">
          {img ? (
            <canvas ref={view} tabIndex={0} role="img" aria-label="The card's crop. Drag it or use the arrow keys to move, plus and minus to zoom."
              onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY }; }} onPointerMove={onMove}
              onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onKeyDown={onKey}
              style={{ width: FW, height: FH }} className="block cursor-grab touch-none active:cursor-grabbing" />
          ) : <p className="flex h-full items-center p-5 text-center text-sm text-fg-2">Frame his head and shoulders here. Only he should be in it.</p>}
        </div>
        {img && (
          <label className="mt-2 flex h-11 items-center gap-3 text-sm font-semibold">Zoom
            <input type="range" min={0} max={100} value={most > 1 ? (Math.log(crop.zoom) / Math.log(most)) * 100 : 0} disabled={most <= 1} onChange={e => { const zoom = most ** (Number(e.target.value) / 100); setCrop(c => fit({ ...c, zoom })); }} className="h-11 min-w-0 flex-1" />
          </label>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-3 text-sm font-semibold">
        {who ? (
          <div className="flex min-h-11 items-center justify-between gap-3"><span className="text-xl font-bold">{who.name} <span className="text-sm font-semibold text-fg-2">{who.country}, {who.from === who.to ? who.to : `${who.from} to ${who.to}`}{years.length ? ` · has ${years.join(', ')}` : ' · no photo yet'}</span></span>
            <button type="button" onClick={() => setWho(null)} className="h-11 border border-frame px-4 text-base">Change</button></div>
        ) : (
          <div>
            <label>Player<input value={q} onChange={e => setQ(e.target.value)} placeholder="Type his name" autoComplete="off" className={`${FIELD} mt-1`} /></label>
            {found.length > 0 && <ul className="mt-1 border border-frame">{found.map(p => (
              <li key={p.id}><button type="button" onClick={() => { setWho(p); setState({}); }} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 px-3 py-1 text-left hover:bg-white/10"><span className="text-base font-bold">{p.name}</span><span className="text-fg-2">{p.country}, {p.from === p.to ? p.to : `${p.from} to ${p.to}`}{p.years.length ? ` · has ${p.years.length}` : ' · no photo yet'}</span></button></li>
            ))}</ul>}
            {plain(q).length > 1 && !found.length && <p className="mt-1 text-fg-2">Nobody by that name in any season.</p>}
          </div>
        )}
        <label>Photo<input type="file" accept="image/*" onChange={e => void choose(e.target.files?.[0])} className="mt-1 block w-full text-base file:mr-3 file:h-11 file:border file:border-frame file:bg-[#0a1238] file:px-4 file:text-fg" /></label>
        <label>When it was taken<input value={date} onChange={e => setDate(e.target.value)} placeholder="2018, 2018-04 or 2018-04-07" autoComplete="off" className={`${FIELD} mt-1`} /></label>
        {taken && <label className="flex min-h-11 items-center gap-3 text-amber"><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} className="size-5 flex-none" />Replace the {date.slice(0, 4)} photo he has now</label>}
        <fieldset className="flex flex-wrap gap-x-6"><legend className="sr-only">Who took it</legend>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="whose" checked={!mine} onChange={() => setMine(false)} className="size-5" />Someone gave me permission</label>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="whose" checked={mine} onChange={() => setMine(true)} className="size-5" />I took it myself</label>
        </fieldset>
        <label>{mine ? 'Your name, for the credits page' : 'Photographer, for the credits page'}<input name="artist" maxLength={160} className={`${FIELD} mt-1`} /></label>
        {!mine && <label>How they gave permission<input name="how" maxLength={400} placeholder="Email, 3 December 2026" className={`${FIELD} mt-1`} /><span className="mt-1 block font-normal text-fg-2">Kept with the project on GitHub, where anyone can read it. Leave out phone numbers and email addresses.</span></label>}
        <label>Link to the photo (optional)<input name="source" type="url" maxLength={500} placeholder="https://" className={`${FIELD} mt-1`} /></label>
        <label className="flex min-h-11 items-center gap-3"><input name="nc" type="checkbox" className="size-5 flex-none" />Allowed only while Dugout makes no money</label>
        <label className="flex min-h-11 items-center gap-3"><input name="sure" type="checkbox" className="size-5 flex-none" />This is a real photo of him, not AI-made, and the person who owns it agreed to its use here</label>
        <button type="submit" disabled={state.busy} className="h-12 border border-cyan text-lg font-bold text-cyan disabled:opacity-50">{state.busy ? 'Saving…' : 'Add photo'}</button>
        {state.error && <p role="alert" className="font-bold text-amber">{state.error}</p>}
        {state.done && <p role="status" className="font-bold text-cyan">{state.done}</p>}
      </div>
    </form>
  );
}
