'use client';
// One career on screen: whatever this year's next step is, with the button that takes it.

import { useEffect, useMemo, useState } from 'react';
import { auctionRealism, auctionSeed, finishAuction, nextYear, playSeason, retain, review, suggestion } from '../../career/career';
import { auctionSeason, baseSeason, rosterSeason, type Real } from '../../career/season';
import { teamOf } from '../../career/rules';
import { readRoom, type Slot } from '../../career/save';
import type { Career, CareerStage } from '../../career/types';
import { loadBorn, loadReal, useCareer, useCareerSeason, type CareerState } from '../../client/useCareer';
import { useCareerRoom } from '../../client/useCareerRoom';
import type { RoomClient } from '../../client/types';
import { careerId } from '../../data/draft';
import type { AuctionState, PlayerId, SeasonData } from '../../engine/types';
import type { ClientMsg, RoomView, Speed } from '../../room/protocol';
import { savedCantBid } from '../../lib/identity';
import { Game } from '../Game';
import { Loading } from '../Loading';
import { PlayerSheetProvider } from '../PlayerSheet';
import { RetentionScreen, RevealScreen } from '../Retention';
import { Backdrop } from '../Backdrop';
import { Button } from '../ui';
import { History } from './History';
import { CareerPage, type Step } from './parts';
import { download } from './Slots';
import { ReviewStage, SeasonStage, SquadStage } from './Stages';

interface Props { slot: Slot; history: boolean; onExit: () => void; onHistory: (on: boolean) => void }

const NEXT: Record<CareerStage, (c: Career) => string> = {
  retention: c => `Next: ${c.year} retention`,
  reveal: c => `Next: ${c.year} auction`,
  auction: c => `Next: ${c.year} auction`,
  done: c => `Next: ${c.year} season`,
  season: () => 'Next: season review',
  review: c => `Next: ${c.year + 1} retention`,
};
const STEP: Record<CareerStage, Step> = { retention: 'retention', reveal: 'retention', auction: 'auction', done: 'auction', season: 'season', review: 'review' };

export function CareerHub({ slot, history, onExit, onHistory }: Props) {
  const s = useCareer(slot);
  if (s.save === null) return (
    <div className="grid min-h-dvh place-items-center p-6 text-center">
      <Backdrop />
      <div><p className="text-xl font-bold">There’s no career in slot {slot} on this device.</p><Button variant="primary" className="mt-4 min-h-14 px-8 text-xl" onClick={onExit}>Your careers</Button></div>
    </div>
  );
  if (!s.save || !s.real) return <Loading text="Opening your career…" />;
  const c = s.save.career;
  if (history || (c.stage !== 'auction' && c.stage !== 'retention' && c.stage !== 'reveal')) return <After {...{ slot, history, onExit, onHistory }} s={s} c={c} real={s.real} />;
  if (c.stage === 'auction') return <Auction key={`${c.id}:${c.year}`} slot={slot} s={s} c={c} real={s.real} onExit={onExit} />;
  return <Retention key={`${c.id}:${c.year}`} s={s} c={c} real={s.real} onExit={onExit} />;
}

function Warn({ s }: { s: CareerState }) {
  if (!s.unsaved || !s.save) return null;
  return (
    <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 border-l-[3px] border-amber bg-[rgb(232_181_58/0.12)] px-3 py-2 text-base font-bold text-amber">
      This browser isn’t saving your career. Export it so you don’t lose it.
      <Button onClick={() => download(s.save!)}>Export</Button>
    </div>
  );
}

// ---------- retention ----------

