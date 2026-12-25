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

  it('keeps the panels off each other at every size', async () => {
    const { page } = await open(390, 844, true);
    await page.tap('.mode[data-side=command]');
    for (const [width, height] of [[390, 844], [844, 390], [1366, 800]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => !document.querySelector<HTMLElement>('#coach')!.hidden && innerWidth === (window as unknown as { zs: { view: { w: number } } }).zs.view.w, undefined, { timeout: 60000 });
      const close = await page.evaluate(() => { const r = ['#tally', '#clock', '#buttons', '#coach', '#tools'].map((s) => ({ s, r: document.querySelector(s)!.getBoundingClientRect() })), out: string[] = []; r.forEach((a, i) => r.slice(i + 1).forEach((b) => { if (a.r.left < b.r.right + 5 && b.r.left < a.r.right + 5 && a.r.top < b.r.bottom + 5 && b.r.top < a.r.bottom + 5) out.push(`${a.s} ${b.s}`); })); return out; });
      expect(close, `${width}x${height}`).toEqual([]);
    }
    await page.context().close();
  });

  it('hides a hint that has been up for a while', async () => {
    const { page } = await open(1000, 640, false);
    await page.click('.mode[data-side=plague]');
    await page.waitForSelector('#coach', { state: 'visible', timeout: 60000 });
    const first = await page.textContent('#coach');
    await page.waitForFunction((t) => { const c = document.querySelector<HTMLElement>('#coach')!; return c.hidden || c.textContent !== t; }, first, { timeout: 120000 });
    await page.context().close();
  });

  it('merges warnings that land on the same spot', async () => {
    const { page } = await open(1000, 640, false);
    await page.click('.mode[data-side=watch]'); await page.keyboard.press('Space');
    await page.evaluate(() => { const s = (window as unknown as { zs: { sim: { say(t: string, k: string, x: number, z: number): void } } }).zs.sim; for (let i = 0; i < 3; i++) s.say(`Warning ${i}`, 'bad', 120, 120 + i); });
    await page.waitForFunction(() => { const p = [...document.querySelectorAll<HTMLElement>('.pin')]; return p.some((e) => !e.hidden && Number(e.textContent) >= 3); }, undefined, { timeout: 30000 });
    const gap = await page.evaluate(() => { const p = [...document.querySelectorAll<HTMLElement>('.pin')].filter((e) => !e.hidden).map((e) => new DOMMatrix(e.style.transform)); let d = 999; p.forEach((a, i) => p.slice(i + 1).forEach((b) => { d = Math.min(d, Math.hypot(a.e - b.e, a.f - b.f)); })); return d; });
    expect(gap).toBeGreaterThan(40);
    await page.context().close();
  });

  it('lets go of everything when a new game starts or attention moves away', async () => {
    const { page, errors } = await open(1000, 640, false);
    type Z = { sim: { squads: { members: number[] }[]; control: { mx: number; mz: number; act: boolean } | null; time: number; uid: number[]; kind: number[]; inside: number[]; x: number[]; z: number[] }; view: { rig: { follow: unknown; x: number; z: number; look(x: number, z: number, d: number): void }; project(x: number, y: number, z: number): { x: number; y: number } } };
    const zs = <T>(f: (z: Z) => T): Promise<T> => page.evaluate(`(${f.toString()})(window.zs)`) as Promise<T>;
    await page.click('.mode[data-side=watch]');
    await page.waitForFunction(() => (window as unknown as { zs: Zs }).zs.sim.time > 0.2, undefined, { timeout: 30000 });
    // pause, pick someone outside and step into them
    await page.keyboard.press('Space'); await page.waitForSelector('#halt', { state: 'visible' });
    await zs((z) => { const i = z.sim.kind.findIndex((k, j) => k === 0 && !z.sim.inside[j] && Math.abs(z.sim.x[j]) < 70 && Math.abs(z.sim.z[j]) < 70); (window as unknown as { who: number }).who = i; z.view.rig.look(z.sim.x[i], z.sim.z[i], 45); });
    await page.waitForTimeout(2500);
    const at = await zs((z) => { const i = (window as unknown as { who: number }).who, q = z.view.project(z.sim.x[i], 1.2, z.sim.z[i]); return { x: q.x, y: q.y }; });
    await page.mouse.click(at.x, at.y); await page.waitForSelector('#card', { state: 'visible' });
    await page.keyboard.press('f'); await page.waitForSelector('body.driving');
    await page.keyboard.press('Space'); await page.waitForSelector('#halt', { state: 'hidden' }); // the pause key works in someone's shoes
    await page.keyboard.down('w'); await page.mouse.down();
    await page.waitForFunction(() => { const c = (window as unknown as { zs: { sim: { control: { mx: number; mz: number; act: boolean } | null } } }).zs.sim.control; return !!c?.act && Math.hypot(c.mx, c.mz) > 0.5; }, undefined, { timeout: 30000 });
    await page.evaluate(() => { dispatchEvent(new Event('blur')); });
    await page.waitForFunction(() => { const c = (window as unknown as { zs: { sim: { control: { mx: number; mz: number; act: boolean } | null } } }).zs.sim.control; return !c || (!c.act && Math.hypot(c.mx, c.mz) === 0); }, undefined, { timeout: 30000 });
    await page.mouse.up(); await page.keyboard.up('w');
    // start again from inside that person: the map must move freely
    await page.click('#b-menu'); await page.click('#restart'); await page.waitForSelector('#paused', { state: 'hidden' });
    expect(await page.getAttribute('body', 'class')).not.toContain('driving'); expect(await zs((z) => z.view.rig.follow)).toBeNull();
    const before = await zs((z) => [z.view.rig.x, z.view.rig.z]);
    await page.mouse.move(500, 300); await page.mouse.down(); await page.mouse.move(380, 360, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(500);
    const after = await zs((z) => [z.view.rig.x, z.view.rig.z]);
    expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeGreaterThan(3); expect(errors).toEqual([]);
    await page.context().close();
  });

  it('opens and closes the help sign with Escape, and shows one end screen', async () => {
    const { page, errors } = await open(1000, 640, false);
    await page.click('.mode[data-side=command]');
    await page.keyboard.press('Escape'); await page.waitForTimeout(400); expect(await page.isVisible('#paused')).toBe(true);
    await page.keyboard.press('Escape'); await page.waitForSelector('#paused', { state: 'hidden' }); await page.waitForSelector('#halt', { state: 'hidden', timeout: 5000 });
    await page.evaluate(() => { (window as unknown as { zs: Zs }).zs.sim.time = 419.9; });
    await page.waitForFunction(() => (window as unknown as { zs: { sim: { over: unknown } } }).zs.sim.over, undefined, { timeout: 30000 });
    await page.keyboard.press('Space'); await page.keyboard.press('Escape'); // both used to break the end screen in its first second
    await page.waitForSelector('#end', { state: 'visible', timeout: 30000 }); expect(await page.isVisible('#paused')).toBe(false);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    if (!(await page.isVisible('#end'))) expect(await page.isVisible('#menu')).toBe(true); // never stranded without either
    else { await page.click('#again'); await page.waitForFunction(() => (window as unknown as { zs: Zs }).zs.sim.time < 100); }
    expect(errors).toEqual([]);
    await page.context().close();
  });
});
