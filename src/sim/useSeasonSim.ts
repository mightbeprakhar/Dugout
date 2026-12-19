'use client';
// Runs the season simulator in a Web Worker and returns live results. Falls back to running in
// small chunks on the main thread if workers aren't available.

import { useEffect, useState } from 'react';
import { getSeasonModel } from '../data/load';
import type { SimInput } from './model';
import { SeasonSim, type SeasonSummary } from './season';

export interface SimState { summary: SeasonSummary | null; done: number; total: number }

let nextId = 1;

export function useSeasonSim(input: SimInput | null, seed: string, runs = 1000): SimState {
  const [state, setState] = useState<SimState>({ summary: null, done: 0, total: runs });

  useEffect(() => {
    if (!input) return;
    setState({ summary: null, done: 0, total: runs });
    const id = nextId++;
    const chunk = 40;
    let worker: Worker | null = null;
    let cancelled = false;
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<{ id: number; done: number; total: number; summary: SeasonSummary }>) => {
        if (e.data.id === id) setState({ summary: e.data.summary, done: e.data.done, total: e.data.total });
      };
      worker.postMessage({ id, input, seed, runs, chunk });
    } catch {
      worker = null;
      const sim = new SeasonSim(input, getSeasonModel(input.season), seed);
      const step = () => {
        if (cancelled) return;
        sim.run(Math.min(10, runs - sim.done));
        setState({ summary: sim.summary(), done: sim.done, total: runs });
        if (sim.done < runs) setTimeout(step, 16);
      };
      step();
    }
    return () => { cancelled = true; worker?.terminate(); };
    // input is keyed by seed: the same seed always means the same squads
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, runs]);

  return state;
}
