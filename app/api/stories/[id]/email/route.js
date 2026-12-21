import { NextResponse } from 'next/server';
import { q, newId, hashToken } from '@/lib/db';
import { fail } from '@/lib/auth';
import { Resend } from 'resend';
import { generateReading } from '@/lib/reading';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Per-process IP rate limiter: 10 sends per hour per IP
const ipLog = new Map();
function checkIp(ip) {
  const now = Date.now(), window = 3_600_000;
  const hits = (ipLog.get(ip) || []).filter((t) => now - t < window);
  if (hits.length >= 10) return false;
  hits.push(now);
  ipLog.set(ip, hits);
  return true;
}

function validEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim());
}

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getActiveQuestions(story) {
  const qs = story.questions;
  if (!qs || typeof qs !== 'object') return [];
  if (story.stays) return qs['stays'] || [];
  if (story.ax != null && story.ay != null) {
    const r = (v) => Math.round((Number(v) || 0) * 2) / 2;
    const key = `${r(story.ax)},${r(story.ay)}`;
    if (qs[key]) return qs[key];
  }
  const vals = Object.values(qs);
  return vals.length ? vals[0] : [];
}

function arrowDirection(story, axes) {
  if (story.stays) return 'You chose to stay';
  if (story.ax == null || story.ay == null) return '';
  const ax = (axes && axes.x) || {}, ay = (axes && axes.y) || {};
  const dx = story.ax - (story.x || 0), dy = story.ay - (story.y || 0);
  const isX = Math.abs(dx) >= Math.abs(dy);
  const a = isX ? ax : ay;
  const srcVal = isX ? story.x : story.y;
  const dstVal = isX ? story.ax : story.ay;
  const src = (srcVal || 0) < 0 ? a.low : a.high;
  const dst = dstVal < 0 ? a.low : a.high;
  const dotQx = (story.x || 0) < 0 ? -1 : 1, dotQy = (story.y || 0) < 0 ? -1 : 1;
  const arrQx = story.ax < 0 ? -1 : 1, arrQy = story.ay < 0 ? -1 : 1;
  const type = dotQx !== arrQx || dotQy !== arrQy ? 'cross'
    : Math.hypot(story.ax, story.ay) >= Math.hypot(story.x || 0, story.y || 0) ? 'deepen' : 'pullback';
  const label = { deepen: 'Deepen', pullback: 'Pull back', cross: 'Cross' }[type];
  const toward = src === dst ? `further toward "${dst}"` : `from "${src}" toward "${dst}"`;
  return `${label}: ${toward}`;
}

