'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import StoryMap, { fmt, signalColors } from './StoryMap';
import { questions, directionLine } from '@/lib/questions';
import { DEFAULT_ROLES } from '@/lib/cards';

async function api(path, method = 'GET', body) {
  const r = await fetch(path, { method, cache: 'no-store', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Request failed'); e.status = r.status; throw e; }
  return j;
}

async function streamPost(path, onChunk) {
  const resp = await fetch(path, { method: 'POST', cache: 'no-store' });
  if (!resp.ok) { const j = await resp.json().catch(() => ({})); throw new Error(j.error || 'Request failed'); }
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop();
    for (const line of lines) { if (line.trim()) { try { onChunk(JSON.parse(line)); } catch {} } }
  }
  if (buf.trim()) { try { onChunk(JSON.parse(buf)); } catch {} }
}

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

function ProgressLog({ run, now }) {
  if (!run) return null;
  const { steps, error, running, done, startMs, totalSteps } = run;
  const pct = error ? 0 : done ? 100 : Math.min(94, Math.round((steps.length / (totalSteps || 4)) * 100));
  return (
    <div className="run-log">
      <div className="run-bar-track"><div className="run-bar-fill" style={{ width: pct + '%' }} /></div>
      <ul className="run-steps">
        {steps.map((st, i) => {
          const isCur = running && !error && i === steps.length - 1;
          return (
            <li key={i} className={'run-step ' + (isCur ? 'cur' : 'done')}>
              <span className="run-step-icon">{isCur ? '' : '✓'}</span>
              <span>{st.step}</span>
              {isCur && <span className="run-step-elapsed">{Math.round((now - st.clientMs) / 1000)}s</span>}
            </li>
          );
        })}
      </ul>
      {error && (
        <div className="run-error">
          <span className="run-err-code">{error.code}</span>
          <span className="run-err-where">{error.step}</span>
          <span className="run-err-cause">{error.detail}</span>
          <CopyButton text={JSON.stringify(error, null, 2)} label="Copy details" className="quiet" />
        </div>
      )}
    </div>
  );
}

function Armed({ label, armedLabel, onConfirm, className = 'quiet', disabled }) {
  const [a, setA] = useState(false);
  return (
    <button type="button" className={a ? 'armed' : className} disabled={disabled}
      onClick={() => { if (!a) { setA(true); setTimeout(() => setA(false), 4000); return; } setA(false); onConfirm(); }}>
      {a ? armedLabel : label}
    </button>
  );
}

function CollapsiblePanel({ id, title, count, defaultOpen = false, stack = false, children }) {
  const [isOpen, setIsOpen] = useState(() => {
    try { const v = localStorage.getItem(`admin-panel-${id}`); return v !== null ? v === 'true' : defaultOpen; }
    catch { return defaultOpen; }
  });
  const toggle = () => { const next = !isOpen; setIsOpen(next); try { localStorage.setItem(`admin-panel-${id}`, String(next)); } catch {} };
  return (
    <section className="panel">
      <button type="button" className="panel-hd" aria-expanded={isOpen} onClick={toggle}>
        <span>{title}{!isOpen && count != null ? ` · ${count}` : ''}</span>
        <span className="panel-chev">{isOpen ? '▾' : '▸'}</span>
      </button>
      {isOpen && <div className={stack ? 'panel-body stack' : 'panel-body'}>{children}</div>}
    </section>
  );
}

function Login({ configured, onDone }) {
  const [pw, setPw] = useState(''); const [msg, setMsg] = useState('');
  if (!configured) return <section className="panel narrow"><h2>Admin</h2><p>Set <span className="mono">ADMIN_PASSWORD</span> in your Vercel project settings, redeploy, then come back.</p></section>;
  return (
    <form className="panel narrow stack" onSubmit={async (e) => { e.preventDefault(); setMsg(''); try { await api('/api/admin/login', 'POST', { password: pw }); onDone(); } catch (er) { setMsg(er.message); } }}>
      <h2>Admin sign-in</h2>
      <div><label htmlFor="pw">Password</label><input id="pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
      <div className="row"><button type="submit">Sign in</button><span className="status warn">{msg}</span></div>
    </form>
  );
}

const pad = (n) => (n < 10 ? '0' + n : '' + n);
const mmss = (ms) => { const s = Math.ceil(Math.max(0, ms) / 1000); return pad(Math.floor(s / 60)) + ':' + pad(s % 60); };
const emptyAxis = { name: '', low: '', high: '', why: '', lowDesc: '', highDesc: '' };

/* Serialize signals (possibly {type,text} objects) to one-per-line "TYPE: text" */
function signalsToText(signals) {
  if (!Array.isArray(signals)) return '';
  return signals.map((s) => {
    if (typeof s === 'string') return s;
    return `${s.type}: ${s.text}`;
  }).join('\n');
}

/* Parse "TYPE: text" lines to objects. Lines without a colon get type:''. */
function textToSignals(text) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^([^:]{1,40}):\s+(.+)/.exec(l);
    return m ? { type: m[1].trim(), text: m[2].trim() } : { type: '', text: l };
  }).slice(0, 12);
}

