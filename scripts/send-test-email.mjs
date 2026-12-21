/**
 * Builds a two-round email HTML from mock data, screenshots it, and sends
 * via Resend to the admin address.
 *
 * Usage: node scripts/send-test-email.mjs
 * No dev server required — reads RESEND_API_KEY directly from .env.local.
 */

import { chromium } from 'playwright';
import { Resend } from 'resend';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(ROOT, 'screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

// Load .env.local
const envContent = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
function envVar(name) {
  const m = envContent.match(new RegExp(`^${name}="?([^"\\n]+)"?`, 'm'));
  return m ? m[1].trim() : '';
}
const RESEND_API_KEY = envVar('RESEND_API_KEY').replace(/^﻿/, '');
const BASE_URL = 'https://story-map.themohammadkhan.com';
const ADMIN_EMAIL = 'mohammadukhan135@gmail.com';

// ---- inline helpers (same logic as app/api/stories/[id]/email/route.js) ----

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escMd(text) {
  return esc(text)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

function firstTwoSentences(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  let count = 0;
  for (let i = 0; i < t.length; i++) {
    if (/[.!?]/.test(t[i])) { count++; if (count === 2) return t.slice(0, i + 1).trim(); }
  }
  return t.length > 240 ? t.slice(0, 240).trim() + '…' : t;
}

function buildReadingHtml(raw) {
  if (!raw || typeof raw !== 'string') return '';
  raw = raw.replace(/—/g, ',');
  const chunks = ('## ' + raw.replace(/^\s*## /, '')).split(/\n(?=## )/);
  const sections = chunks.map((chunk) => {
    const nl = chunk.indexOf('\n');
    const header = (nl === -1 ? chunk : chunk.slice(0, nl)).replace(/^## /, '').trim();
    const body = nl === -1 ? '' : chunk.slice(nl + 1).trim();
    return { header, body };
  }).filter((s) => s.header && s.body.trim());
  if (!sections.length) return '';
  return `<tr><td style="padding:28px 0;border-bottom:1px solid #e8e4da;">
  <p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 20px;font-family:Arial,sans-serif;">Your reading</p>
  ${sections.map(({ header, body }) => `
  <p style="font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#5a6068;margin:0 0 6px;font-family:Arial,sans-serif;">${esc(header)}</p>
  ${body.split(/\n{2,}/).map((para) => `<p style="font-size:15px;line-height:1.7;color:#0c1012;margin:0 0 12px;">${escMd(para.trim().replace(/\n/g, ' '))}</p>`).join('')}
  `).join('<hr style="border:none;border-top:1px solid #e8e4da;margin:16px 0;">')}
</td></tr>`;
}

function buildHtmlTwoRound(emailStory, partnerStory, session, baseUrl) {
  const r1 = (emailStory.round || 1) === 1 ? emailStory : partnerStory;
  const r2 = (emailStory.round || 1) === 2 ? emailStory : partnerStory;
  const bigQ = session.big_question || session.prompt || '';
  const mapUrl = `${baseUrl}/m/${emailStory.session_id}`;
  const r1Label = session.rounds?.[0]?.label || 'Story 1';
  const r2Label = session.rounds?.[1]?.label || 'Story 2';
  const liStyle = 'margin:0 0 8px;font-size:14px;line-height:1.5;color:#0c1012;';

  // a. Goal block
  const goal = (r1 && r1.goal) || '';
  const new_goal = (r2 && r2.new_goal) || (r1 && r1.new_goal) || '';
  const goalHtml = (goal && new_goal) ? `<tr><td style="padding:28px 0;border-bottom:1px solid #e8e4da;">
  <p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 20px;font-family:Arial,sans-serif;">Your goal</p>
  <p style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#5a6068;margin:0 0 4px;font-family:Arial,sans-serif;">You started with</p>
  <p style="font-size:16px;line-height:1.65;color:#0c1012;margin:0 0 20px;">${esc(goal)}</p>
  <p style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#5a6068;margin:0 0 4px;font-family:Arial,sans-serif;">Now</p>
  <p style="font-size:16px;line-height:1.65;color:#0c1012;margin:0;">${esc(new_goal)}</p>
</td></tr>` : '';

  // b. Comparison block
  const flipRaw = r2 && r2.flip;
  const flipData = flipRaw ? (typeof flipRaw === 'string' ? JSON.parse(flipRaw) : flipRaw) : null;
  const picked_line = (r1 && r1.picked_line) || (r2 && r2.picked_line) || '';
  const care = (r1 && r1.care) || (r2 && r2.care) || '';

  let compGroupsHtml = '';
  if (flipData) {
    const markedSurvived = flipData.marked_survived;
    const hasMarks = Array.isArray(markedSurvived) && markedSurvived.length > 0;
    if (hasMarks) {
      const kept = markedSurvived.filter((m) => m.survived);
      const gone = markedSurvived.filter((m) => !m.survived);
      const markedSet = new Set(markedSurvived.map((m) => m.line));
      const unmarkSurvived = (flipData.survived || []).filter((s) => !markedSet.has(s)).slice(0, 3);
      if (kept.length > 0) compGroupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Marked and still there</p><ul style="margin:0 0 6px;padding-left:18px;">${kept.map((m) => `<li style="${liStyle}">${esc(m.line)}</li>`).join('')}</ul><p style="font-size:12px;color:#8a9098;margin:0 0 16px;font-style:italic;">These may be what you value.</p>`;
      if (gone.length > 0) compGroupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Marked, gone without the goal</p><ul style="margin:0 0 6px;padding-left:18px;">${gone.map((m) => `<li style="${liStyle}">${esc(m.line)}</li>`).join('')}</ul><p style="font-size:12px;color:#8a9098;margin:0 0 16px;font-style:italic;">These may be what you wanted from the goal.</p>`;
      if (unmarkSurvived.length > 0) compGroupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Showed up in both, not marked</p><ul style="margin:0 0 6px;padding-left:18px;">${unmarkSurvived.map((s) => `<li style="${liStyle}">${esc(s)}</li>`).join('')}</ul><p style="font-size:12px;color:#8a9098;margin:0;font-style:italic;">You didn't mark these. Do they matter?</p>`;
    } else {
      const survived = (flipData.survived || []).slice(0, 4);
      const disappeared = (flipData.disappeared || []).slice(0, 3);
      const appeared = (flipData.appeared || []).slice(0, 3);
      if (survived.length > 0) compGroupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Showed up in both</p><ul style="margin:0 0 16px;padding-left:18px;">${survived.map((s) => `<li style="${liStyle}">${esc(s)}</li>`).join('')}</ul>`;
      if (disappeared.length > 0) compGroupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Only in: ${esc(r1Label)}</p><ul style="margin:0 0 16px;padding-left:18px;">${disappeared.map((s) => `<li style="${liStyle}">${esc(s)}</li>`).join('')}</ul>`;
      if (appeared.length > 0) compGroupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Only in: ${esc(r2Label)}</p><ul style="margin:0 0 0;padding-left:18px;">${appeared.map((s) => `<li style="${liStyle}">${esc(s)}</li>`).join('')}</ul>`;
    }
  }
  const pickedHtml = picked_line ? `<div style="margin-top:${compGroupsHtml ? '20px;padding-top:20px;border-top:1px solid #e8e4da;' : '0;'}">\n  <p style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#5a6068;margin:0 0 4px;font-family:Arial,sans-serif;">You picked</p>\n  <p style="font-size:15px;line-height:1.65;color:#0c1012;margin:0 0 ${care ? '8px' : '0'};">${esc(picked_line)}</p>\n  ${care ? `<p style="font-size:14px;color:#5a6068;margin:0;line-height:1.55;">What you care about: ${esc(care)}</p>` : ''}\n</div>` : '';
  const compareHtml = (compGroupsHtml || pickedHtml) ? `<tr><td style="padding:28px 0;border-bottom:1px solid #e8e4da;">
  <p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 20px;font-family:Arial,sans-serif;">What showed up in both stories</p>
  ${compGroupsHtml}${pickedHtml}
</td></tr>` : '';

  // c. Story snippets
  const snippets = [[r1Label, r1], [r2Label, r2]].filter(([, st]) => st).map(([label, st]) => `<div style="margin-bottom:24px;">
  <p style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#5a6068;margin:0 0 4px;font-family:Arial,sans-serif;">${esc(label)}</p>
  ${st.headline ? `<p style="font-size:16px;font-family:'Gilda Display',Georgia,serif;font-weight:400;margin:0 0 8px;color:#0c1012;font-style:italic;">"${esc(st.headline)}"</p>` : ''}
  <p style="font-size:14px;line-height:1.65;color:#0c1012;margin:0 0 8px;">${esc(firstTwoSentences(st.body))}</p>
  <a href="${esc(mapUrl)}" style="font-size:13px;color:#a72f39;text-decoration:none;font-family:Arial,sans-serif;">Read the full story on the map &rarr;</a>
</div>`).join('');
  const snippetsHtml = `<tr><td style="padding:28px 0;border-bottom:1px solid #e8e4da;">${snippets}</td></tr>`;

  // d. Reading
  const readingHtml = buildReadingHtml(emailStory.reading && emailStory.reading.raw);
  const headline = emailStory.headline || '';
  const title = esc(headline ? `Your story: ${headline} · ${session.title || 'Story Map'}` : `Your story: ${session.title || 'Story Map'}`);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
@media only screen and (max-width:620px){
  td.em-outer{padding-left:12px!important;padding-right:12px!important;padding-top:32px!important;}
}
</style>
</head>
<body style="margin:0;padding:0;background:#fffdf6;font-family:Georgia,serif;color:#0c1012;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fffdf6">
<tr><td class="em-outer" align="center" style="padding:48px 16px 64px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">

<tr><td style="padding-bottom:28px;border-bottom:1px solid #e8e4da;">
  ${bigQ ? `<p style="font-size:12px;color:#8a9098;margin:0 0 12px;text-transform:uppercase;letter-spacing:.08em;font-family:Arial,sans-serif;">${esc(bigQ)}</p>` : ''}
  <h1 style="font-family:'Gilda Display',Georgia,serif;font-size:32px;font-weight:400;line-height:1.15;margin:0;color:#0c1012;">${esc(headline || session.title || 'Your stories')}</h1>
</td></tr>

${goalHtml}
${compareHtml}
${snippetsHtml}
${readingHtml}

<tr><td style="padding:28px 0;border-bottom:1px solid #e8e4da;">
  <a href="${esc(mapUrl)}" style="display:inline-block;padding:13px 28px;background:#a72f39;color:#fffdf6;text-decoration:none;font-size:15px;font-family:Arial,sans-serif;font-weight:700;border-radius:8px;letter-spacing:0.01em;">See your story on the map &rarr;</a>
</td></tr>

<tr><td style="padding:24px 0;border-bottom:1px solid #e8e4da;">
  <a href="https://engineering-workshops.themohammadkhan.com/?utm_source=story-map" style="display:inline-block;padding:11px 24px;background:transparent;color:#3a4a40;text-decoration:none;font-size:14px;font-family:Arial,sans-serif;font-weight:600;border-radius:8px;border:1.5px solid #79998b;letter-spacing:0.01em;">Facing this decision as a team? Run it in a workshop &rarr;</a>
</td></tr>

<tr><td style="padding:24px 0;border-bottom:1px solid #e8e4da;">
  <a href="https://fictioneering-newsletter.themohammadkhan.com/subscribe?utm_source=story-map-email" style="display:inline-block;padding:11px 24px;background:transparent;color:#3a4a40;text-decoration:none;font-size:14px;font-family:Arial,sans-serif;font-weight:600;border-radius:8px;border:1.5px solid #8d9d9d;letter-spacing:0.01em;">Subscribe to Fictioneering &rarr;</a>
  <p style="font-size:12px;color:#8a9098;margin:8px 0 0;font-family:Arial,sans-serif;">Weekly essays on using fiction to make real decisions.</p>
</td></tr>

<tr><td style="padding:28px 0 0;">
  <p style="font-size:12px;color:#8a9098;margin:0;font-family:Arial,sans-serif;">Story Map by Mohammad Khan &middot; <a href="https://story-map.themohammadkhan.com" style="color:#a72f39;text-decoration:none;">story-map.themohammadkhan.com</a></p>
</td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
}

// ---- mock data ----

const session = {
  id: 'test-session-01',
  title: 'Test Two-Round Session',
  big_question: 'Should I take the leap?',
  rounds: [
    { label: 'If I hit my goal', prompt: 'Write the story of a year where you shipped it.' },
    { label: 'If I miss my goal', prompt: 'Write the story of a year where it slipped past.' },
  ],
};

const r1Story = {
  id: 'test-r1',
  session_id: 'test-session-01',
  round: 1,
  participant_id: 'test-pid-123',
  headline: 'The year I finally shipped',
  body: 'We worked hard and kept the focus. The team held together even when the deadline moved twice. I stayed grounded and made clear calls under pressure. In the end, the product went live and the response surprised us all.',
  goal: 'Ship the new platform by Q4 without burning out the team',
  picked_line: 'The team held together even when the deadline moved twice',
  care: 'resilience and not leaving people behind',
  x: 1.5, y: 1.0,
};

const r2Story = {
  id: 'test-r2',
  session_id: 'test-session-01',
  round: 2,
  participant_id: 'test-pid-123',
  headline: 'The year the goal slipped past us',
  body: 'The deadline came and went. The team was tired but still showing up. I found myself making decisions I didn\'t love, but we adapted. Something quieter opened up, a different way of building that I hadn\'t expected to value.',
  new_goal: 'Focus on sustainable pace over heroic sprints',
  flip: {
    survived: ['The team held together even when the deadline moved twice', 'I stayed grounded'],
    disappeared: ['The product went live', 'the response surprised us all'],
    appeared: ['a different way of building', 'adapted to what was actually there'],
    marked_survived: [
      { line: 'The team held together even when the deadline moved twice', survived: true },
      { line: 'I stayed grounded and made clear calls under pressure', survived: false },
    ],
  },
  x: -0.5, y: 0.5,
};

const emailStory = {
  ...r2Story,
  reading: {
    raw: `## PART 1: THE WORLDVIEW UNDERNEATH\nThis story assumes that visible progress and real progress are the same thing, and that the right process always produces the right result.\n\n## PART 2: THE FORK IN THE ROAD\nThe writer could follow the visible signs of success, or trust the quieter evidence of what actually held in both versions of the year.\n\n## PART 3: THE INVITATION\nWhat would it mean to treat the team holding together as the real win, regardless of whether the deadline was hit?`,
  },
};

// ---- build HTML ----

console.log('Building two-round email HTML...');
const html = buildHtmlTwoRound(emailStory, r1Story, session, BASE_URL);

const htmlPath = path.join(SHOT_DIR, 'test-email.html');
fs.writeFileSync(htmlPath, html);
console.log('Saved:', htmlPath);

// ---- screenshot ----

console.log('Launching browser for screenshot...');
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setViewportSize({ width: 650, height: 900 });
await page.goto('file://' + htmlPath.replace(/\\/g, '/'));
await page.waitForTimeout(500);
const shotPath = path.join(SHOT_DIR, 'test-email.png');
await page.screenshot({ path: shotPath, fullPage: true });
await browser.close();
console.log('Screenshot saved:', shotPath);

// ---- also screenshot at 375px (mobile) ----

const browser2 = await chromium.launch();
const page2 = await browser2.newPage();
await page2.setViewportSize({ width: 375, height: 812 });
await page2.goto('file://' + htmlPath.replace(/\\/g, '/'));
await page2.waitForTimeout(300);
const shotMobilePath = path.join(SHOT_DIR, 'test-email-375.png');
await page2.screenshot({ path: shotMobilePath, fullPage: true });
await browser2.close();
console.log('Mobile screenshot saved:', shotMobilePath);

// ---- send via Resend ----

if (!RESEND_API_KEY) {
  console.error('No RESEND_API_KEY found in .env.local — skipping send');
  process.exit(0);
}

console.log('Sending via Resend to', ADMIN_EMAIL, '...');
const resend = new Resend(RESEND_API_KEY);
const { data, error } = await resend.emails.send({
  from: 'Story Map <stories@story-map.themohammadkhan.com>',
  to: ADMIN_EMAIL,
  subject: 'Your story: The year the goal slipped past us · Test Two-Round Session',
  html,
});

if (error) {
  console.error('Resend error:', error);
  process.exit(1);
}
console.log('Email sent! id:', data?.id);
