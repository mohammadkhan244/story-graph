/**
 * Goal rewrite flow — screenshots at 375 and 1280.
 * Usage: node scripts/test-goal-flow.mjs
 */
import { chromium } from 'playwright';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = 'http://localhost:3000';
const ADMIN_PW = 'test123';
const SHOTS = path.join(__dirname, '..', 'screenshots');
if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS, { recursive: true });
const shot = (label, w) => path.join(SHOTS, `goal-flow-${label}-${w}.png`);

/** Admin API calls via Playwright request context (handles cookies automatically). */
async function makeAdmin(browser) {
  const ctx = await browser.newContext();
  const r = await ctx.request.post(`${BASE}/api/admin/login`, { data: { password: ADMIN_PW } });
  if (!r.ok()) throw new Error(`Admin login failed: ${r.status()}`);
  return ctx;
}

async function adminGet(ctx, path) {
  const r = await ctx.request.get(`${BASE}${path}`);
  if (!r.ok()) throw new Error(`Admin GET ${path} failed: ${r.status()}`);
  return r.json();
}

async function adminPatch(ctx, path, body) {
  const r = await ctx.request.patch(`${BASE}${path}`, { data: body });
  return r.json();
}

async function adminPost(ctx, path, body) {
  const r = await ctx.request.post(`${BASE}${path}`, { data: body });
  return r.json();
}

async function getOrCreateSession(browser) {
  const ctx = await makeAdmin(browser);
  const { sessions } = await adminGet(ctx, '/api/admin/sessions');

  let sess = sessions.find(s => Array.isArray(s.rounds) && s.rounds.length >= 2);

  if (!sess) {
    console.log('Creating new test session…');
    const created = await adminPost(ctx, '/api/admin/sessions', {
      title: 'Goal Flow Test', prompt: 'You set a goal for the year.', minutes: 10, signals: [], roles: [],
    });
    const id = created.id;
    if (!id) throw new Error('Session create failed: ' + JSON.stringify(created));
    await adminPatch(ctx, `/api/admin/sessions/${id}`, {
      rounds: [
        { label: 'Goal hit',    prompt: 'Write a day one year from now where you hit your goal.' },
        { label: 'Goal missed', prompt: 'Write a day one year from now where you missed your goal.' },
      ],
      goal_step: true,
    });
    sess = (await adminGet(ctx, `/api/admin/sessions/${id}`)).session;
  } else if (!sess.goal_step) {
    await adminPatch(ctx, `/api/admin/sessions/${sess.id}`, { goal_step: true });
    sess = (await adminGet(ctx, `/api/admin/sessions/${sess.id}`)).session;
  }

  // Reset to round 1, publish (so map is returned from API), and open
  await adminPatch(ctx, `/api/admin/sessions/${sess.id}`, { back_to_round1: true });
  await adminPatch(ctx, `/api/admin/sessions/${sess.id}`, { published: true, open: true });
  sess = (await adminGet(ctx, `/api/admin/sessions/${sess.id}`)).session;
  await ctx.close();

  console.log(`Session: ${sess.id} | round: ${sess.current_round ?? 'null'} | status: ${sess.status} | goal_step: ${sess.goal_step}`);
  return sess;
}

