// Runs the season simulator off the main thread and streams results as it goes.

import { getSeasonModel, loadSeason } from '../data/load';
import type { SimInput } from './model';
import { SeasonSim } from './season';

export interface SimRequest { id: number; input: SimInput; seed: string; runs: number; chunk: number }
export interface SimProgress { id: number; done: number; total: number; summary: ReturnType<SeasonSim['summary']> }

const ctx = self as unknown as { onmessage: ((e: MessageEvent<SimRequest>) => void) | null; postMessage: (m: SimProgress) => void };
let current = 0;

ctx.onmessage = async e => {
  const { id, input, seed, runs, chunk } = e.data;
  current = id;
  await loadSeason(input.season); // the worker has its own copy of the data, fetched once
  if (current !== id) return;
  const sim = new SeasonSim(input, getSeasonModel(input.season), seed);
  const step = () => {
    if (current !== id) return; // superseded by a newer request
    sim.run(Math.min(chunk, runs - sim.done));
    ctx.postMessage({ id, done: sim.done, total: runs, summary: sim.summary() });
    if (sim.done < runs) setTimeout(step, 0);
  };
  step();
};
