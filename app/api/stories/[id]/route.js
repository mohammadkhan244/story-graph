import { NextResponse } from 'next/server';
import { q, hashToken } from '@/lib/db';
import { fail } from '@/lib/auth';
import { compareRounds } from '@/lib/claude';

export const dynamic = 'force-dynamic';

const clamp = (v) => Math.max(-5, Math.min(5, Math.round((Number(v) || 0) * 10) / 10));

/* A writer sets (or clears) their own arrow, using the token they got on submit. */
export async function PATCH(req, { params }) {
  try {
    const b = await req.json().catch(() => ({}));
    if (!b.token) return NextResponse.json({ error: 'Missing token' }, { status: 401 });
    const t = (await q('select id from stories where id=$1 and token_hash=$2', [params.id, hashToken(b.token)]))[0];
    if (!t) return NextResponse.json({ error: 'Not your story' }, { status: 403 });
    if (b.stays !== undefined || b.arrow !== undefined) {
      if (b.stays) {
        await q('update stories set ax=null, ay=null, stays=true where id=$1', [params.id]);
      } else if (b.arrow && b.arrow.x != null && b.arrow.y != null) {
        await q('update stories set ax=$2, ay=$3, stays=false where id=$1', [params.id, clamp(b.arrow.x), clamp(b.arrow.y)]);
      } else {
        await q('update stories set ax=null, ay=null, stays=false where id=$1', [params.id]);
      }
    }
    if (typeof b.shared === 'boolean') {
      await q('update stories set shared=$2 where id=$1', [params.id, b.shared]);
    }
    if (typeof b.arrow_effect === 'string' && ['Yes', 'A little', 'No'].includes(b.arrow_effect)) {
      await q('update stories set arrow_effect=$2 where id=$1', [params.id, b.arrow_effect]);
    }
    if (typeof b.picked_line === 'string') {
      await q('update stories set picked_line=$2 where id=$1', [params.id, b.picked_line.trim().slice(0, 300)]);
    }
    if (typeof b.care === 'string') {
      await q('update stories set care=$2 where id=$1', [params.id, b.care.trim().slice(0, 80)]);
    }
    if (typeof b.new_goal === 'string') {
      await q('update stories set new_goal=$2 where id=$1', [params.id, b.new_goal.trim().slice(0, 200)]);
    }
    if (b.marked !== undefined) {
      if (!Array.isArray(b.marked)) return NextResponse.json({ error: 'marked must be an array' }, { status: 400 });
      if (b.marked.length > 8) return NextResponse.json({ error: 'Too many marked lines (max 8)' }, { status: 400 });
      const storyForMarks = (await q('select body from stories where id=$1', [params.id]))[0];
      if (!storyForMarks) return NextResponse.json({ error: 'Story not found' }, { status: 404 });
      for (const item of b.marked) {
        if (typeof item !== 'string') return NextResponse.json({ error: 'Each marked item must be a string' }, { status: 400 });
        if (item.length > 200) return NextResponse.json({ error: 'Marked lines must be 200 characters or fewer' }, { status: 400 });
        if (!storyForMarks.body.includes(item)) return NextResponse.json({ error: 'Marked line not found in story body' }, { status: 400 });
      }
      await q('update stories set marked=$2 where id=$1', [params.id, JSON.stringify(b.marked)]);
      const savedCheck = (await q('select marked from stories where id=$1', [params.id]))[0];
      console.log('[MARK-A] saved marked on story', params.id, ':', JSON.stringify(savedCheck?.marked));
    }
    if (b.retry_flip) {
      const story = (await q('select * from stories where id=$1 and token_hash=$2', [params.id, hashToken(b.token)]))[0];
      if (story && !story.flip && story.participant_id) {
        const r1 = await q('select body, marked from stories where session_id=$1 and participant_id=$2 and round=1 and id<>$3 limit 1',
          [story.session_id, story.participant_id, story.id]);
        if (r1.length > 0) {
          try {
            const sess = (await q('select rounds from sessions where id=$1', [story.session_id]))[0];
            const r1Label = sess?.rounds?.[0]?.label || 'Story 1';
            const r2Label = sess?.rounds?.[1]?.label || 'Story 2';
            const markedLines = Array.isArray(r1[0].marked) ? r1[0].marked : [];
            const flip = await compareRounds(r1[0].body, story.body, r1Label, r2Label, markedLines);
            if (!flip) {
              console.error('retry_flip: compareRounds returned null for story', params.id);
              return NextResponse.json({ ok: false, error: 'Could not compare stories. Try again later.', flip: null });
            }
            await q('update stories set flip=$2 where id=$1', [params.id, JSON.stringify(flip)]);
            return NextResponse.json({ ok: true, flip });
          } catch (e) { console.error('[CMP-02]', e.status, e.message || String(e), (e.reply || '').slice(0, 300)); return NextResponse.json({ ok: false, flip: null }); }
        }
      }
      return NextResponse.json({ ok: true, flip: story?.flip || null });
    }
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
