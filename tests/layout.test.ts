// The auction screen in a real browser at laptop sizes: Bid and Pass on screen without scrolling, and a
// readable name on the lot card. Needs a production build: npm run test:layout builds, then runs this.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
