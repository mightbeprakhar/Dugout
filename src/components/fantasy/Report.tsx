'use client';
// Tell the admin about a display name.

import { useEffect, useState } from 'react';
import { failed } from '../../client/fantasyApi';
import { useFantasy } from '../../client/useFantasy';
import { WHY, type Why } from '../../fantasy/reports';
import { Note, Sheet, pts } from './bits';

export function ReportName({ u, name }: { u: string; name: string }) {
  const { me, api } = useFantasy(), [open, setOpen] = useState(false), [note, setNote] = useState<{ bad?: true; text: string } | null>(null);
  useEffect(() => { setOpen(false); setNote(null); }, [u]);
  if (!me || me.id === u || u.startsWith('bot')) return null;
  const send = async (why: Why) => {
    const r = await api<{ ok: true }>({ op: 'report', u, why });
    setOpen(false);
    setNote(failed(r) ? { bad: true, text: r.error } : { text: 'Thanks. We’ll look at it' });
  };
  if (note) return <Note tone={note.bad ? 'bad' : 'good'} className="mt-4">{note.text}</Note>;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="mt-4 min-h-11 text-[15px] font-semibold text-muted hover:text-white">Report this name</button>;
  return (
    <fieldset className="mt-4 grid gap-2">
      <legend className="mb-2 text-[15px] font-semibold">What’s wrong with “{name}”?</legend>
      {(Object.keys(WHY) as Why[]).map(w => <button key={w} type="button" onClick={() => void send(w)} className="min-h-11 border-[1.5px] border-frame bg-slot px-4 text-left font-semibold hover:bg-row">{WHY[w]}</button>)}
    </fieldset>
  );
}

/** For tables with nothing more to show about someone. */
export function PersonSheet({ who, onClose }: { who: { u: string; name: string; rank: number; p: number } | null; onClose: () => void }) {
  return <Sheet open={!!who} onClose={onClose} title={who?.name ?? ''} sub={who && `Rank ${who.rank} · ${pts(who.p)} points`}>{who && <ReportName u={who.u} name={who.name} />}</Sheet>;
}