function escMd(text) {
  // Strip basic markdown markers for plain-email rendering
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

function buildCompareHtml(story, session) {
  const isTwoRound = !!(session.rounds && session.rounds.length > 0);
  if (!isTwoRound || !story.flip) return '';
  const f = typeof story.flip === 'string' ? JSON.parse(story.flip) : story.flip;
  const r1Label = session.rounds?.[0]?.label || 'Story 1';
  const r2Label = session.rounds?.[1]?.label || 'Story 2';
  const markedSurvived = f.marked_survived;
  const hasMarks = Array.isArray(markedSurvived) && markedSurvived.length > 0;
  const liStyle = 'margin:0 0 8px;font-size:14px;line-height:1.5;color:#0c1012;';
  let groupsHtml = '';
  if (hasMarks) {
    const kept = markedSurvived.filter((m) => m.survived);
    const gone = markedSurvived.filter((m) => !m.survived);
    const markedSet = new Set(markedSurvived.map((m) => m.line));
    const unmarkSurvived = (f.survived || []).filter((s) => !markedSet.has(s)).slice(0, 3);
    if (kept.length > 0) {
      groupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Marked and still there</p><ul style="margin:0 0 6px;padding-left:18px;">${kept.map((m) => `<li style="${liStyle}">${esc(m.line)}</li>`).join('')}</ul><p style="font-size:12px;color:#8a9098;margin:0 0 16px;font-style:italic;">These may be what you value.</p>`;
    }
    if (gone.length > 0) {
      groupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Marked, gone without the goal</p><ul style="margin:0 0 6px;padding-left:18px;">${gone.map((m) => `<li style="${liStyle}">${esc(m.line)}</li>`).join('')}</ul><p style="font-size:12px;color:#8a9098;margin:0 0 16px;font-style:italic;">These may be what you wanted from the goal.</p>`;
    }
    if (unmarkSurvived.length > 0) {
      groupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Showed up in both, not marked</p><ul style="margin:0 0 6px;padding-left:18px;">${unmarkSurvived.map((s) => `<li style="${liStyle}">${esc(s)}</li>`).join('')}</ul><p style="font-size:12px;color:#8a9098;margin:0;font-style:italic;">You didn't mark these. Do they matter?</p>`;
    }
  } else {
    const survived = (f.survived || []).slice(0, 4);
    const disappeared = (f.disappeared || []).slice(0, 3);
    const appeared = (f.appeared || []).slice(0, 3);
    if (!survived.length && !disappeared.length && !appeared.length) return '';
    if (survived.length > 0) {
      groupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Showed up in both</p><ul style="margin:0 0 16px;padding-left:18px;">${survived.map((s) => `<li style="${liStyle}">${esc(s)}</li>`).join('')}</ul>`;
    }
    if (disappeared.length > 0) {
      groupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Only in: ${esc(r1Label)}</p><ul style="margin:0 0 16px;padding-left:18px;">${disappeared.map((s) => `<li style="${liStyle}">${esc(s)}</li>`).join('')}</ul>`;
    }
    if (appeared.length > 0) {
      groupsHtml += `<p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 6px;font-family:Arial,sans-serif;">Only in: ${esc(r2Label)}</p><ul style="margin:0 0 0;padding-left:18px;">${appeared.map((s) => `<li style="${liStyle}">${esc(s)}</li>`).join('')}</ul>`;
    }
  }
  if (!groupsHtml) return '';
  return `<tr><td style="padding:28px 0;border-bottom:1px solid #e8e4da;">
  <p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 20px;font-family:Arial,sans-serif;">What stayed, what changed</p>
  ${groupsHtml}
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

  // a. Goal block: skip if new_goal is empty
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

function buildHtml(story, session, questions, baseUrl) {
  const axes = session.axes || {};
  const ax = axes.x || {}, ay = axes.y || {};
  const xPole = story.x != null ? ((story.x || 0) < 0 ? ax.low : ax.high) : null;
  const yPole = story.y != null ? ((story.y || 0) < 0 ? ay.low : ay.high) : null;
  const quadrant = [xPole, yPole].filter(Boolean).join(' + ');
  const xPoleDesc = story.x != null ? ((story.x || 0) < 0 ? ax.lowDesc : ax.highDesc) : null;
  const yPoleDesc = story.y != null ? ((story.y || 0) < 0 ? ay.lowDesc : ay.highDesc) : null;
  const direction = arrowDirection(story, axes);
  const bigQ = session.big_question || session.prompt || '';
  const storyUrl = session.slug
    ? `${baseUrl}/p/${session.slug}`
    : `${baseUrl}/s/${story.session_id}`;
  const mapUrl = `${baseUrl}/m/${story.session_id}`;

  const questionsHtml = questions.length
    ? `<ol style="margin:8px 0 0;padding-left:22px;">${questions.map((q) => `<li style="margin-bottom:10px;font-size:15px;line-height:1.65;color:#0c1012;">${esc(q)}</li>`).join('')}</ol>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(story.headline ? `Your story: ${story.headline} · ${session.title || ''}` : `Your story: ${session.title || 'Story Map'}`)}</title>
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
  <h1 style="font-family:'Gilda Display',Georgia,serif;font-size:32px;font-weight:400;line-height:1.15;margin:0;color:#0c1012;">${esc(story.headline || 'Your story')}</h1>
</td></tr>

<tr><td style="padding:28px 0;border-bottom:1px solid #e8e4da;">
  <p style="font-size:16px;line-height:1.8;margin:0;color:#0c1012;white-space:pre-wrap;">${esc(story.body || '')}</p>
</td></tr>

${quadrant ? `<tr><td style="padding:24px 0;border-bottom:1px solid #e8e4da;">
  <p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 8px;font-family:Arial,sans-serif;">Where you landed</p>
  <p style="font-size:20px;font-family:'Gilda Display',Georgia,serif;font-weight:400;margin:0 0 ${xPoleDesc || yPoleDesc ? '12px' : '0'};color:#0c1012;">${esc(quadrant)}</p>
  ${xPoleDesc ? `<p style="font-size:14px;color:#5a6068;margin:0 0 4px;line-height:1.55;">${esc(xPoleDesc)}</p>` : ''}
  ${yPoleDesc ? `<p style="font-size:14px;color:#5a6068;margin:0;line-height:1.55;">${esc(yPoleDesc)}</p>` : ''}
</td></tr>` : ''}

${direction ? `<tr><td style="padding:24px 0;border-bottom:1px solid #e8e4da;">
  <p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 8px;font-family:Arial,sans-serif;">Where you want to go</p>
  <p style="font-size:16px;margin:0;line-height:1.55;color:#0c1012;">${esc(direction)}</p>
</td></tr>` : ''}

${questionsHtml ? `<tr><td style="padding:24px 0;border-bottom:1px solid #e8e4da;">
  <p style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a9098;margin:0 0 4px;font-family:Arial,sans-serif;">Your questions</p>
  ${questionsHtml}
</td></tr>` : ''}

${buildReadingHtml(story.reading && story.reading.raw)}

${buildCompareHtml(story, session)}

<tr><td style="padding:28px 0;border-bottom:1px solid #e8e4da;">
  <a href="${esc(mapUrl)}" style="display:inline-block;padding:13px 28px;background:#a72f39;color:#fffdf6;text-decoration:none;font-size:15px;font-family:Arial,sans-serif;font-weight:700;border-radius:8px;letter-spacing:0.01em;">See your story on the map →</a>
</td></tr>

<tr><td style="padding:24px 0;border-bottom:1px solid #e8e4da;">
  <a href="https://engineering-workshops.themohammadkhan.com/?utm_source=story-map" style="display:inline-block;padding:11px 24px;background:transparent;color:#3a4a40;text-decoration:none;font-size:14px;font-family:Arial,sans-serif;font-weight:600;border-radius:8px;border:1.5px solid #79998b;letter-spacing:0.01em;">Facing this decision as a team? Run it in a workshop →</a>
</td></tr>

<tr><td style="padding:24px 0;border-bottom:1px solid #e8e4da;">
  <a href="https://fictioneering-newsletter.themohammadkhan.com/subscribe?utm_source=story-map-email" style="display:inline-block;padding:11px 24px;background:transparent;color:#3a4a40;text-decoration:none;font-size:14px;font-family:Arial,sans-serif;font-weight:600;border-radius:8px;border:1.5px solid #8d9d9d;letter-spacing:0.01em;">Subscribe to Fictioneering →</a>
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

export async function POST(req, { params }) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const b = await req.json().catch(() => ({}));

    // Honeypot
    if (b.website) return NextResponse.json({ ok: true });

    // Token
    if (!b.token) return NextResponse.json({ error: 'Missing token' }, { status: 401 });

    // Email
    const email = String(b.email || '').trim().toLowerCase();
    if (!validEmail(email)) return NextResponse.json({ error: 'Invalid email' }, { status: 400 });

    // IP rate limit
    if (!checkIp(ip)) return NextResponse.json({ error: 'Too many requests. Try again later.' }, { status: 429 });

    // Load story + session
    const story = (await q('select * from stories where id=$1', [params.id]))[0];
    if (!story) return NextResponse.json({ error: 'Story not found' }, { status: 404 });
    if (hashToken(b.token) !== story.token_hash) {
      return NextResponse.json({ error: 'Not your story' }, { status: 403 });
    }
    const session = (await q('select * from sessions where id=$1', [story.session_id]))[0] || {};

    // Story send limit: 3 unique emails max; re-send to same address always allowed
    const existing = (await q('select id from emails where story_id=$1 and email=$2', [params.id, email]))[0];
    if (!existing) {
      const sendCount = parseInt(
        (await q('select count(*) as c from emails where story_id=$1', [params.id]))[0].c,
        10,
      );
      if (sendCount >= 3) {
        return NextResponse.json({ error: 'This story has reached its email limit.' }, { status: 429 });
      }
    }

    const followUp = !!b.follow_up;

    // Upsert — new row or update follow_up on re-send
    await q(
      `insert into emails (id, story_id, email, follow_up, created_at)
       values ($1, $2, $3, $4, now())
       on conflict (story_id, email) do update set follow_up = excluded.follow_up`,
      [newId(), params.id, email, followUp],
    );

    // Use client-provided reading when available; otherwise check DB, then generate
    let emailStory = story;
    if (b.readingRaw && typeof b.readingRaw === 'string' && b.readingRaw.length > 100) {
      emailStory = { ...story, reading: { raw: b.readingRaw } };
      // Persist to DB if nothing cached yet — keeps on-site in sync with email
      if (!story.reading) {
        await q('update stories set reading=$1 where id=$2', [JSON.stringify({ raw: b.readingRaw }), story.id]).catch(() => {});
      }
    } else if (!story.reading && story.body) {
      try {
        const reading = await generateReading(story, session);
        if (reading) emailStory = { ...story, reading };
      } catch (e) {
        console.warn('Reading generation for email failed:', e.message);
      }
    }

    // Load partner story for two-round sessions
    let partnerStory = null;
    const isTwoRoundEmail = !!(session.rounds && session.rounds.length > 0 && story.participant_id);
    if (isTwoRoundEmail) {
      const pRows = await q(
        'select * from stories where session_id=$1 and participant_id=$2 and id<>$3 limit 1',
        [story.session_id, story.participant_id, story.id],
      );
      partnerStory = pRows[0] || null;
    }

    // Build and send email
    const _configured = process.env.NEXT_PUBLIC_BASE_URL || '';
    const baseUrl = (_configured && !_configured.includes('localhost'))
      ? _configured
      : process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : process.env.VERCEL_URL
          ? `https://${process.env.VERCEL_URL}`
          : 'https://story-map.themohammadkhan.com';
    const questions = getActiveQuestions(emailStory);
    const html = (isTwoRoundEmail && partnerStory)
      ? buildHtmlTwoRound(emailStory, partnerStory, session, baseUrl)
      : buildHtml(emailStory, session, questions, baseUrl);
    const headline = story.headline || '';
    const subject = headline
      ? `Your story: ${headline} · ${session.title || 'Story Map'}`
      : `Your story: ${session.title || 'Story Map'}`;

    if (process.env.MOCK_CLAUDE === '1') {
      console.log('\n--- MOCK EMAIL ---');
      console.log('To:', email);
      console.log('Subject:', subject);
      console.log(html.slice(0, 1000), '\n...(truncated)\n');
      console.log('--- END MOCK EMAIL ---\n');
    } else if (process.env.RESEND_API_KEY) {
      const resend = new Resend(process.env.RESEND_API_KEY.replace(/^﻿/, ''));
      const from = process.env.EMAIL_FROM || 'Story Map <stories@story-map.themohammadkhan.com>';
      const { error } = await resend.emails.send({ from, to: email, subject, html });
      if (error) {
        const msg = error.message || JSON.stringify(error);
        console.error('Resend error:', msg);
        return NextResponse.json({ error: `Resend: ${msg}` }, { status: 500 });
      }
    } else {
      return NextResponse.json({ error: 'Email sending is not configured.' }, { status: 500 });
    }

    // Make CRM webhook — fire and forget, skip for test stories
    if (!story.is_test && process.env.MAKE_WEBHOOK_URL) {
      const ax = (session.axes && session.axes.x) || {};
      const ay = (session.axes && session.axes.y) || {};
      const xPole = story.x != null ? (story.x < 0 ? ax.low : ax.high) || '' : '';
      const yPole = story.y != null ? (story.y < 0 ? ay.low : ay.high) || '' : '';
      const quadrant = [xPole, yPole].filter(Boolean).join(' + ');
      const direction = arrowDirection(story, session.axes);
      const webhookMapUrl = `${baseUrl}/m/${story.session_id}`;
      const bigQ = session.big_question || session.prompt || '';
      const source = session.kind === 'session' ? 'session' : 'card';
      const payload = {
        name: (story.name || '').trim() || email,
        email,
        follow_up: followUp,
        status: 'To contact',
        known: 'Cold - 0 prior contact',
        intro_via: 'Story Map',
        source,
        notes: `${session.title || ''} | ${bigQ} | ${story.headline || ''} | Landed: ${quadrant} | Wants: ${direction || 'no direction'} | ${webhookMapUrl}`,
        created_at: new Date().toISOString(),
      };
      const headers = { 'Content-Type': 'application/json' };
      if (process.env.MAKE_WEBHOOK_SECRET) headers['X-Story-Map-Secret'] = process.env.MAKE_WEBHOOK_SECRET;
      fetch(process.env.MAKE_WEBHOOK_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      }).catch((e) => console.error('Make webhook failed:', e.message));
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
