// The auction screen in a real browser at laptop sizes: Bid and Pass on screen without scrolling, and a
// readable name on the lot card. Then every career screen, on phones too: the next step always in reach. Needs a production build: npm run test:layout builds, then runs this.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import bornFile from '../data/players/born.json';
import { getSeason, getSeasonMeta, getSeasonModel } from '../src/data/all';
import { finishAuction, newCareer, nextYear, playSeason, retain, review, runAuction, suggestion, type Born } from '../src/career/career';
import { realYear } from '../src/career/rules';
import { baseSeason, type Real } from '../src/career/season';
import type { Career } from '../src/career/types';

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
