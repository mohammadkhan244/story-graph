import { redirect } from 'next/navigation';
import { q } from '@/lib/db';
import Flow from '@/components/Flow';

export const dynamic = 'force-dynamic';

export default async function Page({ params }) {
  let sess;
  try {
    const rows = await q('select id, kind from sessions where slug=$1 limit 1', [params.slug]);
    sess = rows[0];
  } catch {}
  if (!sess) {
    try {
      const rows = await q('select id, kind from sessions where id=$1 limit 1', [params.slug]);
      sess = rows[0];
    } catch {}
  }
  if (sess?.kind === 'session') redirect(`/s/${sess.id}`);
  return <Flow mode="prompt" id={params.slug} />;
}
