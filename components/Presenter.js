'use client';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import StoryMap from './StoryMap';
import BrandBar from './BrandBar';
import { questions } from '@/lib/questions';
import { DEFAULT_ROLES } from '@/lib/cards';

/* The screen you share in the room. Dots arrive live; you reveal them, then let the map drive the talk. */
function CopyButton({ text, label, className = 'ghost' }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className={className}
      style={copied ? { background: '#afbeb1', color: '#0c1012', borderColor: '#afbeb1' } : {}}
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }).catch(() => {});
      }}>
      {copied ? 'Copied' : label}
    </button>
  );
}

const DISCUSS = [
  'Where did you land? Does it surprise you?',
  'Why is the group gathered here?',
  "Who is the outlier, and what do they see that the rest of us don't?",
  "What's in the empty corner? Why did nobody write it?",
  'Look at your arrow. What needs to happen first?',
  'What have you seen in your own life that put your dot there?',
];
const pad = (n) => (n < 10 ? '0' + n : '' + n);
const mmss = (ms) => { const s = Math.ceil(Math.max(0, ms) / 1000); return pad(Math.floor(s / 60)) + ':' + pad(s % 60); };

async function api(path, method = 'GET', body) {
  const r = await fetch(path, { method, cache: 'no-store', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Request failed'); e.status = r.status; throw e; }
  return j;
}

export default function Presenter({ id }) {
  const [auth, setAuth] = useState(null);
  const [d, setD] = useState(null);
  const [qr, setQr] = useState('');
  const [shown, setShown] = useState(false);
  const [names, setNames] = useState(true);
  const [arrows, setArrows] = useState(true);
  const [earlier, setEarlier] = useState(true);
  const [showTestStories, setShowTestStories] = useState(false);
  const [testPts, setTestPts] = useState([]);
  const [qi, setQi] = useState(0);
  const [sel, setSel] = useState(null);
  const [drawFor, setDrawFor] = useState(null);
  const [whatIfArrow, setWhatIfArrow] = useState(null);
  const [whatIfDrawing, setWhatIfDrawing] = useState(false);
  const [wiQsData, setWiQsData] = useState(null);
  const [wiQsLoading, setWiQsLoading] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [mins, setMins] = useState(10);
  const [msg, setMsg] = useState('');
  const [roundFilter, setRoundFilter] = useState('both');
  const [placing, setPlacing] = useState(false);
  const [r1Armed, setR1Armed] = useState(false);

  const link = typeof window !== 'undefined' ? `${window.location.origin}/s/${id}` : '';

  async function load() {
    try { setD(await api(`/api/admin/sessions/${id}/present`)); }
    catch (e) { if (e.status === 401) setAuth({ admin: false }); else setMsg(e.message); }
  }
  async function loadTestPts() {
    try {
      const j = await api(`/api/admin/sessions/${id}`);
      const pts = (j.stories || [])
        .filter((x) => x.is_test && x.x != null)
        .map((x) => ({
          id: x.id, label: (x.name || '').trim() || 'Test',
          x: x.x, y: x.y, signal: x.signal, isTest: true,
          arrow: x.ax != null && x.ay != null ? { x: x.ax, y: x.ay } : null,
          stays: !!x.stays,
          participant_id: x.participant_id || null,
          round: x.round || 1,
          role: x.role || null,
        }));
      setTestPts(pts);
    } catch {}
  }
  useEffect(() => {
    api('/api/admin/login').then(setAuth).catch(() => setAuth({ admin: false }));
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!auth || !auth.admin) return;
    load();
    loadTestPts();
    const t = setInterval(() => { if (!document.hidden && !drawFor) { load(); loadTestPts(); } }, 3000);
    return () => clearInterval(t);
  }, [auth, drawFor]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (link) QRCode.toDataURL(link, { margin: 1, width: 300, color: { dark: '#0c1012', light: '#fffdf6' } }).then(setQr).catch(() => {});
  }, [link]);
  useEffect(() => { setWhatIfArrow(null); setWhatIfDrawing(false); setDrawFor(null); setWiQsData(null); }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!whatIfArrow || !sel) { setWiQsData(null); return; }
    setWiQsLoading(true); setWiQsData(null);
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 10000);
    fetch(`/api/stories/${sel}/questions`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ arrow: whatIfArrow }), signal: ctrl.signal,
    }).then((r) => r.json()).then((j) => { if (Array.isArray(j.questions)) setWiQsData(j.questions); })
      .catch(() => {}).finally(() => { clearTimeout(to); setWiQsLoading(false); });
    return () => { ctrl.abort(); clearTimeout(to); };
  }, [whatIfArrow, sel]);

  if (!auth) return <main className="wrap"><BrandBar /><p className="note">Loading…</p></main>;
  if (!auth.admin) return <main className="wrap narrow"><BrandBar /><p className="sub">Sign in at <a href="/?admin">/?admin</a>, then come back to this page.</p></main>;
  if (!d) return <main className="wrap"><BrandBar /><p className="note">Loading the room… {msg}</p></main>;

  const s = d.session, map = d.map;
  const isSession = s.kind !== 'open';
  const endsAt = s.endsAt ? new Date(s.endsAt).getTime() : null;
  const paused = !!s.pausedAt;
  const open = s.status === 'open' && (paused || !endsAt || now < endsAt);
  const placed = map.points.length;
  const isTwoRound = !!(s.rounds && s.rounds.length > 0);
  const basePtsAll = showTestStories ? [...map.points, ...testPts] : map.points;
  const basePts = isTwoRound && roundFilter !== 'both'
    ? basePtsAll.filter((p) => String(p.round || 1) === roundFilter)
    : basePtsAll;
  const pts = names ? basePts : basePts.map((p, i) => ({ ...p, label: p.isTest ? 'TEST' : `Story ${i + 1}` }));

  async function patch(body) { try { await api(`/api/admin/sessions/${id}`, 'PATCH', body); await load(); } catch (e) { setMsg(e.message); } }
  async function placeStories() {
    setPlacing(true); setMsg('');
    try { await api(`/api/admin/sessions/${id}/place`, 'POST'); await load(); }
    catch (e) { setMsg(e.message); }
    finally { setPlacing(false); }
  }
  async function drawArrow(pid, xy) {
    setDrawFor(null);
    try { await api(`/api/admin/stories/${pid}`, 'PATCH', { arrow: xy }); await load(); } catch (e) { setMsg(e.message); }
  }
  const selP = map.points.find((p) => p.id === sel);

  return (
    <main>
      <BrandBar right={<a className="textlink" href="/?admin">Admin</a>} />
      <div className="present">
        <section>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <h3>{s.title}</h3>
            <div className="toggles">
              <button type="button" className="quiet" aria-pressed={names} onClick={() => setNames(!names)}>Names</button>
              <button type="button" className="quiet" aria-pressed={arrows} onClick={() => setArrows(!arrows)}>Show arrows live</button>
              {map.background && map.background.length > 0 && <button type="button" className="quiet" aria-pressed={earlier} onClick={() => setEarlier(!earlier)}>Earlier groups</button>}
              <button type="button" className="quiet" aria-pressed={showTestStories} onClick={() => setShowTestStories(!showTestStories)}>Include my test stories</button>
              {isTwoRound && (
                <div className="round-seg" style={{ width: 'auto' }}>
                  {['1', 'both', '2'].map((v) => (
                    <button key={v} type="button" className={'round-seg-btn' + (roundFilter === v ? ' on' : '')} onClick={() => setRoundFilter(v)}>
                      {v === 'both' ? 'Both' : `R${v}`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {shown ? (
            <StoryMap big axes={map.axes} quads={map.quads} quadrants={map.quadrants} points={pts} background={earlier ? map.background || [] : []}
              selId={sel} onSelect={(pid) => setSel(pid === sel ? null : pid)} reveal showArrows={arrows}
              showLabels={names}
              arrowFor={drawFor || (whatIfDrawing ? sel : null)}
              onArrow={drawFor ? drawArrow : whatIfDrawing ? ((_id, xy) => { setWhatIfArrow(xy); setWhatIfDrawing(false); }) : undefined}
              whatIfFor={whatIfArrow && sel ? sel : null}
              whatIfTo={whatIfArrow}
              sessionRoles={s.roles || DEFAULT_ROLES} />
          ) : (
            <div className="mapwrap">
              <div className="center" style={{ padding: '120px 20px', gap: 18 }}>
                <span className="kicker">Stories in</span>
                <span className="bigcount">{placed}</span>
                <button className="big primary" type="button" disabled={!placed} onClick={() => setShown(true)}>Reveal the map</button>
              </div>
            </div>
          )}
          {msg && <p className="warn">{msg}</p>}
        </section>

        <aside className="stack">
          {isSession && (
            <div className="joinbox">
              {qr && <img src={qr} alt="QR code for the session link" />}
              <div className="stack" style={{ gap: 6 }}>
                <span className="kicker">Join on your phone</span>
                <span className="url">{link.replace(/^https?:\/\//, '')}</span>
                <div className="copy-btn-group">
                  <CopyButton text={`${window.location.origin}/m/${id}`} label="Copy map-only link" />
                  <p className="note" style={{ margin: '3px 0 0', fontSize: 12 }}>Share after the session. View only, no writing.</p>
                </div>
              </div>
            </div>
          )}
          {isSession && (
            <div className="panel stack">
              <span className="kicker">Writing</span>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="timer">
                  {paused
                    ? `⏸ ${mmss((s.remainingSeconds || 0) * 1000)}`
                    : open ? (endsAt ? mmss(endsAt - now) : 'Open') : 'Closed'}
                </span>
                <span className="note">{d.total} written · {placed} on the map{d.unplaced > 0 ? ` · ${d.unplaced} waiting` : ''}</span>
              </div>
              {d.unplaced > 0 && (
                <div className="row">
                  {d.hasAxes
                    ? <button type="button" onClick={placeStories} disabled={placing}>{placing ? 'Placing…' : `Place ${d.unplaced} stor${d.unplaced === 1 ? 'y' : 'ies'}`}</button>
                    : <span className="note" style={{ color: 'var(--ruby)' }}>No axes set — go to Admin to set axes before placing.</span>}
                </div>
              )}
              <div className="row">
                <input type="number" min={1} max={60} value={mins} onChange={(e) => setMins(e.target.value)} style={{ width: 80 }} aria-label="Minutes" />
                <button type="button" onClick={() => patch({ start: true, minutes: mins })}>Start timer</button>
                <button type="button" className="quiet" onClick={() => patch({ open: true })}>Open</button>
                {open && endsAt && !paused && (
                  <button type="button" className="quiet" onClick={() => patch({ pause: true })}>Pause</button>
                )}
                {paused && (
                  <button type="button" onClick={() => patch({ resume: true })}>Resume</button>
                )}
                {endsAt && (
                  <button type="button" className="quiet" onClick={() => patch({ restart: true })}>Restart</button>
                )}
                <button type="button" className="quiet" disabled={!open} onClick={() => patch({ stop: true })}>Close</button>
              </div>
              {isTwoRound && s.currentRound === 1 && (
                <div className="row" style={{ alignItems: 'center' }}>
                  <button type="button" disabled={!s.rounds?.[1]?.prompt?.trim()}
                    onClick={() => patch({ start_round2: true, minutes: mins })}>
                    Start Round 2{s.rounds?.[1]?.label ? ` · ${s.rounds[1].label}` : ''}
                  </button>
                  {!s.rounds?.[1]?.prompt?.trim() && (
                    <span className="note" style={{ color: 'var(--ruby)' }}>Add a Round 2 prompt.</span>
                  )}
                </div>
              )}
              {isTwoRound && s.currentRound === 2 && (
                <div className="row" style={{ alignItems: 'center' }}>
                  <p className="note" style={{ margin: 0 }}>Round 2 in progress. Writers have a 2-min grace period for Round 1 submissions.</p>
                  <button type="button" className={r1Armed ? 'armed' : 'quiet'}
                    onClick={() => {
                      if (!r1Armed) { setR1Armed(true); setTimeout(() => setR1Armed(false), 4000); return; }
                      setR1Armed(false);
                      patch({ back_to_round1: true });
                    }}>
                    {r1Armed ? 'Tap again to confirm' : 'Back to Round 1'}
                  </button>
                </div>
              )}
              <label className="check"><input type="checkbox" checked={!!s.published} onChange={(e) => patch({ published: e.target.checked })} /> Show the map on everyone's phone</label>
            </div>
          )}
          <div className="panel stack">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="kicker">Ask the room · {qi + 1}/{DISCUSS.length}</span>
              <span className="row">
                <button type="button" className="quiet" onClick={() => setQi((qi + DISCUSS.length - 1) % DISCUSS.length)}>←</button>
                <button type="button" className="quiet" onClick={() => setQi((qi + 1) % DISCUSS.length)}>→</button>
              </span>
            </div>
            <p className="discuss">{DISCUSS[qi]}</p>
          </div>
          {selP && (
            <div className="peek">
              {selP.headline && <strong style={{ font: '400 22px var(--title)', display: 'block' }}>{selP.headline}</strong>}
              <span className="kicker">{names ? selP.label : 'Selected story'}</span>
              {selP.body ? (
                <>
                  {(selP.context || selP.signal) && <p className="note">{[selP.context, selP.signal].filter(Boolean).join(' · ')}</p>}
                  <p className="storytext" style={{ maxHeight: 200, overflow: 'auto' }}>{selP.body}</p>
                </>
              ) : selP.xq ? (
                <p className="quote">"{selP.xq}"</p>
              ) : null}
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <button type="button" onClick={() => { setWhatIfDrawing(false); setDrawFor(drawFor === selP.id ? null : selP.id); }}>
                  {drawFor === selP.id ? 'Tap the map…' : 'Set their arrow (saves)'}
                </button>
                <button type="button" className="quiet" onClick={() => { setDrawFor(null); setWhatIfArrow(null); setWhatIfDrawing(!whatIfDrawing); }}>
                  {whatIfDrawing ? 'Tap the map…' : 'What if…'}
                </button>
                {(drawFor || whatIfDrawing) && <button type="button" className="quiet" onClick={() => { setDrawFor(null); setWhatIfDrawing(false); }}>Cancel</button>}
                {whatIfArrow && !whatIfDrawing && <button type="button" className="quiet" onClick={() => setWhatIfArrow(null)}>Clear what if</button>}
              </div>
            </div>
          )}
          {selP && map.axes && (selP.arrow || selP.stays || whatIfArrow) && (() => {
            const realQs = questions(map.axes, selP);
            const wiQs = wiQsData || [];
            const showWi = whatIfArrow && (wiQsLoading || wiQs.length > 0);
            return (
              <div className="panel stack">
                <div className={showWi ? 'qs-cols qs-large' : 'qs-large'}>
                  {realQs.length > 0 && (
                    <div>
                      {showWi && <div className="kicker" style={{ marginBottom: 8 }}>Their direction</div>}
                      <ol className="qs-list">
                        {realQs.map((q, i) => <li key={i}>{q}</li>)}
                      </ol>
                    </div>
                  )}
                  {showWi && (
                    <div>
                      <div className="kicker" style={{ marginBottom: 8 }}>What if</div>
                      {wiQsLoading ? (
                        <p className="note" style={{ fontStyle: 'italic' }}>Writing your questions…</p>
                      ) : (
                        <ol className="qs-list">
                          {wiQs.map((q, i) => <li key={i}>{q}</li>)}
                        </ol>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </aside>
      </div>
    </main>
  );
}
