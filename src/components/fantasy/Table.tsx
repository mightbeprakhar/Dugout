'use client';
// A leaderboard: the top hundred, and this player's own place if he is further down.

import { useCallback, useEffect, useState } from 'react';
import { failed } from '../../client/fantasyApi';
import { useFantasy } from '../../client/useFantasy';
import type { PublicTable } from '../../fantasy/game';
import { BRow, BTable, cx } from '../ui';
import { Note, pts } from './bits';

export type Row = PublicTable['rows'][number];

/** `fresh` changes when the scores do; the table is read again at most every five minutes, or when asked. */
export function useTable(t: string | null, fresh: string | number = ''): { table: PublicTable | null; error: string; reload: () => void } {
  const { read } = useFantasy(), [table, setTable] = useState<PublicTable | null>(null), [error, setError] = useState(''), [last, setLast] = useState(0);
  const reload = useCallback(() => {
    if (!t) return;
    void read<PublicTable | null>(`k=table&t=${encodeURIComponent(t)}`).then(r => { setLast(Date.now()); if (r && failed(r)) setError(r.error); else { setError(''); setTable(r); } });
  }, [read, t]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    if (!last) return;
    // everyone hears of new scores at the same moment: spread the reads out
    const id = setTimeout(() => { if (document.visibilityState === 'visible') reload(); }, Math.max(0, last + 300_000 - Date.now()) + Math.random() * 15_000);
    return () => clearTimeout(id);
  }, [fresh]); // eslint-disable-line react-hooks/exhaustive-deps
  return { table, error, reload };
}

export function TableView({ table, mine, onOpen, empty, label, points = 'Points' }: { table: PublicTable | null; mine?: { rank: number; p: number } | null; onOpen?: (r: Row) => void; empty: string; label: string; points?: string }) {
  const { me } = useFantasy();
  if (!table) return <Note>Loading the table…</Note>;
  if (!table.rows.length) return <Note>{empty}</Note>;
  const inTop = table.rows.some(r => r.u === me?.id);
  const cells = (rank: number, name: string, p: number, isMe: boolean) => <><span className="tabular text-lg font-bold">{rank}</span><span className={cx('truncate text-[17px] font-semibold', isMe && 'text-amber')}>{name}{isMe && ' (you)'}</span><span className="tabular text-right text-xl font-bold">{pts(p)}</span></>;
  return (
    <BTable cols="3rem minmax(0,1fr) 5.5rem" head={['#', 'Player', points]} label={label}>
      {table.rows.map(r => <BRow key={r.u} className="min-h-11" mine={r.u === me?.id ? '#e8b53a' : null} onClick={onOpen && (() => onOpen(r))} label={onOpen && `${r.name}, ${pts(r.p)} points: see the team`}>{cells(r.rank, r.name, r.p, r.u === me?.id)}</BRow>)}
      {!inTop && mine && me && <BRow className="min-h-11 border-t-2 border-amber" mine="#e8b53a">{cells(mine.rank, me.name, mine.p, true)}</BRow>}
      {table.n > table.rows.length && <BRow className="min-h-10 !grid-cols-1"><span className="text-sm font-semibold text-muted">Top {table.rows.length} of {table.n.toLocaleString('en-IN')}</span></BRow>}
    </BTable>
  );
}
