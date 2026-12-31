// The shared squad card (src/lib/squadCard.ts, src/career/card.ts, src/lib/drawCard.ts): what it says, and that everything on it fits, measured
// with the real font. tests/layout.test.ts draws it in a browser.
import { beforeAll, describe, expect, it } from 'vitest';
import bornFile from '../data/players/born.json';
import { careerCard } from '../src/career/card';
import { finishAuction, newCareer, playSeason, runAuction, squadOf, type Born } from '../src/career/career';
import { careerModel, rosterSeason, type Real } from '../src/career/season';
import type { Career } from '../src/career/types';
import { getSeason, getSeasonMeta, getSeasonModel } from '../src/data/all';
import { DRAFT_PEAK } from '../src/data/draft';
import { createAuction, simulateUntil } from '../src/engine/auction';
import { grade } from '../src/engine/grade';
import type { AuctionState, SeasonData, TeamId } from '../src/engine/types';
import { battingOrder } from '../src/lib/battingOrder';
import { CARD_SIZE, fitText, layoutCard, type CardShape, type Op } from '../src/lib/drawCard';
import { TEXT_MAX, auctionCard, cardOwner, cardText, sampleResult, shortName, type SquadCardModel } from '../src/lib/squadCard';
import { keptPhrase } from '../src/lib/kept';
import { teamState } from '../src/lib/squads';
import { SeasonSim, type SeasonSummary } from '../src/sim/season';
import { inFont, measure } from './helpers/font';

const SHAPES = Object.keys(CARD_SIZE) as CardShape[];
type Text = Extract<Op, { k: 'text' }>;
const texts = (ops: Op[]) => ops.filter((o): o is Text => o.k === 'text');

/** Nothing outside its space, off the card, on top of anything else, or in letters the font hasn't got. */
function fits(m: SquadCardModel) {
  for (const shape of SHAPES) {
    const { w, h } = CARD_SIZE[shape], ops = layoutCard(m, shape, measure), all = texts(ops), who = `${m.title} ${m.team.id} ${shape}`;
    for (const t of all) {
      expect(t.x, `${who}: "${t.text}" left`).toBeGreaterThanOrEqual(t.box[0] - 0.5);
      expect(t.x + measure(t.text, t.size, t.weight), `${who}: "${t.text}" right`).toBeLessThanOrEqual(t.box[1] + 0.5);
      expect(t.x + t.w, who).toBeLessThanOrEqual(w);
      expect(t.y, `${who}: "${t.text}" bottom`).toBeLessThanOrEqual(h - 4);
      expect(t.y - t.size * 0.65, `${who}: "${t.text}" top`).toBeGreaterThanOrEqual(0);
      expect(t.size, `${who}: "${t.text}" readable`).toBeGreaterThanOrEqual(10);
      expect(inFont(t.text, t.weight), `${who}: "${t.text}" in the font`).toBe(true);
      // the thin lines are drawn last in places: none may cross a word
      const rule = ops.find(o => o.k === 'rect' && o.h <= 5 && o.x < t.x + t.w && o.x + o.w > t.x && o.y < t.y && o.y + o.h > t.y - t.size * 0.643);
      expect(rule, `${who}: a line through "${t.text}"`).toBeUndefined();
    }
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i]!, b = all[j]!, clear = a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y <= b.y - b.size * 0.643 + 0.5 || b.y <= a.y - a.size * 0.643 + 0.5;
      expect(clear, `${who}: "${a.text}" over "${b.text}"`).toBe(true);
    }
  }
  expect(cardText(m).length, `${m.title} ${m.team.id}: message`).toBeLessThan(TEXT_MAX);
}

const runs = new Map<number, { data: SeasonData; s: AuctionState; summary: SeasonSummary }>();
function played(season: number) {
  if (!runs.has(season)) {
    const data = getSeason(season), s = createAuction(data, { realism: data.draft ? 0 : 0.7, humans: [] }, `card-${season}`);
    simulateUntil(data, s, () => false);
    const sim = new SeasonSim({ season, teams: data.teams.map(t => ({ id: t.id, squad: s.teams[t.id]!.squad })), overseasXI: data.rules.overseasInXIMax }, getSeasonModel(season), 'card');
    sim.run(20);
    runs.set(season, { data, s, summary: sim.summary() });
  }
  return runs.get(season)!;
}
/** The card as the results screen makes it. */
function card(season: number, team: TeamId, owner: string | null = 'A twenty letter name'): SquadCardModel {
  const { data, s, summary } = played(season), st = teamState(data, s as never, team), g = grade(st, data.rules);
  const order = summary.teams.slice().sort((a, b) => b.title - a.title);
  return auctionCard({
    data, base: data, team, squad: st.squad, xi: battingOrder(g.xi, getSeasonModel(season).stats), owner,
    spentLakh: st.squad.reduce((a, p) => a + (p.priceLakh ?? 0), 0), leftLakh: st.purseLakh, rank: order.findIndex(t => t.id === team) + 1, odds: summary.teams.find(t => t.id === team)!, sample: summary.sample,
  });
}

