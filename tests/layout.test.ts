// The auction screen in a real browser at laptop sizes: Bid and Pass on screen without scrolling, and a
// readable name on the lot card. Then every career screen, on phones too: the next step always in reach.
// And the squad card, drawn, shared and saved from the results of every kind of game. And fantasy, in a practice
// season run inside the test. Needs a production build: npm run test:layout builds, then runs this.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import bornFile from '../data/players/born.json';
import { getSeason, getSeasonMeta, getSeasonModel } from '../src/data/all';
import { finishAuction, newCareer, nextYear, playSeason, retain, review, runAuction, suggestion, type Born } from '../src/career/career';
import { realYear } from '../src/career/rules';
import { baseSeason, type Real } from '../src/career/season';
import type { Career } from '../src/career/types';
import { randomMatchTeam, randomSeasonTeam } from '../src/fantasy/practice';
import { HOUR, MIN } from '../src/fantasy/time';
import { World } from './helpers/practice';

const ROOT = join(import.meta.dirname, '..');
const SIZES = [[1024, 768], [1180, 800], [1280, 720], [1366, 768], [1440, 900]] as const;

let server: ChildProcess, browser: Browser, url: string;

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer();
  s.once('error', reject);
  s.listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

beforeAll(async () => {
  if (!existsSync(join(ROOT, '.next/BUILD_ID'))) throw new Error('no production build: run npm run test:layout, or next build first');
  const port = await freePort();
  url = `http://localhost:${port}`;
  server = spawn(process.execPath, [join(ROOT, 'node_modules/next/dist/bin/next'), 'start', '-p', String(port)], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; ; i++) {
    if (await fetch(url).then(r => r.ok, () => false)) break;
    if (i > 100) throw new Error('next start did not come up');
    await new Promise(r => setTimeout(r, 200));
  }
  browser = await chromium.launch(); // missing? npx playwright install chromium
}, 60_000);
afterAll(async () => { await browser?.close(); server?.kill(); });

describe('what the pages download', () => {
  // gzipped JS the page fetches by itself; about 130 KB of it is React and Next.js
  it.each([['/', 150], ['/play', 240], ['/room/TEST1', 185], ['/career', 160]] as const)('%s stays under %i KB', async (path, most) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    try {
      const page = await context.newPage(), files = new Map<string, Promise<Buffer>>();
      page.on('response', r => { if (new URL(r.url()).pathname.endsWith('.js')) files.set(r.url(), r.body().catch(() => Buffer.alloc(0))); });
      await page.goto(`${url}${path}`);
      await page.waitForTimeout(2500); // anything it goes on to fetch counts too
      const js = await Promise.all(files.values()), kb = js.reduce((a, b) => a + gzipSync(b).length, 0) / 1024;
      expect(kb, `${files.size} files`).toBeGreaterThan(100);
      expect(kb).toBeLessThan(most);
      // nothing that moves, bids or simulates before it's needed
      if (path === '/') expect(js.filter(b => /layoutId|partysocket|chepauk/.test(b.toString()))).toHaveLength(0);
    } finally { await context.close(); }
  }, 30_000);
});

