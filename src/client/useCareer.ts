'use client';
// One career slot in this browser: loads it and the real seasons it needs, saves after every step.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Born } from '../career/career';
import { newCareer, type NewCareer } from '../career/career';
import { realYear } from '../career/rules';
import { careerMeta, careerModel, type Real } from '../career/season';
import { readSlot, writeRoom, writeSlot, type Save, type Slot } from '../career/save';
import type { Career } from '../career/types';
import { getSeason, getSeasonMeta, getSeasonModel, loadSeason, registerCareerSeason } from '../data/load';
import type { SeasonData } from '../engine/types';
import type { Snapshot } from '../room/core';

/** The real season behind a career year (2027's from then on). */
export async function loadReal(year: number): Promise<Real> {
  const y = realYear(year);
  await loadSeason(y);
  return { data: getSeason(y), model: getSeasonModel(y), meta: getSeasonMeta(y) };
}

let born: Promise<Born> | null = null;
export const loadBorn = (): Promise<Born> => (born ??= import('../../data/players/born.json').then(m => (m.default as unknown as { players: Born }).players));

export async function createCareer(o: NewCareer): Promise<Career> {
  const [real, before, dates] = await Promise.all([loadReal(o.start), o.start > 2008 ? loadReal(o.start - 1) : null, loadBorn()]);
  return newCareer(o, real, before, dates);
}

export interface CareerState {
  /** undefined while loading, null when the slot is empty. */
  save: Save | null | undefined;
  real: Real | null;
  /** The browser refused the last save. */
  unsaved: boolean;
  busy: boolean;
  /** Take a step: `fn` works on a copy, which then replaces the career and is saved. */
  act: (fn: (c: Career, real: Real) => void | Promise<void>) => void;
  saveRoom: (s: Snapshot) => void;
}

export function useCareer(slot: Slot): CareerState {
  const [save, setSave] = useState<Save | null | undefined>(undefined);
  const [real, setReal] = useState<Real | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const now = useRef<{ save: Save | null | undefined; real: Real | null; busy: boolean }>({ save, real, busy: false });
  now.current.save = save;
  now.current.real = real;

  useEffect(() => { setSave(readSlot(localStorage, slot)); }, [slot]);
  const year = save?.career.year;
  useEffect(() => {
    if (year === undefined) return;
    let live = true;
    loadReal(year).then(r => { if (live) setReal(r); }, () => { if (live) setReal(null); });
    return () => { live = false; };
  }, [year]);

  const act = useCallback<CareerState['act']>(fn => {
    const { save: s, real: r } = now.current;
    if (!s || !r || now.current.busy) return;
    now.current.busy = true;
    setBusy(true);
    const c = structuredClone(s.career);
    Promise.resolve().then(() => fn(c, r)).then(async () => {
      const next = await loadReal(c.year);
      setUnsaved(!writeSlot(localStorage, slot, { career: c }));
      setReal(next);
      setSave({ career: c });
      window.scrollTo(0, 0);
    }).catch(e => { console.error(e); }).finally(() => { now.current.busy = false; setBusy(false); });
  }, [slot]);

  const saveRoom = useCallback((s: Snapshot) => { if (!writeRoom(localStorage, slot, s)) setUnsaved(true); }, [slot]);
  // the year's real season is only right once it has caught up with the career
  const ready = real && year !== undefined && real.data.season === realYear(year) ? real : null;
  return { save, real: ready, unsaved, busy, act, saveRoom };
}

/** Puts a career season where the auction screen, cards and simulator look for one, and hands it back. */
export function useCareerSeason(c: Career, real: Real, data: SeasonData): SeasonData {
  return useMemo(() => {
    registerCareerSeason({ data, model: careerModel(c, real), meta: careerMeta(c, real, data) });
    return data;
  }, [c, real, data]);
}
