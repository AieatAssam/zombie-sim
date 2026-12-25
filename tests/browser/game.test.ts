import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright-core';

/** Needs the built game at BASE (npm run preview). CI has no graphics card, so nothing here depends on speed. */
const BASE = process.env.BASE ?? 'http://localhost:5173/';
let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] }); });
afterAll(async () => { await browser?.close(); });

type Zs = { sim: { evacs: unknown[]; squads: unknown[]; time: number; step(): void; fx: unknown[]; problem(t: string, x: number, z: number): string | null }; view: { draws: number; project(x: number, y: number, z: number): { x: number; y: number } } };

async function open(width: number, height: number, hasTouch: boolean): Promise<{ page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch, isMobile: hasTouch });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${BASE}?city=202&q=low`);
  await page.waitForFunction(() => document.querySelector('#where')!.textContent!.includes('population'), undefined, { timeout: 60000 });
  return { page, errors };
}
const spot = (page: Page): Promise<{ x: number; y: number }> => page.evaluate(`(() => { const zs = window.zs; let best = null, bd = 1e9; for (let x = -100; x < 100; x += 4) for (let z = -100; z < 100; z += 4) { if (zs.sim.problem('evac', x, z)) continue; const q = zs.view.project(x, 0, z), d = Math.hypot(q.x - innerWidth / 2, q.y - innerHeight * 0.45); if (d < bd) { bd = d; best = q; } } return best; })()`);

describe('in a browser', () => {
  it.each([['desktop', 1280, 760, false], ['phone', 390, 844, true], ['phone on its side', 844, 390, true]] as const)('starts, places a landing zone and stays cheap to draw on a %s', async (_n, w, h, touch) => {
    const { page, errors } = await open(w, h, touch);
    const press = (s: string): Promise<void> => (touch ? page.tap(s) : page.click(s));
    await press('.mode[data-side=command]');
    await page.waitForTimeout(1500);
    await press('.tool.evac');
    const at = await spot(page);
    if (touch) { await page.touchscreen.tap(at.x, at.y); await press('#p-yes'); } else await page.mouse.click(at.x, at.y);
    await page.waitForFunction(() => (window as unknown as { zs: { sim: { evacs: unknown[] } } }).zs.sim.evacs.length === 1, undefined, { timeout: 20000 });
    await page.evaluate(() => { const s = (window as unknown as { zs: Zs }).zs.sim; for (let i = 0; i < 1500; i++) { s.step(); s.fx.length = 0; } });
    await page.waitForTimeout(800);
    const draws = await page.evaluate(() => (window as unknown as { zs: Zs }).zs.view.draws);
    expect(draws).toBeGreaterThan(5); expect(draws).toBeLessThan(120);
    const outside = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tally, #clock, #buttons button, #purse')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1); }).map((e) => e.id));
    expect(outside).toEqual([]); expect(errors).toEqual([]);
    await page.context().close();
  });

  it.each(['plague', 'watch'])('starts in %s mode', async (side) => {
    const { page, errors } = await open(1000, 640, false);
    await page.click(`.mode[data-side=${side}]`); await page.waitForFunction(() => (window as unknown as { zs: Zs }).zs.sim.time > 0.2, undefined, { timeout: 30000 });
    expect(await page.isVisible('#tools')).toBe(side === 'plague'); expect(errors).toEqual([]);
    await page.context().close();
  });
});