describe('auction screen: a solo 2027 auction on laptops', () => {
  it.each(SIZES)('%i × %i: Bid and Pass are on screen and the name is readable', async (width, height) => {
    const context = await browser.newContext({ viewport: { width, height } });
    try {
      const page = await context.newPage();
      await page.goto(`${url}/play?season=2027`);
      await page.locator('main button[aria-pressed]:has(span.w-16)').first().click();
      await page.getByRole('button', { name: /start/i }).last().click();
      const pass = page.getByRole('button', { name: /^Pass on/ }).first();
      const name = page.getByTestId('lot-name').last();
      await page.getByRole('button', { name: /^Bid / }).first().waitFor();
      await page.getByRole('button', { name: 'Pause', exact: true }).click(); // hold the lot still
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400); // the card slides in

      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      for (const [what, b] of [['Bid', page.locator('button.chamfer:has-text("Space")').first()], ['Pass', pass]] as const) {
        const r = (await b.boundingBox())!;
        expect(r.y, `${what}: top`).toBeGreaterThanOrEqual(0);
        expect(r.y + r.height, `${what}: bottom`).toBeLessThanOrEqual(height);
        expect(r.x, `${what}: left`).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width, `${what}: right`).toBeLessThanOrEqual(width);
      }
      // the name has a column of its own, and all of it shows
      const n = await name.evaluate(el => {
        const box = el.parentElement!, all = document.createRange();
        all.selectNodeContents(el);
        const rects = [...all.getClientRects()];
        return { w: box.clientWidth, lines: new Set(rects.map(r => Math.round(r.top))).size, over: Math.max(...rects.map(r => r.right)) - box.getBoundingClientRect().right };
      });
      expect(n.w, 'name width').toBeGreaterThanOrEqual(200);
      expect(n.lines, 'name lines (a third would be cut off)').toBeLessThanOrEqual(2);
      expect(n.over, 'name overflow').toBeLessThanOrEqual(1);
      const card = (await page.getByRole('region', { name: 'Current lot' }).last().boundingBox())!;
      expect(card.width, 'lot card width').toBeGreaterThanOrEqual(520);
      // nothing pushes the page sideways
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    } finally { await context.close(); }
  }, 30_000);
});

// ---------- career mode ----------

const born = (bornFile as unknown as { players: Born }).players;
const real = (y: number): Real => { const r = realYear(y); return { data: getSeason(r), model: getSeasonModel(r), meta: getSeasonMeta(r) }; };
const STAGES = ['retention', 'reveal', 'auction', 'done', 'season', 'review'] as const;

/** One career, saved at every stage of a year past the real data, when the screens are at their fullest. */
function saves(): Record<(typeof STAGES)[number], string> {
  const c = newCareer({ start: 2026, team: 'RCB', form: 'real', cycle: 'real', realism: 0.7, seed: 'layout', owner: 'A twenty letter name' }, real(2026), real(2025), born);
  const out: Partial<Record<Career['stage'], string>> = {};
  for (let i = 0; i < 4; i++) {
    const r = real(c.year), keep = () => { out[c.stage] = JSON.stringify(c); };
    keep();
    retain(c, r, suggestion(c, r, baseSeason(c, r))); keep();
    c.stage = 'auction'; keep();
    finishAuction(c, r, runAuction(c, r)); keep();
    playSeason(c, r, 4); keep();
    review(c, r); keep();
    if (i < 3) nextYear(c, r, real(c.year + 1), born);
  }
  return out as Record<(typeof STAGES)[number], string>;
}

const put = (page: Page, save: string | null, slot = 1) => page.evaluate(([s, n]) => { localStorage.clear(); if (s) localStorage.setItem(`dugout:career:${n}`, s); }, [save, String(slot)] as const);

/** The button that takes the next step: on screen without scrolling, a full touch target, and nothing pushing the page sideways. */
async function inReach(page: Page, what: string, button: ReturnType<Page['locator']>, width: number, height: number) {
  await button.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  const r = (await button.boundingBox())!;
  expect(r.height, `${what}: next step, height`).toBeGreaterThanOrEqual(44);
  expect(r.y, `${what}: next step, top`).toBeGreaterThanOrEqual(0);
  expect(r.y + r.height, `${what}: next step, bottom`).toBeLessThanOrEqual(height);
  expect(r.x, `${what}: next step, left`).toBeGreaterThanOrEqual(0);
  expect(r.x + r.width, `${what}: next step, right`).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), `${what}: sideways`).toBeLessThanOrEqual(width);
  // phones: every button is a full touch target (names inside running text aside)
  if (width < 600) {
    const small = await page.evaluate(() => [...document.querySelectorAll('main button, header button')].filter(b => { const x = b.getBoundingClientRect(); return x.width > 0 && x.height > 0 && x.height < 43.5 && !b.closest('p, [aria-label="Retentions by franchise"]'); }).map(b => b.textContent));
    expect(small, `${what}: small buttons`).toEqual([]);
  }
}

