'use client';
// The Career page: every season so far, the trophy cabinet, the best XI and the biggest buys.

import type { ReactNode } from 'react';
import type { Career } from '../../career/types';
import { teamOf } from '../../career/rules';
import { bestXI } from '../../engine/grade';
import { battingOrder } from '../../lib/battingOrder';
import { money } from '../../lib/format';
import { BRow, BTable, SectionTitle, cx } from '../ui';
import { inkOf } from './parts';

export function History({ c, actions }: { c: Career; actions: ReactNode }) {
  const t = teamOf(c), titles = c.history.filter(h => h.finish === 'Champions'), finals = c.history.filter(h => h.finish === 'Runners-up').length;
  const caps = c.history.flatMap(h => h.trophies.slice(h.finish === 'Champions' ? 1 : 0).map(x => ({ year: h.year, name: x })));
  const xi = battingOrder(bestXI(Object.entries(c.heroes).map(([id, h]) => ({ playerId: id, name: h.name, role: h.role, overseas: h.overseas, rating: h.rating, priceLakh: null })), 4), {});
  const best = c.history.length ? Math.min(...c.history.map(h => h.pos)) : null;
  return (
    <>
      <h1 className="mt-6 text-[36px] font-bold leading-[0.95] lg:text-[54px]">{t.name}<span className="block text-[22px] text-cyan lg:text-[28px]">{c.owner === 'You' ? 'Your' : `${c.owner}’s`} career since {c.start}</span></h1>
      <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
        {([['Seasons played', c.history.length], ['Titles', titles.length], ['Lost finals', finals], ['Best league finish', best ?? '–']] as const).map(([l, v]) => (
          <div key={l} className="border-l-[3px] border-cyan pl-3"><div className="text-[13px] font-semibold text-fg-2">{l}</div><div className="tabular text-[32px] font-bold leading-none">{v}</div></div>
        ))}
      </div>
      <div className="mt-5 flex flex-wrap gap-2">{actions}</div>
      {c.history.length === 0 ? <p className="copy mt-7 text-lg text-fg-2">Your first season hasn’t been played yet. Its champion, your finish and your trophies will be kept here.</p> : (
        <div className="mt-7 grid gap-6 lg:grid-cols-2 lg:items-start">
          <section aria-label="Seasons">
            <SectionTitle title="Season by season" className="mb-2.5" />
            <BTable cols="40px 44px minmax(0,1fr) 44px 58px" head={['Year', 'Team', 'Finish', 'Pos', 'Winner']}>
              {c.history.slice().reverse().map(h => (
                <BRow key={h.year} className="min-h-11 text-[15px]" mine={h.finish === 'Champions' ? '#e8b53a' : null}>
                  <span className="tabular font-bold">{h.year}</span>
                  <span className="font-bold" style={{ color: inkOf(c, teamOf(c).id) }}>{h.team}</span>
                  <span className={cx('truncate font-bold', h.finish === 'Champions' && 'text-amber')}>{h.finish}</span>
                  <span className="tabular text-muted">{h.pos}/{h.of}</span>
                  <span className="text-right font-bold" style={{ color: inkOf(c, h.champion) }}>{h.champion}</span>
                </BRow>
              ))}
            </BTable>
          </section>
          <div className="grid gap-6">
            <section aria-label="Trophy cabinet">
              <SectionTitle title="Trophy cabinet" className="mb-2.5" />
              {titles.length + caps.length === 0 ? <p className="copy text-base text-fg-2">Empty so far.</p> : (
                <ul className="flex flex-wrap gap-2">
                  {titles.map(h => <li key={h.year} className="border-[1.5px] border-amber px-3 py-2 text-xl font-bold text-amber">IPL {h.year}</li>)}
                  {caps.map(x => <li key={x.year + x.name} className="border-[1.5px] border-frame px-3 py-2 text-[15px] font-bold">{x.name} <span className="text-muted">{x.year}</span></li>)}
                </ul>
              )}
            </section>
            <section aria-label="Best XI">
              <SectionTitle title="Best XI you’ve had" sub="Each player at his best season for you" className="mb-2.5" />
              <BTable cols="22px minmax(0,1fr) 46px 40px" head={['', 'Player', 'Year', 'Rtg']}>
                {xi.map((p, i) => (
                  <BRow key={p.playerId} className="min-h-9 text-[15px]"><span className="text-muted">{i + 1}</span><span className="truncate font-bold">{p.name}{p.overseas && <span className="text-cyan"> ✈</span>}</span><span className="tabular text-muted">{c.heroes[p.playerId]!.year}</span><span className="tabular text-right font-bold">{p.rating}</span></BRow>
                ))}
              </BTable>
            </section>
            <section aria-label="Biggest buys">
              <BTable cols="46px minmax(0,1fr) 84px" head={['Year', 'Biggest buys', 'Price']}>
                {c.buys.length ? c.buys.map(b => <BRow key={b.year + b.id} className="min-h-9 text-[15px]"><span className="tabular text-muted">{b.year}</span><span className="truncate font-bold">{b.name}</span><span className="tabular text-right font-bold">{money(b.priceLakh)}</span></BRow>)
                  : <BRow className="min-h-9 !grid-cols-1 text-muted"><span>Nobody bought yet</span></BRow>}
              </BTable>
            </section>
          </div>
        </div>
      )}
    </>
  );
}