/** The retention screens speak to a room; here the room is just this career. */
function Retention({ s, c, real, onExit }: { s: CareerState; c: Career; real: Real; onExit: () => void }) {
  const base = useCareerSeason(c, real, useMemo(() => baseSeason(c, real), [c, real]));
  const me = teamOf(c).id;
  const suggested = useMemo(() => suggestion(c, real, base), [c, real, base]);
  const [draft, setDraft] = useState<PlayerId[]>(suggested);
  const [error, setError] = useState<RoomClient['error']>(null);
  const controls = useMemo(() => [{ team: me, memberId: 'p1' }], [me]);
  const reveal = c.stage === 'reveal' && !!c.keep;
  const client = useMemo<RoomClient>(() => {
    const view: RoomView = {
      id: 'career', hostId: 'p1', settings: { season: base.season, realism: c.realism, speed: 'normal', retentions: 'pick' },
      members: [{ id: 'p1', name: c.owner, team: me, online: true }], stage: reveal ? 'reveal' : 'retention', auctionRev: 0, lot: null,
      retention: { teams: [me], locked: s.busy ? [me] : [], drafts: { [me]: draft }, ...(reveal ? { final: c.keep! } : {}) },
      clock: null, passed: [], event: null, votes: {}, seq: 0,
    };
    const send = (m: ClientMsg) => {
      if (m.t === 'retain') setDraft(m.keep);
      else if (m.t === 'lock' && m.on) s.act((x, r) => { const e = retain(x, r, draft); if (e) { setError({ message: e, at: performance.now() }); throw new Error(e); } });
      else if (m.t === 'begin') s.act(x => { x.stage = 'auction'; });
    };
    return { view, auction: null, receivedAt: 0, send, error, status: 'open', me: 'p1', local: true };
  }, [base, c, me, reveal, draft, s, error]);
  return (
    <PlayerSheetProvider data={base}>
      {reveal ? <RevealScreen client={client} controls={controls} base={base} isHost onExit={onExit} next={NEXT.reveal(c)} />
        : <RetentionScreen client={client} controls={controls} base={base} isHost onExit={onExit} suggested={suggested} />}
    </PlayerSheetProvider>
  );
}

// ---------- auction ----------

const SPEED_KEY = 'dugout:career:speed';
const savedSpeed = (): Speed => { try { const x = localStorage.getItem(SPEED_KEY); return x === 'fast' || x === 'turbo' ? x : 'normal'; } catch { return 'normal'; } };

function Auction({ slot, s, c, real, onExit }: { slot: Slot; s: CareerState; c: Career; real: Real; onExit: () => void }) {
  const data = useCareerSeason(c, real, useMemo(() => auctionSeason(c, real), [c, real]));
  // the room starts from what was there when this screen opened
  const [start] = useState(() => ({ saved: readRoom(localStorage, slot) ?? s.save?.room ?? null, speed: savedSpeed(), cantBid: (() => { try { return savedCantBid(); } catch { return 'speed' as const; } })() }));
  const [speed, setSpeed] = useState(start.speed);
  const client = useCareerRoom({
    season: careerId(c.year), team: teamOf(c).id, name: c.owner, seed: auctionSeed(c), realism: auctionRealism(c, real), speed, cantBid: start.cantBid, saved: start.saved,
    onSave: s.saveRoom, onSpeed: x => { setSpeed(x); try { localStorage.setItem(SPEED_KEY, x); } catch { /* storage blocked */ } },
  });
  const controls = useMemo(() => [{ team: teamOf(c).id, memberId: 'p1' }], [c]);
  const { finished } = client, { act } = s;
  useEffect(() => { if (finished) act((x, r) => finishAuction(x, r, finished as AuctionState)); }, [finished, act]);
  if (finished) return <Loading text="Hammer’s down…" />;
  void data;
  return <Game client={client} controls={controls} onExit={onExit} />;
}

// ---------- after the auction, and the Career page ----------

function After({ s, c, real, slot, history, onExit, onHistory }: Omit<Props, 'slot'> & { slot: Slot; s: CareerState; c: Career; real: Real }) {
  const data = useCareerSeason(c, real, useMemo<SeasonData>(() => rosterSeason(c, real), [c, real]));
  void slot;
  const step = () => s.act(async (x, r) => {
    if (x.stage === 'done') playSeason(x, r);
    else if (x.stage === 'season') review(x, r);
    else if (x.stage === 'review') { const [next, born] = await Promise.all([loadReal(x.year + 1), loadBorn()]); nextYear(x, r, next, born); }
  });
  const hint: Record<CareerStage, string> = {
    retention: 'Pick who stays', reveal: 'Everyone has chosen', auction: 'Lots are waiting', done: `${c.teams.length} franchises are ready`,
    season: 'What did the board make of it?', review: 'A year older, and on to the next one',
  };
  return (
    <PlayerSheetProvider data={data}>
      <CareerPage c={c} step={history ? undefined : STEP[c.stage]} onExit={onExit} onCareer={history ? undefined : () => onHistory(true)} busy={s.busy}
        next={NEXT[c.stage](c)} onNext={history ? () => onHistory(false) : step} hint={hint[c.stage]} warn={<Warn s={s} />}>
        {history ? <History c={c} actions={<><Button onClick={() => download(s.save!)}>Export this career</Button><Button onClick={onExit}>All careers</Button></>} />
          : c.stage === 'done' ? <SquadStage c={c} data={data} /> : c.stage === 'season' ? <SeasonStage key={c.year} c={c} data={data} /> : <ReviewStage c={c} />}
      </CareerPage>
    </PlayerSheetProvider>
  );
}