describe('career screens', () => {
  let all: ReturnType<typeof saves>;
  beforeAll(() => { all = saves(); });

  it.each([[390, 844], [360, 640], [1024, 768], [1366, 768]] as const)('%i × %i: every step fits, with the next one in reach', async (width, height) => {
    const context = await browser.newContext({ viewport: { width, height } });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`${url}/career`);
      await inReach(page, 'slots', page.getByRole('button', { name: 'New career' }).first(), width, height);
      await page.getByRole('button', { name: 'New career' }).first().click();
      const next = page.getByTestId('career-next');
      await inReach(page, 'new career', next, width, height);
      for (const stage of STAGES) {
        await page.goto(`${url}/career`);
        await put(page, all[stage]);
        await page.goto(`${url}/career?slot=1`);
        const step = stage === 'retention' ? page.getByRole('button', { name: 'Lock in' }).locator('visible=true')
          : stage === 'reveal' ? page.getByRole('button', { name: /^Next: 2029 auction/ })
            : stage === 'auction' ? page.getByRole('button', { name: /^Bid / }).locator('visible=true').first() : next;
        await inReach(page, stage, step, width, height);
      }
      await page.goto(`${url}/career?slot=1&view=history`);
      await inReach(page, 'career page', next, width, height);
      expect(await page.getByRole('region', { name: 'Best XI' }).isVisible()).toBe(true);
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  }, 60_000);

  it('plays a whole year on a phone, then travels to another slot as a file', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page = await context.newPage();
      await page.goto(`${url}/career`);
      await put(page, all.retention);
      await page.goto(`${url}/career?slot=1`);
      await page.getByRole('button', { name: 'Lock in' }).locator('visible=true').click();
      await page.getByRole('button', { name: /^Next: 2029 auction/ }).click();
      await page.getByRole('button', { name: /^Bid / }).locator('visible=true').first().waitFor();
      // it picks up where it was after a reload
      await page.reload();
      await page.getByRole('button', { name: 'Resume' }).first().waitFor();
      await page.getByRole('button', { name: /more|menu/i }).first().click();
      await page.getByText('Skip to the results').click();
      await page.locator('button.chamfer', { hasText: 'Skip to the results' }).click();
      const next = page.getByTestId('career-next');
      for (const [label, then] of [['Next: 2029 season', 'IPL 2029 champions'], ['Next: season review', 'the board’s verdict'], ['Next: 2030 retention', 'Last season’s']] as const) {
        await expect.poll(() => next.textContent(), { timeout: 10_000 }).toBe(label);
        await next.click();
        await page.getByText(then).first().waitFor();
      }
      await page.goto(`${url}/career`);
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
      const path = await file.path(), saved = await page.evaluate(() => localStorage.getItem('dugout:career:1'));
      expect(JSON.parse(readFileSync(path, 'utf8')).career).toEqual(JSON.parse(saved!));
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Import/ }).last().click()]);
      await chooser.setFiles(path);
      await page.getByText('Imported into slot 3').waitFor();
      expect(await page.evaluate(() => localStorage.getItem('dugout:career:3'))).toBe(saved);
    } finally { await context.close(); }
  }, 60_000);
});

// ---------- the squad card ----------

