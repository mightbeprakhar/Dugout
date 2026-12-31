'use client';
// Public rooms you can join or watch right now.

import { useLiveRooms } from '../client/useLiveRooms';
import { seasonTitle } from '../data/draft';
import type { RoomListing } from '../room/protocol';
import { QuietLink } from './QuietLink';
import { SectionTitle, cx } from './ui';

const stageText = (r: RoomListing) => r.stage === 'lobby' ? 'In the lobby' : r.stage === 'retention' ? 'Choosing retentions' : `Auction · lot ${r.lot} of ${r.lots}`;

export function LiveRooms({ className }: { className?: string }) {
  const rooms = useLiveRooms();
  const list = Array.isArray(rooms) ? rooms : [];
  return (
    <section className={className} aria-label="Live rooms">
      <SectionTitle title="Live rooms" sub="Public rooms with a seat going. Join one or just watch" className="mb-3" />
      {!list.length ? (
        <p className="copy border-l-[3px] border-frame px-3 py-1.5 text-[15px] text-fg-2" aria-live="polite">
          {rooms === null ? 'Looking for rooms…' : rooms === 'down' ? 'The room server isn’t answering, so there’s no list right now.' : 'No public rooms at the moment. Create one and it shows up here for everyone.'}
        </p>
      ) : (
        <ul className="btable">
          {list.map(r => <Row key={r.code} r={r} />)}
        </ul>
      )}
    </section>
  );
}

function Row({ r }: { r: RoomListing }) {
  const link = 'grid min-h-11 flex-1 place-items-center px-5 font-bold sm:flex-none';
  return (
    <li className="brow !flex flex-wrap items-center gap-x-4 gap-y-2 !px-3 py-2.5 sm:!px-4">
      <span className="min-w-0 flex-1 basis-[220px]">
        <span className="block truncate text-[19px] font-bold leading-tight">{seasonTitle(r.season)}<span className="ml-2 text-sm font-semibold text-muted">{r.code}</span></span>
        <span className="block truncate text-sm font-semibold text-fg-2">{r.host || 'Someone'} is hosting{r.spectators > 0 && ` · ${r.spectators} watching`}</span>
      </span>
      <span className="flex-none text-sm font-semibold sm:w-[190px]">
        <span className={cx('block', r.stage === 'lobby' ? 'text-good' : 'text-amber')}>{stageText(r)}</span>
        <span className="block text-fg-2">{r.players} {r.players === 1 ? 'player' : 'players'} · {r.taken}/{r.teams} teams</span>
      </span>
      <span className="flex w-full gap-2 sm:w-auto">
        <QuietLink href={`/room/${r.code}`} aria-label={`Join ${r.host}’s room`} className={cx(link, 'chamfer bg-blue text-white hover:bg-[#2b82e8]')}>Join</QuietLink>
        <QuietLink href={`/room/${r.code}?watch=1`} aria-label={`Watch ${r.host}’s room`} className={cx(link, 'border-[1.5px] border-frame hover:bg-[rgb(41_182_255/0.12)]')}>Watch</QuietLink>
      </span>
    </li>
  );
}