describe('squad card: auctions', () => {
  // 2011 had ten teams (Kochi and Pune came in); 2010 and 2018 had eight
  it.each([[2010, 8, 'IPL 2010 mini · Mumbai'], [2018, 8, 'IPL 2018 mega · Bengaluru'], [2011, 10, 'IPL 2011 mega · Bengaluru'], [2027, 10, 'IPL 2027 mini · Goa'], [DRAFT_PEAK, 10, 'All-time draft']] as const)('%i: every one of the %i squads fits both sizes', (season, teams, title) => {
    const { data, s } = played(season);
    expect(data.teams).toHaveLength(teams);
    for (const t of data.teams) {
      const m = card(season, t.id), squad = s.teams[t.id]!.squad;
      expect(m.title).toBe(title);
      // short of Indians, a side can be a man short: only so many overseas players may play
      expect(m.xi).toHaveLength(Math.min(11, squad.filter(p => !p.overseas).length + Math.min(data.rules.overseasInXIMax, squad.filter(p => p.overseas).length)));
      expect([...m.xi, ...m.bench].map(p => p.name).sort()).toEqual(squad.map(p => p.name).sort());
      expect(m.stats[0]!.value).toMatch(new RegExp(`^\\d+(st|nd|rd|th) of ${teams}$`));
      expect(m.stats.map(x => x.label)).toEqual(['Ranked', 'Title odds', 'Spent', 'Purse left']);
      for (const p of m.xi) if (!p.kept) expect(p.priceLakh).toBe(squad.find(x => x.name === p.name)!.priceLakh);
      fits(m);
    }
  });

  it('gives kept players their contract, and says "kept" when we don’t know it', () => {
    const m = card(2027, 'MI'), kept = [...m.xi, ...m.bench].filter(p => p.kept);
    expect(kept.length).toBeGreaterThan(5);
    expect(kept.filter(p => p.priceLakh !== null).length).toBeGreaterThan(kept.length * 0.8);
    const no = { ...m, xi: m.xi.map((p, i) => (i ? p : { ...p, kept: true, priceLakh: null })) };
    expect(cardText(no)).toContain(`1. ${m.xi[0]!.name} kept`);
    fits(no);
  });

  it('says a franchise’s first players were signed, not kept, and that the season was one simulation', () => {
    const m = card(2008, 'CSK');
    expect([m.keptWord, card(2009, 'CSK').keptWord, card(2022, 'GT').keptWord, card(2022, 'CSK').keptWord]).toEqual(['Signed', 'Kept', 'Signed', 'Kept']);
    expect([keptPhrase(2008, 'MI'), keptPhrase(2011, 'PWI'), keptPhrase(2011, 'MI'), keptPhrase(2027, 'MI')]).toEqual(['signed before the auction', 'signed before the auction', 'retained', 'retained']);
    expect(cardText({ ...m, xi: [{ ...m.xi[0]!, kept: true, priceLakh: null }] })).toContain(`${m.xi[0]!.name} signed`);
  });

  it('is as true before the season is simulated, and for a squad with no bench', () => {
    const m = card(2027, 'CSK');
    fits({ ...m, result: null, stats: m.stats.filter(s => s.label !== 'Title odds') });
    fits({ ...m, bench: [] });
    fits({ ...m, xi: [], bench: [] });
    fits({ ...m, bench: Array.from({ length: 15 }, () => m.bench[0]!) }); // 25 with a man short in the XI
    fits({ ...m, bench: Array.from({ length: 30 }, () => m.bench[0]!) });
  });

  it('knows how far a franchise went', () => {
    const table = ['CSK', 'MI', 'RR', 'DC', 'KKR'].map(id => ({ id, played: 14, won: 7, lost: 7, nr: 0, points: 14, nrr: 0 }));
    const s = { table, champion: 'MI', playoffs: [{ stage: 'Eliminator', line: 'RR 160/5 · DC 150/9 · RR won by 10 runs', winner: 'RR' }, { stage: 'Final', line: 'CSK 150/9 · MI 151/4 (18.2) · MI won by 6 wickets', winner: 'MI' }] };
    expect(['MI', 'CSK', 'DC', 'KKR'].map(t => sampleResult(s, t))).toEqual(['Champions', 'Runners-up', '4th in the league, out in the playoffs', '5th in the league']);
  });
});