describe('squad card', () => {
  let all: ReturnType<typeof saves>;
  beforeAll(() => { all = saves(); });

  /** A PNG says its own size in its first bytes. */
  const sizeOf = (png: Buffer) => { expect(png.subarray(1, 4).toString()).toBe('PNG'); return [png.readUInt32BE(16), png.readUInt32BE(20)]; };

  /** Start a solo auction, skip to its results and wait for the season simulation. */
  async function results(page: Page, season: number) {
    await page.goto(`${url}/play?season=${season}`);
    await page.locator('main button[aria-pressed]:has(span.w-16)').first().click();
    await page.getByRole('button', { name: /^Start the/ }).click();
    await page.getByRole('button', { name: /^Bid / }).locator('visible=true').first().waitFor();
    await page.getByRole('button', { name: /more|menu/i }).first().click();
    await page.getByText('Skip to the results').click();
    await page.locator('button.chamfer', { hasText: 'Skip to the results' }).click();
  }

  /** Open the dialog, check it fits, and take the picture both ways. */
  async function check(page: Page, what: string, width: number, height: number) {
    const open = page.getByRole('button', { name: 'Share squad' }).last();
    await open.waitFor({ timeout: 30_000 });
    expect((await open.boundingBox())!.height, `${what}: button`).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${what}: sideways`).toBeLessThanOrEqual(width);
    await open.click();
    const dialog = page.getByRole('dialog', { name: /^Share / }), img = page.getByTestId('squad-card');
    for (const [label, shape, size] of [['Post', 'post', [1080, 1350]], ['Wide', 'wide', [1200, 630]]] as const) {
      await dialog.getByRole('button', { name: new RegExp(`^${label}`) }).click();
      await page.locator(`[data-testid="squad-card"][data-shape="${shape}"]`).waitFor();
      expect(await img.evaluate((i: HTMLImageElement) => i.decode().then(() => [i.naturalWidth, i.naturalHeight])), `${what}: ${shape}`).toEqual(size);
      const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download PNG' }).click()]);
      expect(file.suggestedFilename()).toMatch(/^dugout-[a-z0-9-]+\.png$/);
      const png = readFileSync(await file.path());
      expect(sizeOf(png), `${what}: ${shape} file`).toEqual(size);
      if (process.env.CARD_SHOTS) writeFileSync(join(process.env.CARD_SHOTS, `${what}-${shape}-${width}.png`), png);
      // the picture keeps its shape and stays in the dialog
      const b = (await img.boundingBox())!;
      expect(b.width / b.height, `${what}: ${shape} proportions`).toBeCloseTo(size[0] / size[1], 1);
    }
    // the rupee sign is in a file of its own: every one the card draws with must be here
    expect(await page.evaluate(() => [600, 700].every(w => document.fonts.check(`${w} 40px Rajdhani`, 'Dugout ₹')))).toBe(true);
    // everything at once, Close included (the frame draws its corners 1.5px outside itself)
    expect(await dialog.evaluate(d => { const p = d.firstElementChild!; return p.scrollHeight - p.clientHeight; }), `${what}: dialog scrolls`).toBeLessThanOrEqual(2);
    const box = (await dialog.boundingBox())!;
    expect(box.x, `${what}: dialog left`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${what}: dialog right`).toBeLessThanOrEqual(width);
    expect(box.y, `${what}: dialog top`).toBeGreaterThanOrEqual(0);
    for (const b of await dialog.getByRole('button').all()) {
      const r = (await b.boundingBox())!, label = `${what}: ${await b.textContent()}`;
      expect(r.height, `${label} height`).toBeGreaterThanOrEqual(44);
      expect(r.y + r.height, `${label} on screen`).toBeLessThanOrEqual(height);
    }
    if (process.env.CARD_SHOTS) await page.screenshot({ path: join(process.env.CARD_SHOTS, `dialog-${what}-${width}.png`) });
    await dialog.getByRole('button', { name: 'Copy as text' }).click();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text.length, `${what}: message`).toBeLessThan(600);
    expect(text, what).toMatch(/Ranked|Expected/);
    return dialog;
  }

  const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
  it.each([[390, 844, true], [360, 640, true], [1366, 768, false], [1024, 768, false]] as const)('%i × %i: drawn after an auction, a draft and a career season', async (width, height, touch) => {
    const context = await browser.newContext({ viewport: { width, height }, permissions: ['clipboard-read', 'clipboard-write'], ...(touch ? phone : {}) });
    try {
      // a phone's share sheet, noting what it was given
      if (touch) await context.addInitScript(() => {
        const w = window as unknown as { shared: unknown[] };
        w.shared = [];
        Object.assign(navigator, { canShare: () => true, share: async (d: ShareData) => { w.shared.push(...d.files!.map(f => [f.type, f.size > 20_000, navigator.userActivation.isActive])); } });
      });
      const page = await context.newPage(), errors: string[] = [];
      page.setDefaultTimeout(10_000);
      page.on('pageerror', e => errors.push(e.message));
      // one kind of auction a size, so all of them are drawn on a phone or a laptop
      const season = ({ 390: 2027, 360: 2011, 1366: 9000, 1024: 2018 } as Record<number, number>)[width]!;
      await results(page, season);
      // your own squad has its button at the top; skipping everything left it short, so draw the favourites' instead
      await page.getByRole('button', { name: 'Share squad' }).first().waitFor({ timeout: 30_000 });
      expect(await page.getByRole('button', { name: 'Share squad' }).count()).toBe(2);
      await page.getByRole('button', { name: /^Show / }).first().click();
      const dialog = await check(page, String(season), width, height);
      if (touch) {
        await dialog.getByRole('button', { name: 'Share image' }).click();
        expect(await page.evaluate(() => (window as unknown as { shared: unknown[] }).shared)).toEqual([['image/png', true, true]]);
      } else {
        expect(await dialog.getByRole('button', { name: 'Share image' }).count()).toBe(0);
        await dialog.getByRole('button', { name: 'Copy image' }).click();
        await page.getByText('Image copied').waitFor();
        expect(await page.evaluate(() => navigator.clipboard.read().then(x => x[0]!.types))).toContain('image/png');
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      for (const stage of ['done', 'season'] as const) {
        await page.goto(`${url}/career`);
        await put(page, all[stage]);
        await page.goto(`${url}/career?slot=1`);
        await check(page, `career-${stage}`, width, height);
      }
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  }, 90_000);
});

