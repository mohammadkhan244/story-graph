import pg from 'pg';
import crypto from 'crypto';
import { seed } from './seed';
import { seedV2 } from './seed-v2';

const SCHEMA = `
create table if not exists sessions (
  id text primary key,
  title text not null,
  prompt text not null,
  signals jsonb not null default '[]',
  minutes int not null default 10,
  is_default boolean not null default false,
  status text not null default 'open',
  ends_at timestamptz,
  axes jsonb,
  cands jsonb,
  quads jsonb,
  readout text,
  published boolean not null default false,
  label_mode text not null default 'anon',
  created_at timestamptz not null default now()
);
create table if not exists stories (
  id text primary key,
  session_id text not null references sessions(id) on delete cascade,
  name text not null default '',
  signal text not null default '',
  body text not null,
  x real, y real, ox real, oy real,
  xq text, yq text, xw text, yw text,
  moved boolean not null default false,
  source text not null default 'web',
  created_at timestamptz not null default now()
);
create index if not exists stories_session on stories(session_id);
alter table sessions add column if not exists kind text not null default 'session';
alter table sessions add column if not exists slug text;
alter table sessions add column if not exists big_question text not null default '';
alter table sessions add column if not exists instructions text not null default '';
alter table sessions add column if not exists year int;
alter table sessions add column if not exists sort int not null default 999;
alter table sessions add column if not exists hidden boolean not null default false;
alter table stories add column if not exists headline text not null default '';
create unique index if not exists sessions_slug on sessions(slug) where slug is not null;
update sessions set kind='open' where is_default=true and kind='session';
alter table sessions add column if not exists ask jsonb;
alter table sessions add column if not exists scene text not null default '';
alter table stories add column if not exists context text not null default '';
alter table stories add column if not exists shared boolean not null default false;
alter table stories add column if not exists ax real;
alter table stories add column if not exists ay real;
alter table stories add column if not exists stays boolean not null default false;
alter table stories add column if not exists token_hash text;
alter table sessions add column if not exists parent_id text;
alter table stories add column if not exists reading jsonb;
alter table stories add column if not exists is_test boolean not null default false;
alter table stories add column if not exists questions jsonb;
create table if not exists emails (
  id text primary key,
  story_id text not null references stories(id) on delete cascade,
  email text not null,
  follow_up boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists emails_story_email on emails(story_id, email);
alter table sessions add column if not exists paused_at timestamptz;
alter table sessions add column if not exists remaining_seconds int;
alter table stories add column if not exists arrow_effect text;
alter table stories add column if not exists show_public boolean not null default false;
alter table sessions add column if not exists featured boolean not null default false;
alter table sessions add column if not exists card_why text not null default '';
alter table sessions add column if not exists quadrants jsonb;
alter table sessions add column if not exists rounds jsonb;
alter table sessions add column if not exists current_round int not null default 1;
alter table sessions add column if not exists round2_at timestamptz;
alter table stories add column if not exists participant_id text;
alter table stories add column if not exists round int not null default 1;
alter table stories add column if not exists flip jsonb;
alter table sessions add column if not exists roles jsonb;
alter table stories add column if not exists role text;
alter table sessions add column if not exists goal_step boolean not null default false;
alter table stories add column if not exists goal text not null default '';
alter table stories add column if not exists picked_line text not null default '';
alter table stories add column if not exists care text not null default '';
alter table stories add column if not exists new_goal text not null default '';
alter table stories add column if not exists marked jsonb;
`;

function url() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

function pool() {
  const g = globalThis;
  if (!g.__smPool) {
    const u = url();
    if (!u) throw new Error('DATABASE_URL is not set');
    const local = /localhost|127\.0\.0\.1/.test(u);
    g.__smPool = new pg.Pool({ connectionString: u, ssl: local ? false : { rejectUnauthorized: false }, max: 3 });
  }
  return g.__smPool;
}

let ready = null;
function ensure() {
  if (!ready) {
    ready = (async () => {
      const p = pool();
      const client = await p.connect();
      try {
        await client.query('BEGIN');
        await client.query(SCHEMA);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
      await seed(p);
      await seedV2(p);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

export async function q(text, params) {
  await ensure();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await pool().query(text, params);
      return r.rows;
    } catch (e) {
      if (e.code === '40P01' && attempt < 2) continue;
      throw e;
    }
  }
}

export function newId(len = 8) {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) s += a[bytes[i] % a.length];
  return s;
}

/* Normalize stored signals to [{type, text}] regardless of how they were saved.
   Handles: plain strings, "Type: text" strings, {kind|label|type, body|text|content} objects. */
export function normalizeSignals(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((s) => {
    if (!s) return null;
    if (typeof s === 'string') {
      const t = s.trim();
      if (!t) return null;
      const m = /^([^:]{1,40}):\s+(.+)/.exec(t);
      return m ? { type: m[1].trim(), text: m[2].trim() } : { type: '', text: t };
    }
    if (typeof s === 'object') {
      const type = String(s.type || s.kind || s.label || '').trim();
      const text = String(s.text || s.body || s.content || '').trim();
      return text ? { type, text } : null;
    }
    return null;
  }).filter(Boolean);
}

/* Public shapes. Never expose more than these. */
export function publicSession(s) {
  return {
    id: s.id, title: s.title, prompt: s.prompt, signals: normalizeSignals(s.signals || []),
    minutes: s.minutes, isDefault: s.is_default, status: s.status,
    endsAt: s.ends_at, published: s.published,
    kind: s.kind || 'session', slug: s.slug || null,
    bigQuestion: s.big_question || '', instructions: s.instructions || '',
    year: s.year || null, sort: s.sort ?? 999, hidden: s.hidden || false,
    ask: s.ask || null, scene: s.scene || '',
    pausedAt: s.paused_at || null, remainingSeconds: s.remaining_seconds || null,
    rounds: s.rounds || null, currentRound: s.current_round || 1, round2At: s.round2_at || null,
    roles: Array.isArray(s.roles) ? s.roles : null,
    goalStep: s.goal_step || false,
  };
}

export function publicPoints(session, stories) {
  let n = 0;
  const useNames = session.is_default || session.kind === 'open';
  return stories
    .filter((s) => s.x != null && s.y != null)
    .map((s) => {
      n++;
      const submittedName = (s.name || '').trim();
      const label = s.via_session ? '' : (useNames || submittedName || session.label_mode === 'names')
        ? submittedName
        : 'Story ' + n;
      return {
        id: s.id, label, signal: s.signal,
        x: s.x, y: s.y, xq: s.xq, yq: s.yq, xw: s.xw, yw: s.yw,
        headline: s.headline || '',
        arrow: s.ax != null && s.ay != null ? { x: s.ax, y: s.ay } : null,
        stays: !!s.stays,
        source: s.source || 'web',
        body: s.shared ? s.body : null,
        context: s.shared ? (s.context || '') : null,
        participant_id: s.participant_id || null,
        round: s.round || 1,
        role: s.role || null,
      };
    });
}

export function mapFields(s) {
  return { axes: s.axes, quads: s.quads, readout: s.readout, quadrants: s.quadrants || null };
}

/* Edit tokens let a writer draw their own arrow later without an account. */
export function newToken() { return crypto.randomBytes(18).toString('base64url'); }
export function hashToken(t) { return crypto.createHash('sha256').update(String(t || '')).digest('hex'); }
