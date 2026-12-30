'use client';
// The career front page: three save slots, and careers in and out as files.

import { useEffect, useRef, useState } from 'react';
import { SLOTS, clearSlot, exportName, exportSave, importSave, readSlot, writeSlot, type Save, type Slot } from '../../career/save';
import { teamOf } from '../../career/rules';
import type { Career } from '../../career/types';
import { teamFill } from '../../lib/teamInk';
import { Backdrop } from '../Backdrop';
import { Button, Footer, FramePanel, HeaderBar, Wordmark } from '../ui';

const STAGE: Record<Career['stage'], string> = {
  retention: 'Retentions to make', reveal: 'Retentions are in', auction: 'At the auction', done: 'Squad ready for the season', season: 'Season played', review: 'Season reviewed',
};

export function download(s: Save): void {
  const url = URL.createObjectURL(new Blob([exportSave(s)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = exportName(s.career);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function Slots({ onOpen, onNew, onHistory }: { onOpen: (n: Slot) => void; onNew: (n: Slot) => void; onHistory: (n: Slot) => void }) {
  const [saves, setSaves] = useState<(Save | null)[] | null>(null);
  const [ask, setAsk] = useState<Slot | null>(null);
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const into = useRef<Slot>(1);
  const read = () => setSaves(SLOTS.map(n => readSlot(localStorage, n)));
  useEffect(read, []);

  const take = async (f: File | undefined) => {
    if (!f) return;
    const s = f.size > 10_000_000 ? 'That file is too big to be a career save' : importSave(await f.text());
    if (typeof s === 'string') { setMsg(s); return; }
    setMsg(writeSlot(localStorage, into.current, s) ? `Imported into slot ${into.current}` : 'This browser won’t store saves, so the career can’t be imported here');
    read();
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <Backdrop />
      <HeaderBar home={<Wordmark href="/" label="Dugout home" />} sub={['Indian Premier League', 'Franchise career']} />
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-6 lg:px-8 lg:pt-10">
        <h1 className="text-[40px] font-bold leading-[0.95] lg:text-[58px]">Franchise career</h1>
        <p className="copy mt-3 max-w-[64ch] text-base text-fg-2 lg:text-lg">
          Take over a franchise in any season since 2008 and run it year after year: retentions, the auction, the season, and then the next one. After your first auction the timeline is yours.
        </p>
        <input ref={file} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={e => { void take(e.target.files?.[0]); e.target.value = ''; }} />
        <p role="status" className="mt-3 min-h-6 text-base font-bold text-amber">{msg}</p>
        <div className="mt-2 grid gap-4 lg:grid-cols-3">
          {SLOTS.map((n, i) => {
            const s = saves?.[i], c = s?.career;
            if (!saves) return <div key={n} className="frame h-[220px] animate-pulse" />;
            if (!s || !c) return (
              <FramePanel key={n} className="grid content-between gap-4 p-5">
                <div>
                  <h2 className="text-[26px] font-bold leading-none">Slot {n}</h2>
                  <p className="copy mt-2 text-[15px] text-fg-2">Empty. Start a career here, or bring one back from a file.</p>
                </div>
                <div className="grid gap-2">
                  <Button variant="primary" className="min-h-14 text-xl" onClick={() => onNew(n)}>New career</Button>
                  <Button onClick={() => { into.current = n; file.current?.click(); }}>Import a .json file</Button>
                </div>
              </FramePanel>
            );
            const t = teamOf(c), f = teamFill(t.colors), titles = c.history.filter(h => h.finish === 'Champions').length;
            return (
              <FramePanel key={n} className="grid content-between gap-4 p-5">
                <div className="flex gap-4">
                  <span className="grid size-16 flex-none place-items-center text-xl font-bold" style={{ background: f.bg, color: f.fg }}>{t.id}</span>
                  <div className="min-w-0">
                    <h2 className="text-[22px] font-bold leading-tight">{t.name}</h2>
                    <p className="mt-1 text-[15px] font-semibold text-cyan">{c.year} · {STAGE[c.stage]}</p>
                    <p className="text-sm font-semibold text-fg-2">Since {c.start} · {c.history.length} season{c.history.length === 1 ? '' : 's'} played · {titles} title{titles === 1 ? '' : 's'}</p>
                    <p className="text-sm font-semibold text-muted">{c.form === 'real' ? 'Real form' : 'Own timeline'} · {c.cycle === 'real' ? 'real auction cycle' : `every year ${c.cycle}`}</p>
                  </div>
                </div>
                {ask === n ? (
                  <div className="grid gap-2" role="alertdialog" aria-label={`Delete the career in slot ${n}?`}>
                    <p className="text-base font-bold text-amber">Delete this career? It can’t be brought back without an exported file.</p>
                    <div className="grid grid-cols-2 gap-2">
                      <Button autoFocus onClick={() => setAsk(null)}>Keep it</Button>
                      <Button className="!border-amber text-amber" onClick={() => { clearSlot(localStorage, n); setAsk(null); setMsg(`Slot ${n} is empty`); read(); }}>Delete</Button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="primary" className="col-span-2 min-h-14 text-xl" onClick={() => onOpen(n)}>Continue</Button>
                    <Button className="col-span-2" onClick={() => onHistory(n)}>Career page</Button>
                    <Button onClick={() => download(s)}>Export</Button>
                    <Button onClick={() => setAsk(n)}>Delete</Button>
                  </div>
                )}
              </FramePanel>
            );
          })}
        </div>
        <p className="copy mt-5 max-w-[80ch] text-sm text-muted">
          Careers are saved in this browser after every step. Clearing its data deletes them, so export the ones you care about; an exported file can be imported into an empty slot on any device.
        </p>
      </main>
      <Footer />
    </div>
  );
}
