'use client';
// Starting a career: the season, the franchise, and the settings it keeps to the end.

import { useEffect, useState } from 'react';
import { createCareer } from '../../client/useCareer';
import { useSeason } from '../../client/useSeason';
import { auctionType } from '../../career/rules';
import type { Career, Cycle, FormMode } from '../../career/types';
import { getSeasonMeta, latestSeason } from '../../data/load';
import type { TeamId } from '../../engine/types';
import { saveName, savedName } from '../../lib/identity';
import { Backdrop } from '../Backdrop';
import { SeasonPicker } from '../SeasonPicker';
import { RealismSlider } from '../SettingsFields';
import { TwoChoice } from '../TwoChoice';
import { TeamTile } from '../TeamTile';
import { BottomBar, Button, FramePanel, HeaderBar, SectionTitle, Wordmark } from '../ui';

export function NewCareer({ onCreate, onExit }: { onCreate: (c: Career) => void; onExit: () => void }) {
  const [season, setSeason] = useState(2008);
  const data = useSeason(season), meta = getSeasonMeta(season);
  const [team, setTeam] = useState<TeamId | null>(null);
  const [form, setForm] = useState<FormMode>('real');
  const [cycle, setCycle] = useState<Cycle>('real');
  const [realism, setRealism] = useState(0.7);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { try { setName(savedName()); } catch { /* storage blocked */ } }, []);
  const type = auctionType(cycle, season, meta.type), history = type === meta.type;

  const start = async () => {
    if (!team || busy) return;
    setBusy(true);
    try {
      if (name.trim()) try { saveName(name); } catch { /* storage blocked */ }
      const seed = crypto.getRandomValues(new Uint32Array(2)).join('-');
      onCreate(await createCareer({ start: season, team, form, cycle, realism, owner: name, seed, id: seed }));
    } catch { setError('Couldn’t load that season. Check your connection and try again.'); setBusy(false); }
  };

  return (
    <div className="min-h-dvh pb-36">
      <Backdrop />
      <HeaderBar home={<Wordmark onClick={onExit} label="Back to your careers" />} sub={['Franchise career', 'New career']} />
      <main className="mx-auto max-w-[1440px] px-4 pt-6 lg:px-8 lg:pt-8">
        <SectionTitle title="Where does it start?" sub="Any season since 2008. From there the timeline is yours" className="mb-3" />
        <SeasonPicker real value={season} onChange={y => { setSeason(y); if (!getSeasonMeta(y).teams.some(t => t.id === team)) setTeam(null); }} />

        <h1 className="mt-8 text-[40px] font-bold leading-[0.95] lg:text-[58px]">Pick your franchise</h1>
        <p className="copy mt-3 max-w-[64ch] text-base text-fg-2 lg:text-lg">You run it for as long as you like: a franchise of yours never folds, whatever really happened to it.</p>
        <div className="mt-6 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {!data && meta.teams.map(t => <div key={t.id} className="frame h-[92px] animate-pulse" />)}
          {data?.teams.map(t => <TeamTile key={t.id} data={data} team={t} selected={team === t.id} onClick={() => setTeam(t.id)} />)}
        </div>

        <SectionTitle title="Settings" sub="Fixed for the whole career" className="mb-3 mt-8" />
        <FramePanel className="grid gap-6 p-5 lg:grid-cols-2">
          <TwoChoice title="Player form" value={form} onChange={setForm} opts={[
            ['real', 'Follow real form', 'Ratings from the real record up to each auction; your own seasons take over after 2027'],
            ['own', 'My own timeline', 'After year one, ratings move only with age and your seasons'],
          ]} />
          <TwoChoice title="Auction cycle" value={cycle} onChange={setCycle} opts={[
            ['real', 'Real cycle', 'Mega and mini years as they were, then a mega every three years'],
            ['mini', 'Every year mini', 'Keep contracts, small auctions'],
            ['mega', 'Every year mega', 'A few retentions, then everyone is up'],
          ]} />
          <div className="grid gap-2">
            <RealismSlider value={realism} onChange={setRealism} disabled={!history} />
            <p className="text-[13px] font-semibold text-muted">{history ? 'First season only: after it the AI bids on ratings, needs and personality.' : `The real ${season} auction was a ${meta.type} one, so this is a free market from the start.`}</p>
          </div>
          <label className="grid content-start gap-2">
            <span className="text-base font-bold">Your name</span>
            <input value={name} onChange={e => setName(e.target.value)} maxLength={20} placeholder="You" autoComplete="off" className="min-h-12 border-[1.5px] border-frame bg-slot px-3 text-base font-semibold" />
          </label>
        </FramePanel>
      </main>
      <BottomBar>
        <span className="mr-auto min-w-0 truncate text-sm font-semibold text-fg-2" role="status">{error || (team ? `${team} · from ${season}` : 'No franchise picked yet')}</span>
        <Button variant="primary" data-testid="career-next" className="min-h-14 flex-none !px-6 text-xl lg:!px-10 lg:text-2xl" disabled={!team || !data || busy} onClick={() => void start()}>{busy ? 'Setting up…' : 'Start the career'}</Button>
      </BottomBar>
    </div>
  );
}
