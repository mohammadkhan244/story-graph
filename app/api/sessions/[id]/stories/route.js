import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { q } from '@/lib/db';
import { fail, isAdmin } from '@/lib/auth';
import { readStory, invalid, saveAndPlace, sessionMap } from '@/lib/submit';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const GRACE_DEFAULT_MS = 2 * 60 * 1000;
const GRACE_STARTED_MS = 15 * 60 * 1000;

export async function POST(req, { params }) {
  try {
    const b = await req.json().catch(() => ({}));
    if (b.website) return NextResponse.json({ ok: true }); // honeypot
    const st = readStory(b);
    const bad = invalid(st);
    if (bad) return NextResponse.json({ error: bad }, { status: 400 });
    const s = (await q('select * from sessions where id=$1', [params.id]))[0];
    if (!s) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

    const isTest = cookies().get('sm_test')?.value === '1' && isAdmin();

    // Two-round gate: once current_round=2, only R1 submissions within 2-min grace are accepted
    if (!isTest && (s.current_round || 1) === 2 && st.round === 1) {
      const r2Ms = s.round2_at ? Date.now() - new Date(s.round2_at).getTime() : Infinity;
      if (r2Ms > 120000) return NextResponse.json({ error: 'Round 1 is closed.' }, { status: 403 });
    }

    const isPaused = !!s.paused_at;
    const startedBeforeEnd = typeof b.started_at === 'number' && s.ends_at && b.started_at < new Date(s.ends_at).getTime();
    const grace = startedBeforeEnd ? GRACE_STARTED_MS : GRACE_DEFAULT_MS;
    const late = !isPaused && s.ends_at && Date.now() > new Date(s.ends_at).getTime() + grace;
    if (!isTest && (s.status !== 'open' || late)) return NextResponse.json({ error: 'This session is closed.' }, { status: 403 });
    const { story, token, warning } = await saveAndPlace(s, { ...st, isTest });
    const map = isTest || s.is_default || s.published || s.kind === 'visitor' ? await sessionMap(s, false) : null;
    return NextResponse.json({ story, token, map, warning });
  } catch (e) { return fail(e); }
}