async function goal1Screenshot(browser, sessId, width) {
  const height = width < 500 ? 812 : 800;
  console.log(`\n--- goal1 screenshot at ${width}px ---`);
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/s/${sessId}?test=1`);

  const goalInput = page.locator('input[aria-label="Your goal"]');
  if (await goalInput.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false)) {
    await page.screenshot({ path: shot('goal1', width) });
    console.log(`  ✓ goal1 screenshot saved`);
  } else {
    await page.screenshot({ path: shot('goal1-miss', width) });
    console.log(`  ✗ goal1 not visible — saved goal1-miss-${width}`);
  }
  await ctx.close();
}

async function fullFlow(browser, sessId) {
  console.log('\n--- Full R1→R2 flow at 375px ---');
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/s/${sessId}?test=1`);

  // Goal1 stage
  const goalInput = page.locator('input[aria-label="Your goal"]');
  if (await goalInput.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false)) {
    await goalInput.fill('Lead my own team by year end');
    await page.getByRole('button', { name: 'Start writing →' }).click();
    console.log('  goal1 → filled');
  } else {
    console.log('  goal1 not shown — going direct to write');
  }

  // Write R1 — the textarea is behind a "Start my X minutes" button.
  // In test mode, "Fill with a sample story" sets text + startedAt, revealing the textarea.
  const fillBtn = page.getByRole('button', { name: 'Fill with a sample story' }).first();
  await fillBtn.waitFor({ state: 'visible', timeout: 15000 });
  await fillBtn.click();
  console.log('  R1: used fill button');
  await page.waitForTimeout(400);

  const textarea = page.locator('textarea.page');
  await textarea.waitFor({ state: 'visible', timeout: 5000 });
  await page.screenshot({ path: shot('r1-write', 375) });
  const doneBtn = page.getByRole('button', { name: "I'm done writing →" });
  await doneBtn.waitFor({ state: 'visible', timeout: 5000 });
  await doneBtn.click();
  console.log('  R1: done writing clicked');

  // Name R1
  const hl1 = page.locator('input[aria-label="Scenario headline"]');
  await hl1.waitFor({ state: 'visible', timeout: 10000 });
  const existing1 = await hl1.inputValue();
  if (!existing1) await hl1.fill('The year it worked');
  await page.screenshot({ path: shot('r1-name', 375) });
  // Press Enter to submit the name form
  await hl1.press('Enter');
  console.log('  R1: name submitted — waiting for map…');
  await page.waitForTimeout(8000);

  const mapGrid = page.locator('.mapgrid');
  if (!(await mapGrid.isVisible({ timeout: 10000 }).catch(() => false))) {
    await page.screenshot({ path: shot('r1-map-fail', 375) });
    console.log('  R1: map not visible after placement!');
  } else {
    console.log('  R1: on map stage');
  }

  // Advance to R2 via admin API
  const adminCtx = await makeAdmin(browser);
  await adminPatch(adminCtx, `/api/admin/sessions/${sessId}`, { start_round2: true });
  await adminCtx.close();
  console.log('  Waiting for R2 transition (polling)…');
  await page.waitForTimeout(5000);

  // Write R2
  // After R2 advance, the page stays on 'map' with a "Write Round 2 →" button in the side panel.
  // Click it to transition to write2.
  const r2StartBtn = page.getByRole('button', { name: 'Write Round 2 →' });
  if (await r2StartBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
    await r2StartBtn.click();
    console.log('  Clicked "Write Round 2 →"');
  }

  // R2 write: fill button reveals textarea (same as R1)
  const fillBtn2 = page.getByRole('button', { name: 'Fill with a sample story' }).last();
  if (await fillBtn2.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false)) {
    console.log('  R2 fill button visible');
    await fillBtn2.click();
    await page.waitForTimeout(400);

    const r2area = page.locator('textarea[aria-label="Your round 2 story"]');
    await r2area.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    const done2 = page.getByRole('button', { name: "I'm done writing →" });
    await done2.waitFor({ state: 'visible', timeout: 5000 });
    await done2.click();
    console.log('  R2: done writing clicked');

    // Name R2
    const hl2 = page.locator('input[aria-label="Scenario headline"]');
    await hl2.waitFor({ state: 'visible', timeout: 10000 });
    const existing2 = await hl2.inputValue();
    if (!existing2) await hl2.fill('The year it stalled');
    await hl2.press('Enter');
    console.log('  R2: name submitted — waiting for compare card…');
    await page.waitForTimeout(10000);
  } else {
    console.log('  R2 textarea NOT visible!');
    await page.screenshot({ path: shot('r2-fail', 375) });
  }

  // Compare card
  const cmpCard = page.locator('.cmp-card');
  if (await cmpCard.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false)) {
    console.log('  Compare card visible!');
    await page.screenshot({ path: shot('compare-card', 375) });
    console.log('  ✓ compare-card-375 saved');

    // D phase: pick a line
    const items = page.locator('.cmp-item-btn');
    if (await items.first().isVisible({ timeout: 5000 }).catch(() => false)) {
      await items.first().click();
      await page.waitForTimeout(200);
      await page.locator('input[aria-label="What it says you care about"]').fill('time with people, real work').catch(() => {});
      await page.screenshot({ path: shot('D-pick', 375) });
      await page.getByRole('button', { name: 'Next →' }).last().click().catch(() => {});
      await page.waitForTimeout(500);

      // E phase: new goal
      const newGoalIn = page.locator('input[aria-label="Your rewritten goal"]');
      if (await newGoalIn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await newGoalIn.fill('Lead a team built on trust by investing in people first this year.');
        await page.screenshot({ path: shot('E-new-goal', 375) });
        await page.getByRole('button', { name: 'Save' }).last().click().catch(() => {});
        await page.waitForTimeout(1000);
        if (await page.locator('.gr-result').isVisible({ timeout: 5000 }).catch(() => false)) {
          await page.screenshot({ path: shot('goal-result', 375) });
          console.log('  ✓ goal-result-375 saved');
        }
      }
    }
  } else {
    console.log('  Compare card NOT visible');
    await page.screenshot({ path: shot('no-compare', 375) });
  }

  // Extract localStorage for 1280px run
  const mineKey  = `sm-mine-session-${sessId}-test`;
  const mine2Key = `sm-mine2-session-${sessId}-test`;
  const stored = await page.evaluate(({ mk, m2k }) => ({
    mine:  localStorage.getItem(mk),
    mine2: localStorage.getItem(m2k),
  }), { mk: mineKey, m2k: mine2Key });

  await ctx.close();
  return stored;
}

