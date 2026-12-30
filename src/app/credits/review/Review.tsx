'use client';
// The photo review grid. Reject adds the photo's file to data/photos/rejected.json; Undo takes it out again.

import { useMemo, useState } from 'react';
import type { PhotoCredit } from '../../../lib/photoCredits';
import { AddPhoto, type Pick } from './AddPhoto';

type Row = { id: string; name: string; photos: PhotoCredit[] };
const WHY: Record<string, string> = { category: 'In his Commons category', item: 'Linked to him on Wikidata', name: 'Named in the title or description', hand: 'Checked by hand', own: 'Added here' };

export function Review({ players, everyone, secret, rejected: before }: { players: Row[]; everyone: Pick[]; secret: string | null; rejected: string[] }) {
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<'all' | 'name' | 'guess' | 'nc' | 'own'>('all');
  const [adding, setAdding] = useState(false);
  const [out, setOut] = useState<Record<string, 'saving' | 'rejected'>>(() => Object.fromEntries(before.map(f => [f, 'rejected' as const])));
  const [error, setError] = useState('');
  const cards = useMemo(() => players
    .filter(p => p.name.toLowerCase().includes(q.trim().toLowerCase()))
    .flatMap(p => p.photos.map(x => ({ ...x, id: p.id, name: p.name })))
    .filter(x => only === 'all' || (only === 'name' || only === 'own' ? x.by === only : x[only])), [players, q, only]);

  async function set(file: string, reject: boolean) {
    const was = out[file];
    setError('');
    setOut(o => ({ ...o, [file]: 'saving' }));
    const back = (s?: 'saving' | 'rejected') => setOut(o => { const n = { ...o }; if (s) n[file] = s; else delete n[file]; return n; });
    try {
      const r = await fetch('/credits/review/reject', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file, reject, key: secret }) });
      if (!r.ok) throw new Error((await r.json().catch(() => null) as { error?: string } | null)?.error ?? `the server said ${r.status}`);
      back(reject ? 'rejected' : undefined);
    } catch (e) {
      back(was);
      setError(`Not saved: ${(e as Error).message}`);
    }
  }
  const rejected = players.flatMap(p => p.photos).filter(p => out[p.file] === 'rejected').length;

  return (
    <main className="mx-auto max-w-[1440px] px-4 pb-10">
      <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-b border-frame bg-[#050819] px-4 py-3">
        <h1 className="text-2xl font-bold">Review photos</h1>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a player" aria-label="Find a player" className="h-11 min-w-0 flex-1 border border-frame bg-[#0a1238] px-3 text-base sm:max-w-64" />
        <select value={only} onChange={e => setOnly(e.target.value as typeof only)} aria-label="Show" className="h-11 border border-frame bg-[#0a1238] px-2 text-base">
          <option value="all">All photos</option>
          <option value="name">Matched by name only</option>
          <option value="guess">Date is a guess</option>
          <option value="nc">Non-commercial</option>
          <option value="own">Added here</option>
        </select>
        <button type="button" aria-expanded={adding} onClick={() => setAdding(a => !a)} className="h-11 border border-cyan px-4 text-base font-bold text-cyan">{adding ? 'Close form' : 'Add a photo'}</button>
        <p className="text-sm font-semibold text-fg-2" role="status">{cards.length} photos{rejected ? ` · ${rejected} rejected: run npm run data:photos -- --prune, then commit` : ''}</p>
        {error && <p role="alert" className="w-full text-sm font-bold text-amber">{error}</p>}
      </div>
      {adding && <div className="mt-4 max-w-4xl"><AddPhoto players={everyone} secret={secret} /></div>}
      <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
        {cards.map(c => {
          const state = out[c.file];
          return (
            <li key={`${c.id}/${c.year}`} className="flex flex-col border border-frame bg-[#0a1238]" style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 340px' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/players/${c.id}/${c.year}.webp`} alt={`${c.name}, ${c.year}`} width={300} height={375} loading="lazy" decoding="async" className={`aspect-[4/5] w-full object-cover ${state ? 'opacity-25' : ''}`} />
              <div className="flex flex-1 flex-col gap-1 p-2 text-[13px] leading-tight">
                <div className="text-base font-bold leading-tight">{c.name}</div>
                <div className="font-semibold text-cyan">{c.guess ? `Uploaded ${c.date.slice(0, 7)} (guess)` : c.date}</div>
                {c.source ? <a href={c.source} target="_blank" rel="noreferrer" className="line-clamp-2 text-fg-2 underline underline-offset-2 [overflow-wrap:anywhere]">{c.by === 'own' ? `By ${c.artist}` : c.file.replace(/^File:/, '')}</a> : <div className="line-clamp-2 text-fg-2">By {c.artist}</div>}
                <div className="text-muted">{WHY[c.by] ?? c.by} · {c.license}</div>
                <button type="button" disabled={state === 'saving'} onClick={() => set(c.file, state !== 'rejected')}
                  className={`mt-auto min-h-11 border text-base font-bold ${state === 'rejected' ? 'border-frame text-fg-2' : 'border-[#ff6b6b] text-[#ff8f8f]'}`}>
                  {state === 'saving' ? 'Saving…' : state === 'rejected' ? 'Undo' : 'Reject'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
