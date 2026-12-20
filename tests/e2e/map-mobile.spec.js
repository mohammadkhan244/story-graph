// @ts-check
// At 375 px: no SVG text element extends past the map container,
// and no two dot labels overlap each other.
const { test, expect } = require('@playwright/test');
const { ADMIN_PW, E2E_PROMPT_SLUG, submitStory, waitForMap } = require('./helpers');

const TWO_ROUND_AXES = {
  x: { name: 'Risk', low: 'Safe', high: 'Bold' },
  y: { name: 'Speed', low: 'Slow', high: 'Fast' },
};

test.describe('Map at 375px viewport', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('sm-'))
        .forEach((k) => localStorage.removeItem(k))
    );
  });

  test('no SVG text element extends past the map container', async ({ page }) => {
    await page.goto(`/p/${E2E_PROMPT_SLUG}`);
    await expect(page.getByRole('button', { name: /Start my \d+ minutes/ })).toBeVisible({ timeout: 8000 });
    await submitStory(page);
    await waitForMap(page, 15_000);

    // Allow one render cycle after map appears
    await page.waitForTimeout(400);

    const mapBox = await page.locator('.mapwrap').boundingBox();
    expect(mapBox).not.toBeNull();

    const textEls = await page.locator('.mapwrap svg text').all();
    for (const el of textEls) {
      const box = await el.boundingBox();
      if (!box || box.width === 0) continue;
      // Allow 2px tolerance for sub-pixel rendering
      expect(box.x).toBeGreaterThanOrEqual(mapBox.x - 2);
      expect(box.x + box.width).toBeLessThanOrEqual(mapBox.x + mapBox.width + 2);
    }
  });

  test('no two dot labels overlap at 375px', async ({ page }) => {
    await page.goto(`/p/${E2E_PROMPT_SLUG}`);
    await expect(page.getByRole('button', { name: /Start my \d+ minutes/ })).toBeVisible({ timeout: 8000 });
    await submitStory(page);
    await waitForMap(page, 15_000);

    await page.waitForTimeout(400);

    // On mobile only YOU label shows by default — tap a second dot to get two labels.
    // force:true bypasses the reachability check: when all dots are stacked at the same position
    // the you-dot's halo circle visually covers the other dots, but the click event still reaches them.
    const dots = page.locator('.mapwrap svg .dot:not(.you)');
    const dotCount = await dots.count();
    if (dotCount > 0) await dots.first().click({ force: true });

    await page.waitForTimeout(200);

    const labels = await page.locator('.mapwrap svg text.dlab').all();
    const boxes = [];
    for (const lbl of labels) {
      const box = await lbl.boundingBox();
      if (box && box.width > 1 && box.height > 1) boxes.push(box);
    }

    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const overlaps =
          a.x + a.width > b.x + 2 &&
          b.x + b.width > a.x + 2 &&
          a.y + a.height > b.y + 2 &&
          b.y + b.height > a.y + 2;
        expect(overlaps, `Labels at [${a.x.toFixed(0)},${a.y.toFixed(0)}] and [${b.x.toFixed(0)},${b.y.toFixed(0)}] overlap`).toBe(false);
      }
    }
  });
});

// Two-round session mobile layout
test.describe.serial('Two-round session at narrow viewports', () => {
  /** @type {string} */
  let sessionId;
  /** @type {import('@playwright/test').BrowserContext} */
  let adminCtx;

  test.beforeAll(async ({ browser }) => {
    adminCtx = await browser.newContext();
    await adminCtx.request.post('/api/admin/login', { data: { password: ADMIN_PW } });

    const res = await adminCtx.request.post('/api/admin/sessions', {
      data: { title: 'E2E: Two-Round Mobile', prompt: 'You are deciding whether to change your career path.', minutes: 10 },
    });
    expect(res.ok()).toBeTruthy();
    ({ id: sessionId } = await res.json());

    await adminCtx.request.patch(`/api/admin/sessions/${sessionId}`, {
      data: {
        axes: TWO_ROUND_AXES,
        rounds: [{ label: 'Round 1', prompt: 'Write your first future.' }, { label: 'Round 2', prompt: 'Write your second future.' }],
        open: true,
      },
    });
  });

  test.afterAll(async () => { await adminCtx?.close(); });

  for (const vw of [320, 375]) {
    test(`no overflow or edge violations at ${vw}px with both round stories`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: vw, height: 812 } });
      const page = await ctx.newPage();

      // Admin login + enable test mode so ?test=1 passes the server check
      await ctx.request.post('/api/admin/login', { data: { password: ADMIN_PW } });
      await ctx.request.post('/api/admin/test-mode', { data: { on: true } });

      await page.goto('/');
      await page.evaluate(() =>
        Object.keys(localStorage).filter((k) => k.startsWith('sm-')).forEach((k) => localStorage.removeItem(k))
      );

      await page.goto(`/s/${sessionId}?test=1`);
      await expect(page.getByRole('button', { name: /Start my \d+ minutes/ })).toBeVisible({ timeout: 10000 });

      // R1: fill and submit
      await page.getByRole('button', { name: 'Fill with a sample story' }).first().click();
      await page.getByRole('button', { name: /I'm done writing/ }).click();
      await page.getByLabel('Scenario headline').fill('The steady morning');
      await page.getByRole('button', { name: 'Place my story on the map' }).click();
      await waitForMap(page, 15000);

      // R2: start via test button, fill and submit
      await page.getByRole('button', { name: 'Test: start Round 2' }).click();
      await page.getByRole('button', { name: 'Fill with a sample story' }).click();
      await page.getByRole('button', { name: /I'm done writing/ }).click();
      // Headline was pre-filled by the R2 fill button
      await page.getByRole('button', { name: 'Place this story on the map' }).click();
      await waitForMap(page, 15000);
      await page.waitForTimeout(400);

      // No horizontal overflow
      const { sw, viewW } = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        viewW: window.innerWidth,
      }));
      expect(sw, `scrollWidth ${sw} > viewportWidth ${viewW} at ${vw}px`).toBeLessThanOrEqual(viewW);

      // No text or interactive element crosses either screen edge
      const els = await page.locator('button:visible, a[href]:visible, p:visible, h3:visible').all();
      for (const el of els) {
        const box = await el.boundingBox();
        if (!box || box.width < 1 || box.height < 1) continue;
        expect(box.x, `Element crosses left edge at ${vw}px`).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width, `Element crosses right edge: x=${box.x.toFixed(0)},w=${box.width.toFixed(0)} at ${vw}px`).toBeLessThanOrEqual(vw + 1);
      }

      await ctx.close();
    });
  }
});
