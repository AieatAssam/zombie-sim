import { describe, it, expect } from 'vitest';
import { chromium } from 'playwright-core';

// Like the mobile tests, this needs the app running at localhost:5173
const TIMEOUT = 120000;
const MAX_DRAW_CALLS = 300;

describe('Draw calls', () => {
  it('should stay low enough for smooth rendering, also after a reset', { timeout: TIMEOUT }, async () => {
    const browser = await chromium.launch({ args: ['--no-sandbox', '--headless=new'] });
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
      // Count every WebGL draw between animation frames
      await page.addInitScript(() => {
        const w = window as any;
        w.drawCounts = [];
        let draws = 0;
        const gl = WebGL2RenderingContext.prototype as any;
        for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
          const original = gl[name];
          gl[name] = function (...args: unknown[]) { draws++; return original.apply(this, args); };
        }
        const raf = w.requestAnimationFrame.bind(w);
        w.requestAnimationFrame = (callback: FrameRequestCallback) => raf((time: number) => {
          draws = 0;
          callback(time);
          w.drawCounts.push(draws);
        });
      });
      await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded', timeout: 15000 });

      const worstOf5Frames = async () => {
        await page.evaluate(() => { (window as any).drawCounts = []; });
        await page.waitForFunction(() => (window as any).drawCounts.length >= 5, undefined, { timeout: 60000 });
        return page.evaluate(() => Math.max(...(window as any).drawCounts));
      };

      for (const moment of ['first city', 'after reset']) {
        const draws = await worstOf5Frames();
        expect(draws, moment).toBeGreaterThan(0);
        expect(draws, moment).toBeLessThan(MAX_DRAW_CALLS);
        await page.click('#btn-reset');
      }
    } finally {
      await browser.close();
    }
  });
});
