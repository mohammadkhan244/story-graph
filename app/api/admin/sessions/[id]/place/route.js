import { q } from '@/lib/db';
import { placeAll } from '@/lib/claude';
import { isAdmin, denied } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(_req, { params }) {
  if (!isAdmin()) return denied();

  const enc = new TextEncoder();
  const t0 = Date.now();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj) => controller.enqueue(enc.encode(JSON.stringify({ ms: Date.now() - t0, ...obj }) + '\n'));

      try {
        const s = (await q('select * from sessions where id=$1', [params.id]))[0];
        if (!s) {
          send({ error: 'Session not found', code: 'PL-01', step: 'Reading stories', detail: 'Session not found' });
          return;
        }

        if (!s.axes) {
          send({ error: 'No axes set', code: 'PL-01', step: 'Checking axes', detail: 'Pick two axes first' });
          return;
        }

        const stories = await q('select id, body from stories where session_id=$1 order by created_at', [s.id]);

        if (stories.length === 0) {
          send({ error: 'No stories yet', code: 'PL-02', step: 'Reading stories', detail: 'Add at least one story first' });
          return;
        }

        send({ step: `Reading ${stories.length} ${stories.length === 1 ? 'story' : 'stories'}` });
        send({ step: 'Asking Claude to place them' });

        let r;
        try {
          const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timed out after 60s')), 60000));
          r = await Promise.race([placeAll(s.prompt, s.axes, stories), timeout]);
        } catch (e) {
          console.error('PL-03', e.message.slice(0, 300), (e.reply || '').slice(0, 300));
          send({ error: 'Claude call failed', code: 'PL-03', step: 'Asking Claude to place them', detail: e.message.slice(0, 120) });
          return;
        }

        const scoreIds = new Set(Object.keys(r.scores || {}));
        const missing = stories.map((x) => String(x.id)).filter((id) => !scoreIds.has(id));
        if (missing.length > 0) {
          console.error('PL-04 missing ids:', missing.slice(0, 20).join(', '));
          send({
            error: `${missing.length} ${missing.length === 1 ? 'story' : 'stories'} not placed`,
            code: 'PL-04',
            step: 'Checking reply',
            detail: `Missing: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '...' : ''}`,
          });
          return;
        }

        const entries = Object.entries(r.scores);
        let saved = 0;
        try {
          for (const [id, sc] of entries) {
            await q('update stories set x=$2,y=$3,ox=$2,oy=$3,xq=$4,yq=$5,xw=$6,yw=$7,moved=false where id=$1', [id, sc.x, sc.y, sc.xq, sc.yq, sc.xw, sc.yw]);
            saved++;
            send({ step: `Saving positions (${saved} of ${entries.length})` });
          }
        } catch (e) {
          console.error('PL-05', e.message.slice(0, 300));
          send({ error: 'Failed to save positions', code: 'PL-05', step: `Saving positions (${saved} of ${entries.length})`, detail: e.message.slice(0, 120) });
          return;
        }

        send({ step: 'Updating quadrants' });
        await q('update sessions set quads=$2, readout=$3, quadrants=$4 where id=$1', [s.id, JSON.stringify(r.quads), r.readout, JSON.stringify(r.quadrants)]);

        send({ step: `Done: ${saved} of ${stories.length} placed`, placed: saved, total: stories.length });
      } catch (e) {
        console.error('PL unexpected:', e);
        send({ error: e.message, code: 'PL-00', step: 'Unknown', detail: e.message.slice(0, 120) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' } });
}