describe('fantasy', () => {
  const PROMISE = 'Free to play. No money, no prizes.', phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
  const enter = (page: Page, who: { token: string; me: unknown }) => page.addInitScript(w => localStorage.setItem('dugout:fantasy', w), JSON.stringify(who));
  let world: World, me: ReturnType<World['person']>, league: string, waiting: string, live: string, open: string, fixed: string;

  // a dozen days in: matches played, corrected, being played and still to pick for, and an auction league under way
  beforeAll(async () => {
    world = new World();
    const rng = { rngState: 5 };
    await world.to(world.now + MIN);
    me = world.person('Layout Tester Name');
    const say = async (b: Record<string, unknown>) => { const r = await world.ask(b, me.token) as Record<string, unknown>; if (r.error) throw new Error(`${b.op}: ${r.error}`); return r; };
    await say({ op: 'saveSeason', ...randomSeasonTeam(rng, world.game.season.pool())!, boost: null });
    league = ((await say({ op: 'leagueNew', kind: 'auction', name: 'The Long League Name', squad: 16 })).league as { code: string }).code;
    await say({ op: 'auctionOpen', code: league });
    world.auction(league);
    waiting = ((await say({ op: 'leagueNew', kind: 'auction', name: 'Not yet', squad: 15 })).league as { code: string }).code;
    await say({ op: 'leagueNew', kind: 'match', name: 'Match friends' });
    const saved = new Set<string>(), target = world.game.fixtures.find(f => f.start > world.now + 12 * 24 * HOUR)!;
    for (;;) {
      for (const f of world.game.fixtures) if (!saved.has(f.id) && !world.game.editable(f.id) && f.start < target.start + MIN) { await say({ op: 'saveMatch', match: f.id, ...randomMatchTeam(rng, world.game.pool(f.id)!)! }); saved.add(f.id); }
      const next = world.now + 12 * HOUR;
      if (next >= target.start + 2 * HOUR) break;
      await world.to(next);
    }
    await world.to(target.start + 2 * HOUR);
    live = target.id;
    open = world.game.fixtures.find(f => f.start > world.now && !world.game.editable(f.id))!.id;
    fixed = world.game.fixtures.find(f => world.game.results.get(f.id)?.fixed)!.id;
  }, 60_000);

  /** Nothing pushes the page sideways, every control is a full touch target, and the promise is at the foot. */
  async function fits(page: Page, what: string, width: number) {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${what}: sideways`).toBeLessThanOrEqual(width);
    expect(await page.getByText(PROMISE).count(), `${what}: promise`).toBe(1);
    if (width < 600) {
      const small = await page.evaluate(() => [...document.querySelectorAll('main button, header button, nav a, main select, main input, [role=dialog] button')].filter(b => { const x = b.getBoundingClientRect(); return x.width > 0 && x.height > 0 && x.height < 43.5 && !b.closest('p'); }).map(b => b.getAttribute('aria-label') ?? b.textContent));
      expect(small, `${what}: small controls`).toEqual([]);
    }
    if (process.env.FANTASY_SHOTS) await page.screenshot({ path: join(process.env.FANTASY_SHOTS, `${width}-${what}.png`) });
  }

  it.each([[390, 844], [360, 640], [1024, 768], [1366, 768]] as const)('%i × %i: every page fits, with the next step in reach', async (width, height) => {
    const context = await browser.newContext({ viewport: { width, height }, ...(width < 600 ? phone : {}) });
    try {
      const page = await context.newPage(), errors: string[] = [];
      page.setDefaultTimeout(10_000);
      page.on('pageerror', e => errors.push(e.message));
      await world.serve(page);
      await enter(page, { token: me.token, me: me.me });
      const go = (path: string) => page.goto(`${url}/fantasy${path}${path.includes('?') ? '&' : '?'}mode=practice`), tab = (n: string) => page.getByRole('tab', { name: n, exact: true }).click();

      await go(''); await page.getByText(/^Points updated/).first().waitFor(); await page.getByRole('complementary', { name: 'Practice season' }).waitFor(); await fits(page, 'matches', width);
      await go(`/match?m=${open}`); await page.getByText(/^Teams lock in/).waitFor();
      await page.getByRole('button', { name: 'Finish it for me' }).or(page.getByRole('button', { name: 'Pick for me' })).first().click();
      await inReach(page, 'match-eleven', page.getByRole('button', { name: 'Captain ›' }), width, height); await fits(page, 'match-eleven', width);
      await page.getByRole('button', { name: 'Captain ›' }).click(); await inReach(page, 'match-captain', page.getByRole('button', { name: 'Bench ›' }), width, height); await fits(page, 'match-captain', width);
      await page.getByRole('button', { name: 'Bench ›' }).click(); await inReach(page, 'match-bench', page.getByRole('button', { name: /^Save/ }).last(), width, height); await fits(page, 'match-bench', width);
      await go(`/match?m=${live}`); await page.getByText(/^Points updated/).waitFor(); await page.getByText(/^Rank \d/).waitFor(); await fits(page, 'live-team', width);
      await page.getByRole('button', { name: /how the points|points/i }).first().click(); await page.getByRole('dialog').waitFor(); await fits(page, 'live-breakdown', width); await page.keyboard.press('Escape');
      await tab('Table'); await page.getByText('Bot Yorker', { exact: true }).waitFor(); await fits(page, 'live-table', width);
      await tab('Points'); await fits(page, 'live-points', width);
      await go(`/match?m=${fixed}`); await page.getByText('Points corrected after the match').waitFor(); await fits(page, 'corrected', width);

      await go('/season'); await page.getByRole('button', { name: /^Take .* out$/ }).first().waitFor(); await fits(page, 'season-team', width);
      await tab('Points'); await page.getByRole('button', { name: 'Previous gameweek' }).waitFor(); await fits(page, 'season-points', width);
      await tab('Table'); await fits(page, 'season-table', width);
      await go('/leagues'); await page.getByText('The Long League Name').waitFor(); await fits(page, 'leagues', width);
      await page.getByRole('button', { name: 'Start a league' }).click(); await fits(page, 'leagues-new', width);
      await go(`/league?code=${waiting}`); await page.getByRole('button', { name: /auction/i }).first().waitFor(); await fits(page, 'league-waiting', width);
      await go(`/league?code=${league}`);
      for (const t of ['Table', 'Trades', 'Players', 'My team']) { await tab(t); await fits(page, `league-${t.toLowerCase().replace(' ', '-')}`, width); }
      await go('/me'); await page.getByRole('heading').first().waitFor(); await fits(page, 'me', width);
      await go('/rules'); await fits(page, 'rules', width);
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  }, 90_000);

  it('waits for the list of players when everything else is quicker', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...phone });
    try {
      const page = await context.newPage(), errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await world.serve(page);
      await enter(page, { token: me.token, me: me.me });
      const list = (JSON.parse(readFileSync(join(ROOT, 'data/fantasy/players-2026.json'), 'utf8')) as { cs: string }[])[0]!.cs;
      let held = 0;
      await page.route(/\.js(\?|$)/, async route => {
        const r = await route.fetch(), body = await r.text();
        if (body.includes(list)) { held++; await new Promise(x => setTimeout(x, 2500)); }
        await route.fulfill({ response: r, body });
      });
      for (const path of ['/season', `/league?code=${league}`, `/match?m=${live}`]) {
        await page.goto(`${url}/fantasy${path}${path.includes('?') ? '&' : '?'}mode=practice`);
        await page.waitForTimeout(1200);
        await page.getByRole('tab').first().waitFor();
      }
      expect(held).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  }, 60_000);

  it('a match goes from countdown to locked, live, provisional and corrected on an open page', async () => {
    const w = new World(), f = w.replay.matches.find(x => `m${x.no}` === fixed)!; // the same season, so the same match is corrected
    await w.to(f.start - 3 * HOUR);
    const who = w.person('Watcher'), context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...phone });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      await w.serve(page);
      await enter(page, { token: who.token, me: who.me });
      await page.goto(`${url}/fantasy/match?m=${fixed}&mode=practice`);
      await page.getByText(/^Teams lock in/).waitFor();
      await page.getByRole('button', { name: 'Pick for me' }).click();
      await page.getByRole('button', { name: 'Captain ›' }).click(); await page.getByRole('button', { name: 'Bench ›' }).click();
      await page.getByRole('button', { name: /^Save/ }).last().click();
      await page.getByRole('button', { name: 'Change the team' }).waitFor();
      const team = w.game.matchTeam(who.me.id, fixed);
      await w.to(f.start + 1); await page.getByText('Teams are locked. Points start with the first scorecard').waitFor();
      expect(await page.getByRole('button', { name: 'Change the team' }).count()).toBe(0);
      await w.to(f.start + 90 * MIN); await page.getByText(/^Points updated/).waitFor(); await page.getByText('Live', { exact: true }).waitFor();
      await w.to(f.end + 30 * MIN); await page.getByText('Provisional', { exact: true }).waitFor();
      await w.to(f.end + 24 * HOUR); await page.getByText('Points corrected after the match').waitFor(); await page.getByText('Corrected', { exact: true }).waitFor();
      expect(w.game.locked(fixed).find(t => t.u === who.me.id)).toMatchObject({ p: team!.p, c: team!.c, v: team!.v });
    } finally { await context.close(); }
  }, 60_000);

  it('isn’t linked from the home page or /play yet, but its own page works, with the practice season one tap further', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...phone });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      await world.serve(page);
      for (const [path, heading] of [['', 'Replay any auction'], ['/play', 'Which auction?']] as const) {
        await page.goto(`${url}${path}`);
        await page.getByText(heading).first().waitFor();
        expect(await page.locator('a[href^="/fantasy"]').count(), path || 'home').toBe(0);
        expect(await page.getByText(/fantasy/i).count(), path || 'home').toBe(0);
      }
      await page.goto(`${url}/fantasy`);
      await page.getByText(PROMISE).waitFor();
      await page.getByRole('link', { name: /^Practice season/ }).click();
      await page.getByRole('complementary', { name: 'Practice season' }).waitFor();
      await page.getByText('Live', { exact: true }).first().waitFor();
    } finally { await context.close(); }
  }, 30_000);
});
