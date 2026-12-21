import { q } from '@/lib/db';
import { proposeAxes, generateAxesForDecision } from '@/lib/claude';
import { isAdmin, denied } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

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
          send({ error: 'Session not found', code: 'AX-01', step: 'Reading stories', detail: 'Session not found' });
          return;
        }

        const stories = await q('select id, body from stories where session_id=$1 order by created_at', [s.id]);

        if (stories.length === 0) {
          send({ error: 'No stories yet', code: 'AX-01', step: 'Reading stories', detail: 'Add at least one story first' });
          return;
        }

        send({ step: `Reading ${stories.length} ${stories.length === 1 ? 'story' : 'stories'}` });
        send({ step: 'Asking Claude for axes' });

        let cands, pair;
        try {
          const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timed out after 60s')), 60000));
          if (stories.length >= 2) {
            ({ cands, pair } = await Promise.race([proposeAxes(s.prompt, stories), timeout]));
          } else {
            const axes = await Promise.race([generateAxesForDecision(s.prompt || s.title), timeout]);
            cands = axes.map((a) => ({ ...a, why: '' }));
            pair = [0, 1];
          }
        } catch (e) {
          console.error('AX-02', e.message.slice(0, 300), (e.reply || '').slice(0, 300));
          send({ error: 'Claude call failed', code: 'AX-02', step: 'Asking Claude for axes', detail: e.message.slice(0, 120) });
          return;
        }

        send({ step: 'Checking the reply' });

        if (!Array.isArray(cands) || cands.length === 0) {
          console.error('AX-03 cands invalid:', JSON.stringify(cands ?? null).slice(0, 300));
          send({ error: 'Reply not valid JSON', code: 'AX-03', step: 'Checking the reply', detail: 'Claude did not return valid axes' });
          return;
        }

        try {
          await q('update sessions set cands=$2 where id=$1', [s.id, JSON.stringify(cands)]);
        } catch (e) {
          console.error('AX-04', e.message.slice(0, 300));
          send({ error: 'Failed to save', code: 'AX-04', step: 'Saving', detail: e.message.slice(0, 120) });
          return;
        }

        send({ step: 'Done', cands, pair });
      } catch (e) {
        console.error('AX unexpected:', e);
        send({ error: e.message, code: 'AX-00', step: 'Unknown', detail: e.message.slice(0, 120) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' } });
}
