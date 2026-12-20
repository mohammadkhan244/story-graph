const { chromium } = require('@playwright/test');
const path = require('path');

const SHOTS_DIR = path.join(__dirname, '..', 'screenshots');
const BASE = 'http://localhost:3000';

// R1 story from two-round session uxvfewad, participant ce0gyhsc8kl3
const MOCK_MINE = {
  story: {
    id: '9dgdgc3vz5ub',
    body: 'One of the goals was more of a value focus. I wanted to have more joy in what I do. By the end, now it\'s easier to write online and publish content because I\'m looking for and following what brings me joy. I don\'t dread writing linkedin posts or even substack notes. it comes out effortlessly. And that\'s been bleeding into other areas of life. At work people say they don\'t notice me feeling sad or tired even after deployments. I\'m the only one that doesn\'t look like that wants to kill themselves. They say I\'m calm and calming presence and that spreads to others.',
    name: '',
    headline: 'Joy',
    shared: false,
    round: 1,
    participant_id: 'ce0gyhsc8kl3',
  },
  token: 'fake-screenshot-token',
};

async function takeShot(page, name) {
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`), fullPage: false });
  console.log('saved', name);
}

(async () => {
  const browser = await chromium.launch();

  for (const width of [375, 1280]) {
    const ctx = await browser.newContext({
      viewport: { width, height: width === 375 ? 812 : 900 },
    });
    const page = await ctx.newPage();

    // addInitScript runs before every page load, including the first
    await page.addInitScript((mineData) => {
      localStorage.setItem('sm-mine-session-uxvfewad', JSON.stringify(mineData));
      localStorage.setItem('sm_pid_uxvfewad', 'ce0gyhsc8kl3');
      localStorage.removeItem('sm-mine2-session-uxvfewad');
      localStorage.removeItem('sm-marks-session-uxvfewad');
      localStorage.removeItem('sm-draft-r2-session-uxvfewad');
    }, MOCK_MINE);

    // Navigate — the init script runs before React hydrates
    await page.goto(`${BASE}/s/uxvfewad`, { waitUntil: 'networkidle', timeout: 20000 });

    // Wait for mark step to appear
    await page.waitForSelector('h3', { timeout: 10000 });
    await page.waitForTimeout(500);

    await takeShot(page, `mark-step-${width}`);

    // Click a couple of rows to show selection state
    const rows = page.locator('button.mark-row');
    const count = await rows.count();
    if (count >= 2) {
      await rows.nth(0).click();
      await rows.nth(2).click();
      await page.waitForTimeout(300);
      await takeShot(page, `mark-step-selected-${width}`);
    }

    await ctx.close();
  }

  await browser.close();
  console.log('Done');
})().catch((e) => { console.error(e.message); process.exit(1); });