async function wideViewport(browser, sessId, stored) {
  console.log('\n--- Compare card at 1280px ---');
  // Navigate WITHOUT ?test=1, so Flow.js reads non-suffixed keys
  const mineKey  = `sm-mine-session-${sessId}`;
  const mine2Key = `sm-mine2-session-${sessId}`;

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // Inject localStorage before page loads
  await ctx.addInitScript(({ mk, mv, m2k, m2v }) => {
    if (mv)  localStorage.setItem(mk,  mv);
    if (m2v) localStorage.setItem(m2k, m2v);
  }, { mk: mineKey, mv: stored.mine, m2k: mine2Key, m2v: stored.mine2 });

  const page = await ctx.newPage();
  await page.goto(`${BASE}/s/${sessId}`);

  const cmpCard = page.locator('.cmp-card');
  if (await cmpCard.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false)) {
    await page.screenshot({ path: shot('compare-card', 1280) });
    console.log('  ✓ compare-card-1280 saved');

    const items = page.locator('.cmp-item-btn');
    if (await items.first().isVisible({ timeout: 3000 }).catch(() => false)) {
      await items.first().click();
      await page.waitForTimeout(200);
      await page.locator('input[aria-label="What it says you care about"]').fill('time with people, real work').catch(() => {});
      await page.screenshot({ path: shot('D-pick', 1280) });
      await page.getByRole('button', { name: 'Next →' }).last().click().catch(() => {});
      await page.waitForTimeout(500);

      const newGoalIn = page.locator('input[aria-label="Your rewritten goal"]');
      if (await newGoalIn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await newGoalIn.fill('Lead a team built on trust by investing in people first this year.');
        await page.screenshot({ path: shot('E-new-goal', 1280) });
        await page.getByRole('button', { name: 'Save' }).last().click().catch(() => {});
        await page.waitForTimeout(1000);
        if (await page.locator('.gr-result').isVisible({ timeout: 5000 }).catch(() => false)) {
          await page.screenshot({ path: shot('goal-result', 1280) });
          console.log('  ✓ goal-result-1280 saved');
        }
      }
    }
  } else {
    console.log('  Compare card not visible at 1280px');
    await page.screenshot({ path: shot('no-compare', 1280) });
  }

  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const sess = await getOrCreateSession(browser);

    // Phase 1: goal1 at both viewports
    await goal1Screenshot(browser, sess.id, 375);
    await goal1Screenshot(browser, sess.id, 1280);

    // Phase 2: full flow at 375px
    const stored = await fullFlow(browser, sess.id);
    console.log('\nmine stored:', stored.mine ? 'yes' : 'no', '| mine2 stored:', stored.mine2 ? 'yes' : 'no');

    // Phase 3: compare card at 1280px
    if (stored.mine2) {
      await wideViewport(browser, sess.id, stored);
    } else {
      console.log('No mine2 — skipping 1280px compare card');
    }

    console.log('\n=== Screenshots ===');
    fs.readdirSync(SHOTS).filter(f => f.endsWith('.png')).sort().forEach(f => console.log(' ', f));

  } finally {
    await browser.close();
  }
})().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