describe('squad card: long names', () => {
  it('shrinks a name a little, then writes it like a scorecard, then cuts it', () => {
    expect(['Ravichandran Ashwin', 'Jake Fraser-McGurk', 'Virat Kohli', 'Rashid'].map(shortName)).toEqual(['R Ashwin', 'J Fraser-McGurk', 'V Kohli', 'Rashid']);
    for (const name of ['Ravichandran Ashwin', 'Jake Fraser-McGurk', 'Royal Challengers Bengaluru', 'W'.repeat(60)]) for (const max of [90, 150, 260, 400]) {
      const f = fitText(measure, name, 34, 700, max, shortName(name));
      expect(measure(f.text, f.size, 700), `${name} in ${max}`).toBeLessThanOrEqual(max);
      expect(f.size).toBeGreaterThanOrEqual(34 * 0.7 - 0.1);
    }
  });

  it('keeps the longest names in the game whole in the XI, and shortened at worst on the bench', () => {
    const longest = [2008, 2011, 2018, 2024, 2027].flatMap(y => getSeason(y).pool).map(p => p.name).sort((a, b) => measure(b, 30, 700) - measure(a, 30, 700)).slice(0, 13);
    const names = ['Ravichandran Ashwin', 'Jake Fraser-McGurk', ...longest], m = card(2027, 'RCB', 'WWWWWWWWWWWWWWWWWWWW');
    const priced = { ...m, xi: m.xi.map((p, i) => ({ ...p, name: names[i]!, overseas: true, kept: true, priceLakh: 2675 })), bench: names.map(name => ({ ...m.bench[0]!, name, priceLakh: 2675 })) };
    fits(priced);
    for (const shape of SHAPES) {
      const shown = texts(layoutCard(priced, shape, measure)).map(t => t.text);
      for (const n of ['Ravichandran Ashwin', 'Jake Fraser-McGurk']) expect(shown).toContain(n.toUpperCase());
      expect(shown.filter(t => t.endsWith('…') && !t.startsWith('WWW'))).toEqual([]);
    }
  });
});

describe('squad card: careers', () => {
  const born = (bornFile as unknown as { players: Born }).players;
  const real = (y: number): Real => ({ data: getSeason(y), model: getSeasonModel(y), meta: getSeasonMeta(y) });
  let c: Career, squad: SquadCardModel, season: SquadCardModel;
  beforeAll(() => {
    c = newCareer({ start: 2018, team: 'RR', form: 'real', cycle: 'real', realism: 0.7, seed: 'card', owner: 'Asha' }, real(2018), real(2017), born);
    if (c.stage === 'retention') { c.keep = {}; c.stage = 'auction'; }
    finishAuction(c, real(2018), runAuction(c, real(2018)));
    const make = () => careerCard(c, rosterSeason(c, real(2018)), careerModel(c, real(2018)).stats);
    squad = make();
    playSeason(c, real(2018), 4);
    season = make();
  });

  it('shows the squad after the auction, and the season once it’s played', () => {
    expect([squad.title, squad.owner, squad.result]).toEqual(['Career · 2018', 'Asha', null]);
    expect(squad.stats.map(s => s.label)).toEqual(['Ranked', 'Salary bill', 'Cap left']);
    expect(season.stats[0]!.label).toBe('Expected');
    expect(season.result).toMatch(/\d(st|nd|rd|th) in the league, \d+ points$/);
    expect(season.xi).toHaveLength(11);
    expect([...season.xi, ...season.bench]).toHaveLength(squadOf(c, c.club).length);
    expect([...season.xi, ...season.bench].every(p => p.priceLakh! > 0)).toBe(true);
    fits(squad);
    fits(season);
  });

  it('fits every franchise in the league', () => {
    for (const t of c.teams) fits(careerCard(c, rosterSeason(c, real(2018)), careerModel(c, real(2018)).stats, t.club));
  });
});

describe('squad card: the message', () => {
  it('has the team, the XI with prices and the rank', () => {
    const m = card(2027, 'MI', 'Asha'), lines = cardText(m).split('\n');
    expect(lines[0]).toBe('*Mumbai Indians* · IPL 2027 mini · Goa');
    expect(lines[1]).toMatch(/^Asha · Ranked \d+\w\w of 10 · title odds \S+%\+?$/);
    expect(lines.filter(l => /^\d+\. .+ (₹[\d.]+ (Cr|L)|kept)$/.test(l))).toHaveLength(11);
    expect(lines.at(-1)).toBe('dugout-eleven.vercel.app');
  });

  it('leaves out a name nobody gave', () => {
    expect([cardOwner('You'), cardOwner('  '), cardOwner(undefined), cardOwner(' Asha ')]).toEqual([null, null, null, 'Asha']);
    expect(cardText(card(2027, 'MI', 'You')).split('\n')[1]).toMatch(/^Ranked/);
  });
});