export default function Admin() {
  const [auth, setAuth] = useState(null);
  const [list, setList] = useState([]);
  const [selId, setSelId] = useState(null);
  const [det, setDet] = useState(null);
  const [status, setStatus] = useState({ t: '', warn: false });
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [form, setForm] = useState({ title: '', prompt: '', big_question: '', instructions: '', year: '', signals: '', minutes: 10, featured: false, card_why: '', twoRounds: false, goalStep: false, rounds: [{ label: '', prompt: '' }, { label: '', prompt: '' }] });
  const [seedForm, setSeedForm] = useState({ name: '', r1: '', r2: '' });
  const [nw, setNw] = useState({ title: '', prompt: '', signals: '', minutes: 10, roles: DEFAULT_ROLES.join('\n') });
  const [nwCreated, setNwCreated] = useState(null);
  const [axes, setAxes] = useState({ x: emptyAxis, y: emptyAxis });
  const [cands, setCands] = useState([]);
  const [selDot, setSelDot] = useState(null);
  const [open, setOpen] = useState({});
  const [whatIfArrow, setWhatIfArrow] = useState(null);
  const [whatIfDrawing, setWhatIfDrawing] = useState(false);
  const [wiQsData, setWiQsData] = useState(null);
  const [wiQsLoading, setWiQsLoading] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [testTabBlocked, setTestTabBlocked] = useState(false);
  const [showTestStories, setShowTestStories] = useState(false);
  const [missingExpanded, setMissingExpanded] = useState(null); // id of expanded visitor session
  const [makeCardForm, setMakeCardForm] = useState({}); // id -> { title, why, slug }
  const [adminRoundFilter, setAdminRoundFilter] = useState('both');
  const [axesRun, setAxesRun] = useState(null);
  const [placeRun, setPlaceRun] = useState(null);
  const loadedFor = useRef(null);

  const say = (t, warn = false) => setStatus({ t, warn });

  const loadList = useCallback(async () => {
    try { const j = await api('/api/admin/sessions'); setList(j.sessions); if (!selId && j.sessions[0]) setSelId(j.sessions[0].id); }
    catch (e) { if (e.status === 401) setAuth({ admin: false, configured: true }); else say(e.message, true); }
  }, [selId]);

  const loadDet = useCallback(async (id) => {
    if (!id) return;
    try {
      const j = await api(`/api/admin/sessions/${id}`);
      setDet(j);
      if (loadedFor.current !== id) {
        loadedFor.current = id;
        const s = j.session;
        const r = Array.isArray(s.rounds) && s.rounds.length >= 2 ? s.rounds : [{ label: '', prompt: '' }, { label: '', prompt: '' }];
        setForm({
          title: s.title, prompt: s.prompt,
          big_question: s.big_question || '',
          instructions: s.instructions || '',
          year: s.year || '',
          signals: signalsToText(s.signals || []),
          minutes: s.minutes,
          hidden: !!s.hidden,
          featured: !!s.featured,
          card_why: s.card_why || '',
          twoRounds: !!(s.rounds && s.rounds.length > 0),
          goalStep: !!(s.goal_step),
          rounds: [{ label: r[0]?.label || '', prompt: r[0]?.prompt || '' }, { label: r[1]?.label || '', prompt: r[1]?.prompt || '' }],
          roles: (Array.isArray(s.roles) ? s.roles : DEFAULT_ROLES).join('\n'),
        });
        setAxes(s.axes ? { x: { ...emptyAxis, ...s.axes.x }, y: { ...emptyAxis, ...s.axes.y } } : { x: emptyAxis, y: emptyAxis });
        setCands(s.cands || []); setSelDot(null);
      }
    } catch (e) { say(e.message, true); }
  }, []);

  useEffect(() => {
    api('/api/admin/login').then((j) => {
      setAuth(j);
      if (j.admin) api('/api/admin/test-mode').then((t) => {
        setTestMode(t.testMode);
        if (t.testMode) sessionStorage.setItem('sm_test', '1'); else sessionStorage.removeItem('sm_test');
      }).catch(() => {});
    }).catch(() => setAuth({ admin: false, configured: false }));
  }, []);
  useEffect(() => { if (auth && auth.admin) loadList(); }, [auth, loadList]);
  useEffect(() => {
    if (!auth || !auth.admin || !selId) return;
    setAdminRoundFilter('both');
    loadDet(selId);
    const t = setInterval(() => { if (!document.hidden) loadDet(selId); }, 4000);
    return () => clearInterval(t);
  }, [auth, selId, loadDet]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { setWhatIfArrow(null); setWhatIfDrawing(false); setWiQsData(null); }, [selDot]);
  useEffect(() => {
    if (!whatIfArrow || !selDot) { setWiQsData(null); return; }
    setWiQsLoading(true); setWiQsData(null);
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 10000);
    fetch(`/api/stories/${selDot}/questions`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ arrow: whatIfArrow }), signal: ctrl.signal,
    }).then((r) => r.json()).then((j) => { if (Array.isArray(j.questions)) setWiQsData(j.questions); })
      .catch(() => {}).finally(() => { clearTimeout(to); setWiQsLoading(false); });
    return () => { ctrl.abort(); clearTimeout(to); };
  }, [whatIfArrow, selDot]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!auth) return <main className="wrap"><p className="note">Loading…</p></main>;
  if (!auth.admin) return <main className="wrap"><header className="top"><h1>Story Map</h1><span className="chip">Admin</span></header><Login configured={auth.configured} onDone={() => setAuth({ admin: true, configured: true })} /></main>;

  const s = det && det.session;
  const stories = (det && det.stories) || [];

  function exportPublicStories() {
    const pub = stories.filter((st) => st.shared);
    const data = {
      exported_at: new Date().toISOString(),
      session: {
        title: s.title,
        prompt: s.prompt,
        big_question: s.big_question || null,
        axes: s.axes || null,
      },
      stories: pub.map((st) => ({
        id: st.id,
        name: st.name || null,
        decision_context: st.context || null,
        signal: st.signal || null,
        body: st.body,
        headline: st.headline || null,
        placement: st.x != null ? { x: st.x, y: st.y } : null,
        reasoning: { x_axis: st.xw || null, y_axis: st.yw || null },
        arrow: st.ax != null ? { x: st.ax, y: st.ay } : null,
        arrow_effect: st.arrow_effect || null,
        questions: st.questions || null,
        created_at: st.created_at,
      })),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${s.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-stories.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
  const isPrompt = s && s.kind === 'open' && s.slug;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const link = s ? (isPrompt ? `${origin}/p/${s.slug}` : s.is_default ? `${origin}/` : `${origin}/s/${s.id}`) : '';
  const endsAt = s && s.ends_at ? new Date(s.ends_at).getTime() : null;
  const isOpen = s && s.status === 'open' && (!endsAt || now < endsAt);
  const placed = stories.filter((x) => x.x != null).length;
  const axesOK = ['x', 'y'].every((k) => axes[k].name && axes[k].low && axes[k].high);
  const sameAxis = (a, b) => !!a && !!b && a.name === b.name && a.low === b.low && a.high === b.high;
  const axesDirty = !!s && axesOK && !(s.axes && sameAxis(s.axes.x, axes.x) && sameAxis(s.axes.y, axes.y));
  const allPoints = stories.map((x) => ({
    id: x.id, label: (x.name || '').trim() || 'Anonymous', signal: x.signal,
    x: x.x, y: x.y,
    arrow: x.ax != null && x.ay != null ? { x: x.ax, y: x.ay } : null,
    stays: !!x.stays,
    isTest: !!x.is_test,
    participant_id: x.participant_id || null,
    round: x.round || 1,
  }));
  const points = showTestStories ? allPoints : allPoints.filter((p) => !p.isTest);
  const { tags, color } = signalColors(points);
  const visitorSessions = list.filter((x) => x.kind === 'visitor').sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const dot = stories.find((x) => x.id === selDot);
  const isTwoRound = !!(s && s.rounds && s.rounds.length > 0);
  const adminDisplayPoints = isTwoRound && adminRoundFilter !== 'both'
    ? points.filter((p) => String(p.round || 1) === adminRoundFilter)
    : points;
  const partnerStory = dot && dot.participant_id
    ? stories.find((x) => x.participant_id === dot.participant_id && x.id !== dot.id)
    : null;
  const survivedLines = (() => {
    if (!isTwoRound) return [];
    const counts = {};
    for (const st of stories) {
      if (st.round !== 2 || !st.flip) continue;
      const f = typeof st.flip === 'string' ? JSON.parse(st.flip) : st.flip;
      for (const line of (f.survived || [])) {
        const key = line.trim();
        if (key) counts[key] = (counts[key] || 0) + 1;
      }
    }
    return Object.entries(counts).sort(([, a], [, b]) => b - a);
  })();
  const markedKeptCounts = (() => {
    if (!isTwoRound) return [];
    const counts = {};
    for (const st of stories) {
      if (st.round !== 2 || !st.flip) continue;
      const f = typeof st.flip === 'string' ? JSON.parse(st.flip) : st.flip;
      for (const ms of (f.marked_survived || [])) {
        const key = (ms.line || '').trim();
        if (ms.survived && key) counts[key] = (counts[key] || 0) + 1;
      }
    }
    return Object.entries(counts).sort(([, a], [, b]) => b - a);
  })();

  const axesBusy = !!(axesRun?.running);
  const placeBusy = !!(placeRun?.running);

  async function act(fn, label) {
    setBusy(true); say(label + '…');
    try { await fn(); await loadDet(selId); await loadList(); }
    catch (e) { say(e.message, true); setBusy(false); return; }
    setBusy(false);
  }
  const patch = (body, done) => act(async () => { await api(`/api/admin/sessions/${s.id}`, 'PATCH', body); say(done); }, 'Saving');

  async function runAxes() {
    if (!s) return;
    const startMs = Date.now();
    setAxesRun({ running: true, steps: [], error: null, done: false, startMs, totalSteps: 4 });
    let hasError = false, lastCands = null, lastPair = null;
    try {
      await streamPost(`/api/admin/sessions/${s.id}/axes`, (chunk) => {
        if (hasError) return;
        if (chunk.error) {
          hasError = true;
          setAxesRun((r) => ({ ...r, running: false, error: chunk }));
          say(chunk.code + ': ' + chunk.detail, true);
          return;
        }
        if (chunk.step) setAxesRun((r) => ({ ...r, steps: [...r.steps, { step: chunk.step, ms: chunk.ms, clientMs: Date.now() }] }));
        if (chunk.cands) { lastCands = chunk.cands; lastPair = chunk.pair; }
      });
      if (!hasError) {
        setAxesRun((r) => ({ ...r, running: false, done: true }));
        if (lastCands) {
          setCands(lastCands);
          const [i, k] = lastPair;
          setAxes({ x: { ...lastCands[i] }, y: { ...lastCands[k] } });
          say('Axes proposed. Adjust if you like, then save.');
          await loadDet(selId); await loadList();
        }
      }
    } catch (e) {
      setAxesRun((r) => ({ ...r, running: false, error: { error: e.message, code: 'AX-00', step: 'Connection', detail: e.message } }));
      say(e.message, true);
    }
  }

  async function runPlace() {
    if (!s) return;
    const startMs = Date.now();
    setPlaceRun({ running: true, steps: [], error: null, done: false, startMs, totalSteps: Math.max(4, stories.length + 3) });
    let hasError = false, placedCount = 0, totalCount = 0;
    try {
      await streamPost(`/api/admin/sessions/${s.id}/place`, (chunk) => {
        if (hasError) return;
        if (chunk.error) {
          hasError = true;
          setPlaceRun((r) => ({ ...r, running: false, error: chunk }));
          say(chunk.code + ': ' + chunk.detail, true);
          return;
        }
        if (chunk.step) setPlaceRun((r) => ({ ...r, steps: [...r.steps, { step: chunk.step, ms: chunk.ms, clientMs: Date.now() }] }));
        if (chunk.placed != null) { placedCount = chunk.placed; totalCount = chunk.total; }
      });
      if (!hasError) {
        setPlaceRun((r) => ({ ...r, running: false, done: true }));
        if (placedCount > 0) say(`Placed ${placedCount} of ${totalCount}. Drag any dot you disagree with.`);
        await loadDet(selId); await loadList();
      }
    } catch (e) {
      setPlaceRun((r) => ({ ...r, running: false, error: { error: e.message, code: 'PL-00', step: 'Connection', detail: e.message } }));
      say(e.message, true);
    }
  }

  return (
    <main className="wrap">
      <header className="top">
        <h1>Story Map</h1><span className="chip">Admin</span>
        <span style={{ flex: 1 }} />
        {testMode && <span className="test-badge">TEST MODE</span>}
        <label className="check">
          <input type="checkbox" checked={testMode} onChange={async (e) => {
            await api('/api/admin/test-mode', 'POST', { on: e.target.checked });
            setTestMode(e.target.checked);
            if (e.target.checked) sessionStorage.setItem('sm_test', '1'); else sessionStorage.removeItem('sm_test');
          }} /> Test mode
        </label>
        <button className="quiet" onClick={async () => {
          if (testMode) { await api('/api/admin/test-mode', 'POST', { on: false }); setTestMode(false); sessionStorage.removeItem('sm_test'); }
          await api('/api/admin/login', 'DELETE');
          setAuth({ admin: false, configured: true });
        }}>Sign out</button>
      </header>
      <div className="grid">
        <div className="col">
          <CollapsiblePanel id="prompts" title="Prompts & Sessions" defaultOpen={false}>
            <ul className="list">
              {list.filter((x) => x.kind !== 'visitor').map((x) => {
                const tag = x.kind === 'open' && x.slug
                  ? `prompt${x.hidden ? ' · hidden' : ''} · ${x.n}`
                  : x.is_default ? `default · ${x.n}` : x.published ? `shared · ${x.n}` : `${x.status} · ${x.n}`;
                return (
                  <li key={x.id}>
                    <button className="item" aria-current={x.id === selId} onClick={() => { setSelId(x.id); loadedFor.current = null; }}>
                      {x.title} <span className="tag">· {tag}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </CollapsiblePanel>

          <CollapsiblePanel id="new-session" title="New session" defaultOpen={false}>
            <form className="stack" onSubmit={async (e) => {
              e.preventDefault();
              try {
                const roles = nw.roles.split('\n').map((r) => r.trim()).filter(Boolean).slice(0, 8);
                const j = await api('/api/admin/sessions', 'POST', { ...nw, signals: textToSignals(nw.signals), roles });
                setNwCreated({ id: j.id, axes: j.axes || null });
                setNw({ title: '', prompt: '', signals: '', minutes: 10, roles: DEFAULT_ROLES.join('\n') });
                loadedFor.current = null; setSelId(j.id); await loadList();
                say('Session created. Review the generated axes below.');
              }
              catch (er) { say(er.message, true); }
            }}>
              <div><label htmlFor="n-t">Title</label><input id="n-t" value={nw.title} onChange={(e) => setNw({ ...nw, title: e.target.value })} placeholder="Sensemakers · Nov 3" /></div>
              <div><label htmlFor="n-p">Prompt</label><textarea id="n-p" rows={3} value={nw.prompt} onChange={(e) => setNw({ ...nw, prompt: e.target.value })} /></div>
              <div><label htmlFor="n-s">Signals (one per line, or TYPE: text)</label><textarea id="n-s" rows={3} value={nw.signals} onChange={(e) => setNw({ ...nw, signals: e.target.value })} /></div>
              <div><label htmlFor="n-rl">Roles (one per line, max 8)</label><textarea id="n-rl" rows={4} value={nw.roles} onChange={(e) => setNw({ ...nw, roles: e.target.value })} /></div>
              <div className="two"><div><label htmlFor="n-m">Minutes</label><input id="n-m" type="number" min={1} max={120} value={nw.minutes} onChange={(e) => setNw({ ...nw, minutes: e.target.value })} /></div><div /></div>
              <div><button type="submit">Create session</button></div>
            </form>
            {nwCreated && (
              <div className="stack" style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #2a3c40' }}>
                {nwCreated.axes ? (
                  <>
                    <p className="note">Axes generated from your prompt. Edit if needed:</p>
                    {['x', 'y'].map((k) => (
                      <div key={k}>
                        <label style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--muted)' }}>
                          {k === 'x' ? 'Horizontal (← →)' : 'Vertical (↓ ↑)'}
                        </label>
                        <div className="two">
                          <input aria-label={k === 'x' ? 'Left pole' : 'Bottom pole'} placeholder={k === 'x' ? 'Left' : 'Bottom'}
                            value={nwCreated.axes?.[k]?.low || ''}
                            onChange={(e) => setNwCreated({ ...nwCreated, axes: { ...nwCreated.axes, [k]: { ...nwCreated.axes?.[k], low: e.target.value } } })} />
                          <input aria-label={k === 'x' ? 'Right pole' : 'Top pole'} placeholder={k === 'x' ? 'Right' : 'Top'}
                            value={nwCreated.axes?.[k]?.high || ''}
                            onChange={(e) => setNwCreated({ ...nwCreated, axes: { ...nwCreated.axes, [k]: { ...nwCreated.axes?.[k], high: e.target.value } } })} />
                        </div>
                      </div>
                    ))}
                    <div className="row">
                      <button disabled={busy} onClick={() => act(async () => {
                        const j2 = await api(`/api/admin/sessions/${nwCreated.id}/axes`, 'POST');
                        const [i, k] = j2.pair;
                        setNwCreated((prev) => ({ ...prev, axes: { x: { ...emptyAxis, ...j2.cands[i] }, y: { ...emptyAxis, ...j2.cands[k] } } }));
                        say('Axes regenerated.');
                      }, 'Regenerating')}>Regenerate</button>
                      <button className="ghost" disabled={busy} onClick={() => act(async () => {
                        await api(`/api/admin/sessions/${nwCreated.id}`, 'PATCH', { axes: nwCreated.axes });
                        say('Labels saved.');
                        setNwCreated(null);
                      }, 'Saving')}>Save labels</button>
                      <button type="button" className="quiet" onClick={() => setNwCreated(null)}>Done</button>
                    </div>
                  </>
                ) : (
                  <p className="note">Axes could not be generated automatically. Use "Find axes" after submitting stories.</p>
                )}
              </div>
            )}
          </CollapsiblePanel>

          {s && (
            <CollapsiblePanel id="this-session" title={isPrompt ? 'Open prompt' : s.is_default ? 'Default link' : 'This session'} defaultOpen={true} stack>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                <input readOnly value={link} aria-label="Share link" onFocus={(e) => e.target.select()} style={{ flex: '1 1 180px', minWidth: 0 }} />
                <div className="copy-btn-group">
                  <CopyButton text={link} label="Copy writing link" />
                  <p className="note" style={{ margin: '3px 0 0', fontSize: 12 }}>Share with participants. They write here.</p>
                </div>
                <div className="copy-btn-group">
                  <CopyButton text={`${origin}/m/${s.id}`} label="Copy map-only link" />
                  <p className="note" style={{ margin: '3px 0 0', fontSize: 12 }}>Share after the session. View only, no writing.</p>
                </div>
                <a className="textlink" href={`/present/${s.id}`} target="_blank" rel="noreferrer">Open presenter screen ↗</a>
              </div>
              <div className={'status' + (isOpen ? ' ok' : '')}>
                {isOpen ? (endsAt ? `Open · ${mmss(endsAt - now)} left` : 'Open, no timer') : isPrompt ? 'Always open' : 'Closed'} · {stories.length} stories
              </div>

              {/* Session-only: timer controls */}
              {!s.is_default && !isPrompt && (
                <div className="row">
                  <button disabled={busy} onClick={() => patch({ start: true, minutes: form.minutes }, 'Timer started.')}>Start {form.minutes}-min timer</button>
                  <button className="ghost" disabled={busy} onClick={() => patch({ open: true }, 'Open with no timer.')}>Open, no timer</button>
                  <button className="quiet" disabled={busy || !isOpen} onClick={() => patch({ stop: true }, 'Closed.')}>Close</button>
                </div>
              )}

              {/* Two-round sessions: reset to round 1 */}
              {!s.is_default && !isPrompt && isTwoRound && (
                <div>
                  <Armed label="Reset to Round 1" armedLabel="Tap again to confirm" disabled={busy} onConfirm={() => patch({ back_to_round1: true }, 'Reset to Round 1.')} />
                  <p className="note" style={{ marginTop: 6 }}>Stories are kept. Use before a live session.</p>
                </div>
              )}

              {/* Prompt-only: create session from this prompt */}
              {isPrompt && (
                <div>
                  <button className="ghost" disabled={busy} onClick={() => act(async () => {
                    const j = await api('/api/admin/sessions', 'POST', { fromPromptId: s.id, minutes: 10 });
                    loadedFor.current = null; setSelId(j.id);
                    say('Session created from this prompt. Copy its link below.');
                  }, 'Creating session')}>Create timed session from this prompt</button>
                </div>
              )}

              <details>
                <summary className="note" style={{ cursor: 'pointer' }}>Edit {isPrompt ? 'prompt' : 'session'} settings</summary>
                <div className="stack" style={{ marginTop: 10 }}>
                  <div><label htmlFor="e-t">Title</label><input id="e-t" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
                  <div><label htmlFor="e-p">Prompt (shown to writers / used for Claude context)</label><textarea id="e-p" rows={3} value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} /></div>
                  {isPrompt && <>
                    <div><label htmlFor="e-bq">Big question (shown on menu card)</label><input id="e-bq" value={form.big_question} onChange={(e) => setForm({ ...form, big_question: e.target.value })} /></div>
                    <div><label htmlFor="e-inst">Writing instructions (shown while writing)</label><textarea id="e-inst" rows={5} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} /></div>
                    <div><label htmlFor="e-yr">Year</label><input id="e-yr" type="number" value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} /></div>
                  </>}
                  <div><label htmlFor="e-s">Signals (one per line, or TYPE: text)</label><textarea id="e-s" rows={6} value={form.signals} onChange={(e) => setForm({ ...form, signals: e.target.value })} /></div>
                  <div><label htmlFor="e-rl">Roles (one per line, max 8)</label><textarea id="e-rl" rows={4} value={form.roles || ''} onChange={(e) => setForm({ ...form, roles: e.target.value })} /></div>
                  <div className="two">
                    {!isPrompt && <div><label htmlFor="e-m">Minutes</label><input id="e-m" type="number" min={1} max={120} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} /></div>}
                    {isPrompt && <label className="check"><input type="checkbox" checked={!!form.hidden} onChange={(e) => setForm({ ...form, hidden: e.target.checked })} /> Hide from menu</label>}
                    <div />
                  </div>
                  {!isPrompt && (
                    <>
                      <label className="check"><input type="checkbox" checked={!!form.twoRounds} onChange={(e) => setForm({ ...form, twoRounds: e.target.checked })} /> Two rounds</label>
                      {form.twoRounds && [0, 1].map((i) => (
                        <div key={i} className="stack" style={{ gap: 6, marginTop: 2 }}>
                          <div className="two">
                            <input aria-label={`Round ${i + 1} label`} placeholder={i === 0 ? 'Round 1 label (e.g. Goal Hit)' : 'Round 2 label (e.g. Goal Missed)'} value={form.rounds[i].label} onChange={(e) => { const r = [...form.rounds]; r[i] = { ...r[i], label: e.target.value }; setForm({ ...form, rounds: r }); }} />
                          </div>
                          <textarea aria-label={`Round ${i + 1} prompt`} rows={2} placeholder={`Round ${i + 1} prompt (shown to writers)`} value={form.rounds[i].prompt} onChange={(e) => { const r = [...form.rounds]; r[i] = { ...r[i], prompt: e.target.value }; setForm({ ...form, rounds: r }); }} />
                        </div>
                      ))}
                      {form.twoRounds && (
                        <label className="check"><input type="checkbox" checked={!!form.goalStep} onChange={(e) => setForm({ ...form, goalStep: e.target.checked })} /> Goal rewrite</label>
                      )}
                    </>
                  )}
                  <label className="check"><input type="checkbox" checked={!!form.featured} onChange={(e) => setForm({ ...form, featured: e.target.checked })} /> Show on home page (Custom card)</label>
                  {form.featured && (
                    <div><label htmlFor="e-cw">Why line (shown as card tooltip)</label><input id="e-cw" value={form.card_why} onChange={(e) => setForm({ ...form, card_why: e.target.value })} placeholder="Who would pick this card and why" /></div>
                  )}
                  <div className="row">
                    <button className="ghost" disabled={busy} onClick={() => {
                      if (form.twoRounds && !form.rounds[1]?.prompt?.trim()) {
                        say('Add a Round 2 prompt.', true);
                        return;
                      }
                      const body = {
                        title: form.title, prompt: form.prompt,
                        signals: textToSignals(form.signals),
                        minutes: form.minutes,
                        featured: !!form.featured,
                        card_why: form.card_why || '',
                        rounds: form.twoRounds ? form.rounds : [],
                        goal_step: form.twoRounds ? !!form.goalStep : false,
                        roles: (form.roles || '').split('\n').map((r) => r.trim()).filter(Boolean).slice(0, 8),
                      };
                      if (isPrompt) {
                        body.big_question = form.big_question;
                        body.instructions = form.instructions;
                        body.year = form.year;
                        body.hidden = !!form.hidden;
                      }
                      patch(body, 'Saved.');
                    }}>Save settings</button>
                    {!s.is_default && !isPrompt && (
                      <Armed label="Delete session" armedLabel="Tap again to delete" onConfirm={() => act(async () => {
                        await api(`/api/admin/sessions/${s.id}`, 'DELETE');
                        setSelId(null); setDet(null); loadedFor.current = null; say('Deleted.');
                      }, 'Deleting')} />
                    )}
                  </div>
                </div>
              </details>
            </CollapsiblePanel>
          )}

          {s && (
            <CollapsiblePanel id="stories" title="Stories" count={stories.length} defaultOpen={false}>

              {stories.length === 0 ? <p className="note">Stories appear here as people submit.</p> : stories.map((x) => {
                const xArrow = x.ax != null && x.ay != null ? { x: x.ax, y: x.ay } : null;
                const xQs = s.axes && x.x != null ? questions(s.axes, { x: x.x, y: x.y, stays: !!x.stays, arrow: xArrow }) : [];
                return (
                  <details key={x.id} className="story" open={!!open[x.id]} onToggle={(e) => setOpen({ ...open, [x.id]: e.currentTarget.open })}>
                    <summary>
                      <i className="sw" style={{ background: color(x.signal) }} />
                      <strong>{(x.name || '').trim() || 'Anonymous'}</strong>
                      <span className="tag">{x.signal || 'no signal'}{isTwoRound ? ` · R${x.round === 2 ? '2' : '1'}` : ''}{x.source === 'seed-recap' ? ' · recap' : ''}{x.x == null ? ' · not placed' : ''}{x.is_test ? ' · ' : ''}{x.is_test && <span className="test-tag">TEST</span>}</span>
                      {x.headline && <span className="tag" style={{ fontStyle: 'italic' }}> · "{x.headline}"</span>}
                      {s.axes && x.x != null && <span className="tag"> · {directionLine(s.axes, x)}</span>}
                    </summary>
                    <div className="stack" style={{ padding: '6px 0 8px' }}>
                      <p className="storytext">{x.body}</p>
                      {x.goal && <p className="note"><strong>Goal:</strong> {x.goal}</p>}
                      {x.picked_line && <p className="note"><strong>Picked:</strong> {x.picked_line}</p>}
                      {x.care && <p className="note"><strong>Cares about:</strong> {x.care}</p>}
                      {x.new_goal && <p className="note"><strong>New goal:</strong> {x.new_goal}</p>}
                      {xQs.length > 0 && (
                        <div>
                          <span className="kicker" style={{ display: 'block', marginBottom: 6 }}>Questions they saw</span>
                          <ol className="qs-list">
                            {xQs.map((q, i) => <li key={i}>{q}</li>)}
                          </ol>
                        </div>
                      )}
                      <div><Armed label="Delete story" armedLabel="Tap again to delete" onConfirm={() => act(async () => { await api(`/api/admin/stories/${x.id}`, 'DELETE'); say('Story deleted.'); }, 'Deleting')} /></div>
                    </div>
                  </details>
                );
              })}
            </CollapsiblePanel>
          )}

          {s && (
            <CollapsiblePanel id="axes" title="Find axes of these stories" defaultOpen={false} stack>
              <button disabled={axesBusy || placeBusy || busy} onClick={runAxes}>Find axes from these stories</button>
              <ProgressLog run={axesRun} now={now} />
              {['x', 'y'].map((k) => {
                const poleLabel = (side) => ({
                  display: 'block', font: '600 11px var(--labelf)', letterSpacing: '.1em',
                  textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 4,
                });
                const preview = (() => {
                  const parts = [];
                  if (axes[k].low) parts.push(axes[k].low);
                  if (axes[k].name) { if (parts.length) parts.push('←'); parts.push(axes[k].name); }
                  if (axes[k].high) { if (axes[k].name || axes[k].low) parts.push('→'); parts.push(axes[k].high); }
                  return parts.join(' ');
                })();
                return (
                  <div key={k}>
                    <label htmlFor={'sel-' + k}>{k === 'x' ? 'Horizontal axis' : 'Vertical axis'}</label>
                    <select id={'sel-' + k} value={cands.findIndex((c) => c.name === axes[k].name && c.low === axes[k].low && c.high === axes[k].high)}
                      onChange={(e) => {
                        const v = +e.target.value;
                        if (v === -1) {
                          setAxes({ ...axes, [k]: { ...emptyAxis } });
                          setTimeout(() => document.getElementById('ax-name-' + k)?.focus(), 0);
                        } else {
                          const c = cands[v]; if (c) setAxes({ ...axes, [k]: { ...c } });
                        }
                      }}>
                      <option value={-1}>Custom (type below)</option>
                      {cands.map((c, i) => <option key={i} value={i}>{c.name}: {c.low} / {c.high}</option>)}
                    </select>
                    <div className="stack" style={{ marginTop: 6, gap: 8 }}>
                      <input id={'ax-name-' + k} aria-label="Axis name" placeholder="Axis name" value={axes[k].name} onChange={(e) => setAxes({ ...axes, [k]: { ...axes[k], name: e.target.value, why: '' } })} />
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ flex: '1 1 155px', minWidth: 0 }}>
                          <span style={poleLabel()}>{k === 'x' ? '← Left' : '↓ Bottom'}</span>
                          <input aria-label="Low pole" placeholder={k === 'x' ? 'Left pole' : 'Bottom pole'} value={axes[k].low} onChange={(e) => setAxes({ ...axes, [k]: { ...axes[k], low: e.target.value, why: '' } })} />
                        </div>
                        <div style={{ flex: '1 1 155px', minWidth: 0 }}>
                          <span style={poleLabel()}>{k === 'x' ? 'Right →' : 'Top ↑'}</span>
                          <input aria-label="High pole" placeholder={k === 'x' ? 'Right pole' : 'Top pole'} value={axes[k].high} onChange={(e) => setAxes({ ...axes, [k]: { ...axes[k], high: e.target.value, why: '' } })} />
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ flex: '1 1 155px', minWidth: 0 }}>
                          <span style={poleLabel()}>{k === 'x' ? 'Left description' : 'Bottom description'}</span>
                          <input aria-label="Low description" placeholder="Description (optional)" value={axes[k].lowDesc || ''} onChange={(e) => setAxes({ ...axes, [k]: { ...axes[k], lowDesc: e.target.value } })} />
                        </div>
                        <div style={{ flex: '1 1 155px', minWidth: 0 }}>
                          <span style={poleLabel()}>{k === 'x' ? 'Right description' : 'Top description'}</span>
                          <input aria-label="High description" placeholder="Description (optional)" value={axes[k].highDesc || ''} onChange={(e) => setAxes({ ...axes, [k]: { ...axes[k], highDesc: e.target.value } })} />
                        </div>
                      </div>
                    </div>
                    {preview && (
                      <p style={{ marginTop: 8, font: '700 12px/1 var(--body)', background: '#f7eec3', color: '#0c1012', display: 'inline-block', padding: '5px 10px', borderRadius: 4 }}>
                        {preview}
                      </p>
                    )}
                    {axes[k].why && <p className="why">{axes[k].why}</p>}
                  </div>
                );
              })}
              <div className="row">
                <button className="ghost" disabled={busy || !axesOK || !axesDirty} onClick={() => patch({ axes }, 'Axes saved. Place the stories again to use them.')}>Save axes</button>
                <button disabled={axesBusy || placeBusy || busy || !s.axes || axesDirty || stories.length === 0} onClick={runPlace}>Place all stories</button>
              </div>
              <ProgressLog run={placeRun} now={now} />
              {isPrompt && <p className="note">New stories on open prompts are placed immediately as they come in.</p>}
              {s.is_default && !isPrompt && <p className="note">New stories on the default link are placed one at a time on these axes as they come in.</p>}
            </CollapsiblePanel>
          )}
          {s && stories.some((x) => x.is_test) && (
            <CollapsiblePanel id="test-stories" title="Test stories" count={stories.filter((x) => x.is_test).length} defaultOpen={false} stack>
              <p className="note">Hidden on public maps unless "Show publicly" is on.</p>
              <ul className="list" style={{ marginBottom: 8 }}>
                {stories.filter((x) => x.is_test).map((x) => (
                  <li key={x.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 0' }}>
                    <span style={{ flex: 1, fontSize: 13, color: 'var(--paper)' }}>{x.headline || (x.name && x.name.trim()) || 'Anonymous'}</span>
                    <label className="check" style={{ fontSize: 13, fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>
                      <input type="checkbox" checked={!!x.show_public} onChange={async (e) => {
                        await api(`/api/admin/stories/${x.id}`, 'PATCH', { show_public: e.target.checked });
                        await loadDet(selId);
                      }} />
                      Show publicly
                    </label>
                    <Armed label="Delete" armedLabel="Confirm" onConfirm={() => act(async () => {
                      await api(`/api/admin/stories/${x.id}`, 'DELETE');
                      say('Story deleted.');
                    }, 'Deleting')} />
                  </li>
                ))}
              </ul>
              <Armed label="Delete test stories" armedLabel="Tap again to confirm" onConfirm={() => act(async () => {
                const j = await api(`/api/admin/test-stories?session=${s.id}`, 'DELETE');
                say(`Deleted ${j.deleted} test ${j.deleted === 1 ? 'story' : 'stories'}.`);
              }, 'Deleting')} />
            </CollapsiblePanel>
          )}
          {visitorSessions.length > 0 && (
            <section className="panel stack">
              <h2>Missing cards ({visitorSessions.length})</h2>
              <p className="note">Visitor decisions that didn't match a card. Promote one to make it available on the home page.</p>
              <ul className="list">
                {visitorSessions.map((vs) => {
                  const f = makeCardForm[vs.id] || {};
                  const isOpen = missingExpanded === vs.id;
                  const autoSlug = (f.title || vs.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
                  return (
                    <li key={vs.id}>
                      <button className="item" onClick={() => setMissingExpanded(isOpen ? null : vs.id)} aria-expanded={isOpen}>
                        <span style={{ color: 'var(--paper)' }}>{vs.title}</span>
                        <span className="tag"> · {new Date(vs.created_at).toLocaleDateString()} · {vs.n} {vs.n === 1 ? 'story' : 'stories'}</span>
                      </button>
                      {isOpen && (
                        <div className="stack" style={{ padding: '8px 0 12px', gap: 8 }}>
                          <div>
                            <label htmlFor={`mc-t-${vs.id}`}>Card title (the decision question)</label>
                            <input id={`mc-t-${vs.id}`} value={f.title ?? vs.title} onChange={(e) => setMakeCardForm({ ...makeCardForm, [vs.id]: { ...f, title: e.target.value } })} />
                          </div>
                          <div>
                            <label htmlFor={`mc-w-${vs.id}`}>Why line (shown on the card)</label>
                            <input id={`mc-w-${vs.id}`} value={f.why ?? (vs.big_question || '')} placeholder="Who would pick this card and why" onChange={(e) => setMakeCardForm({ ...makeCardForm, [vs.id]: { ...f, why: e.target.value } })} />
                          </div>
                          <div>
                            <label htmlFor={`mc-s-${vs.id}`}>URL slug</label>
                            <input id={`mc-s-${vs.id}`} value={f.slug ?? autoSlug} onChange={(e) => setMakeCardForm({ ...makeCardForm, [vs.id]: { ...f, slug: e.target.value } })} />
                          </div>
                          <label className="check"><input type="checkbox" checked={!!f.featured} onChange={(e) => setMakeCardForm({ ...makeCardForm, [vs.id]: { ...f, featured: e.target.checked } })} /> Show on home page (Custom card)</label>
                          <div className="row">
                            <button disabled={busy} onClick={() => act(async () => {
                              const form = makeCardForm[vs.id] || {};
                              const title = (form.title ?? vs.title).trim() || vs.title;
                              const big_question = (form.why ?? vs.big_question ?? '').trim();
                              const slug = (form.slug ?? autoSlug).trim();
                              const featured = !!form.featured;
                              await api(`/api/admin/sessions/${vs.id}`, 'PATCH', { kind: 'open', hidden: false, title, big_question, slug, featured });
                              setMissingExpanded(null);
                              setMakeCardForm({ ...makeCardForm, [vs.id]: undefined });
                              say('Card created. It will appear on the home page.');
                            }, 'Creating card')}>Make this a card</button>
                            <button className="quiet" onClick={() => setMissingExpanded(null)}>Cancel</button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {s && s.rounds && s.rounds.length > 0 && (
            <section className="panel stack">
              <h2>Seed pairs</h2>
              <p className="note">Add a pair of stories (R1 + R2) with a shared participant ID to show round lines before the session starts.</p>
              <div><label htmlFor="sp-name">Author name</label><input id="sp-name" value={seedForm.name} onChange={(e) => setSeedForm({ ...seedForm, name: e.target.value })} placeholder="Optional" /></div>
              <div><label htmlFor="sp-r1">Round 1 story</label><textarea id="sp-r1" rows={3} value={seedForm.r1} onChange={(e) => setSeedForm({ ...seedForm, r1: e.target.value })} /></div>
              <div><label htmlFor="sp-r2">Round 2 story</label><textarea id="sp-r2" rows={3} value={seedForm.r2} onChange={(e) => setSeedForm({ ...seedForm, r2: e.target.value })} /></div>
              <button disabled={busy || !seedForm.r1.trim() || !seedForm.r2.trim()} onClick={() => act(async () => {
                await api(`/api/admin/sessions/${s.id}`, 'PATCH', { add_seed_pair: { name: seedForm.name, r1: seedForm.r1, r2: seedForm.r2 } });
                setSeedForm({ name: '', r1: '', r2: '' });
                say('Seed pair added.');
              }, 'Adding seed pair')}>Add seed pair</button>
            </section>
          )}
          <div className={'status' + (status.warn ? ' warn' : '')} role="status">{status.t}</div>
        </div>

        <div className="col">
          {s && (() => {
            const ae = stories.reduce((acc, x) => { if (x.arrow_effect) acc[x.arrow_effect] = (acc[x.arrow_effect] || 0) + 1; return acc; }, {});
            const aeTotal = (ae['Yes'] || 0) + (ae['A little'] || 0) + (ae['No'] || 0);
            return (
            <section className="panel">
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap' }}>
                <div>
                  <h2 style={{ marginBottom: 0 }}>Map · {placed} of {stories.filter((x) => !x.is_test).length} placed {isPrompt ? '· always visible' : s.published ? '· visible to writers' : '· only you see this'}</h2>
                  {aeTotal > 0 && (
                    <p className="note" style={{ margin: '2px 0 0' }}>
                      Arrow changed view: Yes {ae['Yes'] || 0} · A little {ae['A little'] || 0} · No {ae['No'] || 0}
                    </p>
                  )}
                </div>
                <div className="row">
                  <label className="check" style={{ fontSize: 13, fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>
                    <input type="checkbox" checked={showTestStories} onChange={(e) => setShowTestStories(e.target.checked)} />
                    Include my test stories
                  </label>
                  {testMode && !testTabBlocked ? (
                    <a className="ghost" style={{ fontSize: 13 }} href={`${link}?test=1`} target="_blank" rel="noreferrer">Write a test story →</a>
                  ) : testTabBlocked ? (
                    <a className="textlink" style={{ fontSize: 13 }} href={`${link}?test=1`} target="_blank" rel="noreferrer">Write a test story →</a>
                  ) : (
                    <button type="button" className="ghost" style={{ fontSize: 13 }} onClick={async () => {
                      const tab = window.open('about:blank', '_blank');
                      await api('/api/admin/test-mode', 'POST', { on: true });
                      setTestMode(true); sessionStorage.setItem('sm_test', '1');
                      if (tab) { tab.location.href = `${link}?test=1`; } else { setTestTabBlocked(true); }
                    }}>Write a test story →</button>
                  )}
                  <button type="button" className="ghost" style={{ fontSize: 13 }}
                    disabled={!stories.some((st) => st.shared)}
                    onClick={exportPublicStories}>Export public stories ↓</button>
                </div>
              </div>
              {isTwoRound && (
                <div className="round-seg" style={{ maxWidth: 300, margin: '0 auto 12px' }}>
                  {[['1', 'Round 1'], ['both', 'Both'], ['2', 'Round 2']].map(([v, label]) => (
                    <button key={v} type="button" className={'round-seg-btn' + (adminRoundFilter === v ? ' on' : '')} onClick={() => setAdminRoundFilter(v)}>{label}</button>
                  ))}
                </div>
              )}
              <StoryMap axes={s.axes || axes} quads={s.quads} points={adminDisplayPoints} selId={selDot}
                sessionRoles={Array.isArray(s.roles) ? s.roles : DEFAULT_ROLES}
                onSelect={(pid) => { setSelDot(pid === selDot ? null : pid); }}
                onMove={(id, x, y) => {
                  setDet({ ...det, stories: stories.map((t) => (t.id === id ? { ...t, x, y, moved: true } : t)) });
                  setSelDot(id);
                  api(`/api/admin/stories/${id}`, 'PATCH', { x, y }).catch((e) => say(e.message, true));
                }}
                arrowFor={whatIfDrawing ? selDot : null}
                onArrow={whatIfDrawing ? ((_id, xy) => { setWhatIfArrow(xy); setWhatIfDrawing(false); }) : undefined}
                whatIfFor={whatIfArrow && selDot ? selDot : null}
                whatIfTo={whatIfArrow}
                showArrows />
              {tags.length > 0 && <div className="legend">{tags.map((t) => <span key={t}><i className="sw" style={{ background: color(t) }} />{t}</span>)}</div>}
            </section>
          );
        })()}
          {s && (s.readout || isTwoRound) && (
            <section className="panel stack">
              {s.readout && <div><h2>What the map shows</h2><p className="readout">{s.readout}</p></div>}
              {isTwoRound && (
                <div>
                  <div className="kicker" style={{ marginBottom: 8 }}>Across both stories</div>
                  {survivedLines.length === 0
                    ? <p className="note">No comparison yet</p>
                    : <ol className="qs-list">{survivedLines.slice(0, 8).map(([line, count]) => (
                        <li key={line}>{line} <span className="tag">×{count}</span></li>
                      ))}</ol>}
                  {markedKeptCounts.length > 0 && (
                    <div style={{ marginTop: 14 }}>
                      <div className="kicker" style={{ marginBottom: 6 }}>Marked lines kept</div>
                      <ol className="qs-list">{markedKeptCounts.slice(0, 8).map(([line, count]) => (
                        <li key={line}>{line} <span className="tag">×{count}</span></li>
                      ))}</ol>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
          {dot && dot.x != null && s.axes && (() => {
            const dotForQ = { x: dot.x, y: dot.y, stays: !!dot.stays, arrow: dot.ax != null ? { x: dot.ax, y: dot.ay } : null };
            const realQs = questions(s.axes, dotForQ);
            const wiQs = wiQsData || [];
            const showWi = whatIfArrow && (wiQsLoading || wiQs.length > 0);
            return (
              <section className="panel stack">
                <h2>
                  {(dot.name || '').trim() || 'This story'}
                  {dot.stays ? ' · would stay' : dot.ax != null ? ` · ${directionLine(s.axes, dot)}` : ' · no arrow yet'}
                </h2>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <button type="button" onClick={() => { setWhatIfArrow(null); setWhatIfDrawing(true); }}>
                    {whatIfDrawing ? 'Tap the map…' : 'What if…'}
                  </button>
                  {whatIfArrow && !whatIfDrawing && <button type="button" className="quiet" onClick={() => setWhatIfDrawing(true)}>Redraw</button>}
                  {whatIfArrow && <button type="button" className="quiet" onClick={() => setWhatIfArrow(null)}>Clear what if</button>}
                  {whatIfDrawing && <button type="button" className="quiet" onClick={() => setWhatIfDrawing(false)}>Cancel</button>}
                </div>
                {(realQs.length > 0 || showWi) && (
                  <div className={showWi ? 'qs-cols' : ''}>
                    {realQs.length > 0 && (
                      <div>
                        {showWi && <div className="kicker" style={{ marginBottom: 6 }}>Their direction</div>}
                        <ol className="qs-list">
                          {realQs.map((q, i) => <li key={i}>{q}</li>)}
                        </ol>
                      </div>
                    )}
                    {showWi && (
                      <div>
                        <div className="kicker" style={{ marginBottom: 6 }}>What if</div>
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
                )}
              </section>
            );
          })()}
          {dot && partnerStory && (() => {
            const r1 = [dot, partnerStory].find((x) => (x.round || 1) === 1);
            const r2 = [dot, partnerStory].find((x) => x.round === 2);
            const r1Label = s?.rounds?.[0]?.label || 'R1';
            const r2Label = s?.rounds?.[1]?.label || 'R2';
            const flipData = r2 && r2.flip ? (typeof r2.flip === 'string' ? JSON.parse(r2.flip) : r2.flip) : null;
            const markedSurvivedData = flipData?.marked_survived;
            const hasFlipMarks = Array.isArray(markedSurvivedData) && markedSurvivedData.length > 0;
            return (
              <section className="panel stack">
                <h2>{(dot.name || '').trim() || 'Anonymous'} · both stories</h2>
                {r1 && <div>
                  <div className="kicker" style={{ marginBottom: 4 }}>{r1Label}</div>
                  <p className="storytext" style={{ fontSize: 14, maxHeight: 160, overflow: 'auto' }}>{r1.body}</p>
                </div>}
                {r2 && <div>
                  <div className="kicker" style={{ marginBottom: 4 }}>{r2Label}</div>
                  <p className="storytext" style={{ fontSize: 14, maxHeight: 160, overflow: 'auto' }}>{r2.body}</p>
                </div>}
                {flipData && (() => {
                  if (hasFlipMarks) {
                    const kept = markedSurvivedData.filter((m) => m.survived);
                    const gone = markedSurvivedData.filter((m) => !m.survived);
                    const markedSet = new Set(markedSurvivedData.map((m) => m.line));
                    const unmarkSurvived = (flipData.survived || []).filter((s) => !markedSet.has(s)).slice(0, 3);
                    return (
                      <div>
                        <div className="kicker" style={{ marginBottom: 8 }}>What changed</div>
                        {kept.length > 0 && <div style={{ marginBottom: 10 }}>
                          <div style={{ fontSize: 11, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--sage)', marginBottom: 4 }}>Marked and still there</div>
                          <ul className="cmp-both-list" style={{ fontSize: 13 }}>{kept.map((m, i) => <li key={i}>{m.line}</li>)}</ul>
                          <p className="note" style={{ marginTop: 2 }}>These may be what you value.</p>
                        </div>}
                        {gone.length > 0 && <div style={{ marginBottom: 10 }}>
                          <div style={{ fontSize: 11, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--sage)', marginBottom: 4 }}>Marked, gone without the goal</div>
                          <ul className="cmp-only-list" style={{ fontSize: 13 }}>{gone.map((m, i) => <li key={i}>{m.line}</li>)}</ul>
                          <p className="note" style={{ marginTop: 2 }}>These may be what you wanted from the goal.</p>
                        </div>}
                        {unmarkSurvived.length > 0 && <div>
                          <div style={{ fontSize: 11, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--sage)', marginBottom: 4 }}>Showed up in both, not marked</div>
                          <ul className="cmp-both-list" style={{ fontSize: 13 }}>{unmarkSurvived.map((s, i) => <li key={i}>{s}</li>)}</ul>
                          <p className="note" style={{ marginTop: 2 }}>You didn't mark these. Do they matter?</p>
                        </div>}
                      </div>
                    );
                  }
                  const survived = (flipData.survived || []).slice(0, 4);
                  const disappeared = (flipData.disappeared || []).slice(0, 3);
                  const appeared = (flipData.appeared || []).slice(0, 3);
                  if (!survived.length && !disappeared.length && !appeared.length) return null;
                  return (
                    <div>
                      <div className="kicker" style={{ marginBottom: 8 }}>What changed</div>
                      {survived.length > 0 && <div style={{ marginBottom: 10 }}>
                        <div style={{ fontSize: 11, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--sage)', marginBottom: 4 }}>Showed up in both</div>
                        <ul className="cmp-both-list" style={{ fontSize: 13 }}>{survived.map((s, i) => <li key={i}>{s}</li>)}</ul>
                      </div>}
                      {disappeared.length > 0 && <div style={{ marginBottom: 10 }}>
                        <div style={{ fontSize: 11, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--sage)', marginBottom: 4 }}>Only in {r1Label}</div>
                        <ul className="cmp-only-list" style={{ fontSize: 13 }}>{disappeared.map((s, i) => <li key={i}>{s}</li>)}</ul>
                      </div>}
                      {appeared.length > 0 && <div>
                        <div style={{ fontSize: 11, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--sage)', marginBottom: 4 }}>Only in {r2Label}</div>
                        <ul className="cmp-only-list" style={{ fontSize: 13 }}>{appeared.map((s, i) => <li key={i}>{s}</li>)}</ul>
                      </div>}
                    </div>
                  );
                })()}
              </section>
            );
          })()}
          {dot && dot.x != null && (
            <section className="panel stack">
              <h2>Why {(dot.name || '').trim() || 'this story'} sits here</h2>
              {dot.headline && <p className="story-headline">"{dot.headline}"</p>}
              {['x', 'y'].map((k) => (
                <div key={k}>
                  <div><strong>{(s.axes || axes)[k].name}</strong> <span className="mono">{fmt(dot[k])}</span></div>
                  {dot[k + 'w'] && <p className="why">{dot[k + 'w']}</p>}
                  {dot[k + 'q'] && <div className="ev"><q>{dot[k + 'q']}</q>{!dot.body.includes(dot[k + 'q']) && <div className="note warn">Not found word for word in the story.</div>}</div>}
                </div>
              ))}
              {dot.moved && <p className="note">You moved this dot. Claude placed it at {fmt(dot.ox ?? dot.x)}, {fmt(dot.oy ?? dot.y)}.</p>}
              <Armed label="Delete story" armedLabel="Tap again to delete" onConfirm={() => act(async () => {
                await api(`/api/admin/stories/${dot.id}`, 'DELETE');
                setSelDot(null);
                say('Story deleted.');
              }, 'Deleting')} />
            </section>
          )}
          {s && !s.is_default && !isPrompt && (
            <section className="panel stack">
              <h2>Share the map</h2>
              <div><label htmlFor="lm">Dot labels</label>
                <select id="lm" value={s.label_mode} onChange={(e) => patch({ label_mode: e.target.value }, 'Saved.')}>
                  <option value="anon">Anonymous (Story 1, 2, 3)</option>
                  <option value="names">Names people typed</option>
                </select>
              </div>
              <p className="note">Sharing shows this map to everyone with the session link, and lists it under Past sessions on the default link.</p>
              <div className="row">
                {!s.published
                  ? <button disabled={busy || placed === 0} onClick={() => patch({ published: true }, 'Shared.')}>Share map</button>
                  : <button className="quiet" disabled={busy} onClick={() => patch({ published: false }, 'Hidden again.')}>Hide map</button>}
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
