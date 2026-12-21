'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import StoryMap, { Mark, signalColors } from './StoryMap';
import ResultCard from './ResultCard';
import BrandBar from './BrandBar';
import LoadingBar from './LoadingBar';
import FictioneeringBlock from './FictioneeringBlock';
import { TestimonialsFeatured, TestimonialsWall } from './Testimonials';
import { artSvg, decision, signalIcon, DEFAULT_ROLES } from '@/lib/cards';
import { questions, directionContext } from '@/lib/questions';

function inlineMd(text) {
  return text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('*') && part.endsWith('*')) return <em key={i}>{part.slice(1, -1)}</em>;
    return part;
  });
}
function renderMd(text) {
  const out = [];
  let listItems = [], listOrdered = false, k = 0;
  const flush = () => {
    if (!listItems.length) return;
    const Tag = listOrdered ? 'ol' : 'ul';
    out.push(<Tag key={k++} style={{ margin: '6px 0', paddingLeft: 20 }}>{listItems}</Tag>);
    listItems = [];
  };
  for (const line of text.split('\n')) {
    const t = line.trim();
    // ### or #### sub-heading within a card body
    if (/^#{2,4}\s/.test(t)) {
      flush();
      out.push(<p key={k++} className="reading-subhead">{inlineMd(t.replace(/^#+\s+/, ''))}</p>);
    // ALL-CAPS standalone line like NAME IT / WHY IT MATTERS / THE EVIDENCE IN YOUR STORY
    } else if (t.length >= 3 && t.length <= 55 && /^[A-Z][A-Z\s]+$/.test(t)) {
      flush();
      out.push(<p key={k++} className="reading-subhead">{t}</p>);
    // ALL-CAPS label prefix like EYEWITNESS: / EXPLAINER: / EXPERT:
    } else if (/^[A-Z]{3,}:\s+/.test(t)) {
      flush();
      const ci = t.indexOf(':');
      const lbl = t.slice(0, ci);
      const rest = t.slice(ci + 1).trim();
      out.push(<p key={k++} style={{ margin: '0 0 10px' }}><span className="reading-subhead-inline">{lbl}: </span>{inlineMd(rest)}</p>);
    } else if (/^[-*]\s/.test(t)) {
      listOrdered = false;
      listItems.push(<li key={k++} style={{ marginBottom: 4 }}>{inlineMd(t.slice(2))}</li>);
    } else if (/^\d+\.\s/.test(t)) {
      listOrdered = true;
      listItems.push(<li key={k++} style={{ marginBottom: 4 }}>{inlineMd(t.replace(/^\d+\.\s/, ''))}</li>);
    } else {
      flush();
      if (t) out.push(<p key={k++} style={{ margin: '0 0 10px' }}>{inlineMd(t)}</p>);
    }
  }
  flush();
  return out;
}

// Italicise story excerpts (text inside double-quote pairs) inside question strings.
function renderQ(q) {
  if (typeof q !== 'string') return q; // JSX element from template — pass through
  const parts = q.split(/([“"][^”"]*[”"])/);
  if (parts.length === 1) return inlineMd(q);
  return parts.map((part, i) =>
    i % 2 === 1
      ? <em key={i} className="story-q">{part}</em>
      : <span key={i}>{inlineMd(part)}</span>
  );
}
// Truncate a quote at a word boundary; show at least `min` chars, cap at `max`.
function truncateQuote(q, max = 120, min = 60) {
  if (!q || q.length <= max) return q;
  let cut = q.lastIndexOf(' ', max);
  if (cut < min) cut = q.indexOf(' ', min);
  if (cut < 0 || cut >= q.length) return q;
  return q.slice(0, cut) + '…';
}

const PLACING_STAGES = [
  { target: 18, label: 'Saving your story…', detail: '', duration: 500 },
  { target: 42, label: 'Reading your story…', detail: 'Understanding what you wrote.', duration: 1500 },
  { target: 64, label: 'Finding where it lands…', detail: 'Comparing with all other futures.', duration: 2000 },
  { target: 82, label: 'Placing your dot…', detail: 'Positioning on both axes.', duration: 1500 },
  { target: 94, label: 'Almost there…', detail: '', duration: 2500 },
];
const READING_STAGES = [
  { target: 12, label: 'Reading your story…', detail: 'Taking in what you wrote.', duration: 1200 },
  { target: 28, label: 'Finding the unspoken…', detail: "What you didn't plan to write.", duration: 2200 },
  { target: 46, label: 'Mapping the narrative…', detail: 'Emotional arc and turning points.', duration: 2800 },
  { target: 64, label: 'Reading between the lines…', detail: 'Patterns, fears, desires.', duration: 2800 },
  { target: 80, label: 'Writing your reading…', detail: 'Eight sections, your story.', duration: 3200 },
  { target: 93, label: 'Finishing up…', detail: '', duration: 2500 },
  { target: 97, label: 'Still working…', detail: 'Claude is writing your reading. Can take up to 90 seconds.', duration: 65000 },
];
const EMAIL_STAGES = [
  { target: 35, label: 'Sending…', detail: '', duration: 600 },
  { target: 70, label: 'Delivering…', detail: '', duration: 1200 },
  { target: 88, label: 'Almost there…', detail: '', duration: 1800 },
  { target: 94, label: 'Still sending…', detail: '', duration: 25000 },
];
const QUESTIONS_STAGES = [
  { target: 28, label: 'Reading your story…', detail: 'Understanding where you landed.', duration: 1200 },
  { target: 68, label: 'Writing your questions…', detail: 'Tailored to your story and direction.', duration: 2800 },
  { target: 93, label: 'Almost ready…', detail: '', duration: 1800 },
];

const ANCHOR = 'Start with a specific morning. Where are you? What do you see first?';
const TEST_STORIES = [
  "I wake up and the phone is already full of messages. The project launched last night and the numbers are worse than expected. I sit at the kitchen table trying to decide whether to tell the team or wait for the next data pull.",
  "The office is quiet. Everyone has gone remote and I am one of two people still coming in. I make coffee and look at the empty desks and think about the decision I made six months ago to stay in my role.",
  "I am in the middle of a conversation with someone who disagrees with everything I have done this year. They are not wrong. I am nodding and taking notes and wondering what happens next.",
];
const STEPS = ['Scene', 'Write', 'Name', 'Map', 'Think'];
const pad = (n) => (n < 10 ? '0' + n : '' + n);
const mmss = (ms) => { const s = Math.ceil(Math.max(0, ms) / 1000); return pad(Math.floor(s / 60)) + ':' + pad(s % 60); };
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const DRIFT = /\b(I think|I believe|I guess|AI will|in the future|probably|people will)\b/i;

function leadLine(s, context, signal) {
  if (s.ask && context) return s.ask.lead.replace('{x}', context);
  if (s.scene) return s.scene;
  if (signal && s.year) return `It's ${s.year}. The signal you picked is now how everyone lives.`;
  return s.prompt || s.bigQuestion;
}
const side = (v, a) => (v < -0.8 ? a.low : v > 0.8 ? a.high : null);

function where(axes, p) {
  const xs = side(p.x, axes.x), ys = side(p.y, axes.y);
  if (!xs && !ys) return <>Your story sits near the middle of both axes.</>;
  if (xs && ys) return <>Your story leans toward <em>{xs}</em> and <em>{ys}</em>.</>;
  return <>Your story leans toward <em>{xs || ys}</em>.</>;
}
function corners(points, me) {
  const q = (p) => (p.x < 0 ? 'l' : 'h') + (p.y < 0 ? 'l' : 'h');
  const counts = { ll: 0, lh: 0, hl: 0, hh: 0 };
  points.forEach((p) => { if (p.x != null) counts[q(p)]++; });
  const mine = me ? q(me) : null;
  const empty = Object.keys(counts).filter((k) => counts[k] === 0);
  return { same: mine ? counts[mine] - 1 : 0, empty };
}
function cornerPoles(k, axes) { return `${k[0] === 'l' ? axes.x.low : axes.x.high} + ${k[1] === 'l' ? axes.y.low : axes.y.high}`; }

function genPid() { return Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 8); }

export default function Flow({ mode, id }) {
  const isSession = mode === 'session';
  const base = isSession ? `/api/sessions/${id}` : `/api/p/${id}`;
  const testParam = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('test') === '1';
  const keySuffix = testParam ? '-test' : '';
  const mineKey = `sm-mine-${mode}-${id}${keySuffix}`;
  const draftKey = `sm-draft-${mode}-${id}${keySuffix}`;
  const mine2Key = `sm-mine2-${mode}-${id}${keySuffix}`;
  const draft2Key = `sm-draft-r2-${mode}-${id}${keySuffix}`;
  const pidKey = `sm_pid_${id}${keySuffix}`;
  const marksKey = `sm-marks-${mode}-${id}${keySuffix}`;

  const [s, setS] = useState(null);
  const [map, setMap] = useState(null);
  const [err, setErr] = useState('');
  const [stage, setStage] = useState('loading');
  const [context, setContext] = useState('');
  const [signal, setSignal] = useState(null);
  const [text, setText] = useState('');
  const [startedAt, setStartedAt] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [headline, setHeadline] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [shared, setShared] = useState(false);
  const [hp, setHp] = useState('');
  const [msg, setMsg] = useState('');
  const [mine, setMine] = useState(null); // {story, token}
  const [drawing, setDrawing] = useState(false);
  const [pastArrows, setPastArrows] = useState([]);
  const arrowsKey = `sm-past-arrows-${mode}-${id}`;
  const [peek, setPeek] = useState(null);
  const [qi, setQi] = useState(0);
  const [notes, setNotes] = useState({});
  const [listening, setListening] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [readingStage, setReadingStage] = useState('idle'); // idle | picking | loading | done | error
  const [qCardDismissed, setQCardDismissed] = useState(false);
  const [readingResult, setReadingResult] = useState(null);
  const [readingStageVal, setReadingStageVal] = useState('');
  const [readingLens, setReadingLens] = useState('');
  const [readingCardIdx, setReadingCardIdx] = useState(0);
  const [testMode, setTestMode] = useState(false);
  const [fillIdx, setFillIdx] = useState(0);
  const [resumeMode, setResumeMode] = useState(false);
  const [pastMine, setPastMine] = useState(null);
  const [sharedStory, setSharedStory] = useState(false);
  const [emailAddr, setEmailAddr] = useState('');
  const [emailFollowUp, setEmailFollowUp] = useState(false);
  const [emailHp, setEmailHp] = useState('');
  const [emailStatus, setEmailStatus] = useState('idle'); // idle | sending | sent | error
  const [myQsData, setMyQsData] = useState(null); // null = use template
  const [myQsLoading, setMyQsLoading] = useState(false);
  const [arrowEffect, setArrowEffect] = useState(null); // 'Yes' | 'A little' | 'No' | null
  const [showMap, setShowMap] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [timerBanner, setTimerBanner] = useState('');
  // Two-round state
  const [clientRound, setClientRound] = useState(1);
  const [mine2, setMine2] = useState(null);
  const [r2Text, setR2Text] = useState('');
  const [r2Headline, setR2Headline] = useState('');
  const [r2Shared, setR2Shared] = useState(false);
  const [r2Submitting, setR2Submitting] = useState(false);
  const [roundFilter, setRoundFilter] = useState('both');
  const [r1Expanded, setR1Expanded] = useState(false);
  const [flipLoading, setFlipLoading] = useState(false);
  const [flipError, setFlipError] = useState(false);
  const [r2Open, setR2Open] = useState(false); // R2 started while user is mid-R1 or on map
  // Goal rewrite state (feature B, D, E)
  const [goalText, setGoalText] = useState('');
  const [pickedLine, setPickedLine] = useState(null);
  const [care, setCare] = useState('');
  const [newGoal, setNewGoal] = useState('');
  const [grPhase, setGrPhase] = useState(null); // null | 'D' | 'E' | 'result' | 'done'
  const [grSaving, setGrSaving] = useState(false);
  const [markedLines, setMarkedLines] = useState([]);
  const recRef = useRef(null);
  const taRef = useRef(null);
  const mapRef = useRef(null);
  const drawAreaRef = useRef(null);
  const bannerTimer = useRef(null);
  const readingTouchX = useRef(null);
  const lastEndsAt = useRef(undefined);
  const lastPausedAt = useRef(undefined);
  const clientRoundRef = useRef(1);
  const marksDoneRef = useRef(false);
  const readingKey = `sm-reading-${mode}-${id}`;
  const questionsKey = `sm-questions-${mode}-${id}`;
  const goalKey = `sm-goal-${mode}-${id}${keySuffix}`;
  const isTwoRound = !!(s && s.rounds && s.rounds.length > 0);

  async function load() {
    const r = await fetch(base, { cache: 'no-store' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Could not load.');
    setS(j.session); if (j.map) setMap(j.map);
    return j;
  }

  useEffect(() => {
    let confirmedTest = false;
    async function init() {
      // ?test=1: verify admin + test mode on the server before starting
      if (testParam) {
        try {
          const tr = await fetch('/api/admin/test-mode', { cache: 'no-store' });
          const tj = await tr.json();
          if (tr.ok && tj.testMode) {
            confirmedTest = true;
            sessionStorage.setItem('sm_test', '1');
            setTestMode(true);
            ls.del(mineKey); ls.del(draftKey); ls.del(mine2Key); ls.del(draft2Key); ls.del(goalKey);
          } else {
            setStage('test-not-ready');
            return;
          }
        } catch {
          setStage('test-not-ready');
          return;
        }
      }
      let j;
      try { j = await load(); } catch (e) { setErr(String(e.message || e)); return; }
      const m = ls.get(mineKey);
      const d = ls.get(draftKey);
      const sess = j.session;
      const isTR = !!(sess.rounds && sess.rounds.length > 0);

      if (isSession) {
        // Initialize participant ID for two-round sessions
        if (isTR && !ls.get(pidKey)) ls.set(pidKey, genPid());

        const m2 = ls.get(mine2Key);
        if (m2) {
          setMine2(m2); setClientRound(2); clientRoundRef.current = 2;
          if (m2.story.picked_line) setPickedLine(m2.story.picked_line);
          if (m2.story.care) setCare(m2.story.care);
          if (m2.story.new_goal) setNewGoal(m2.story.new_goal);
          if (sess.goalStep) {
            if (m2.story.new_goal) setGrPhase('result');
            else if (m2.story.care) setGrPhase('E');
            else setGrPhase('D');
          }
        }
        const savedGoal = ls.get(goalKey);
        if (savedGoal !== null) setGoalText(savedGoal);

        if (m) {
          setMine(m);
          // R1 done, server is in R2, R2 not yet written — skip in test mode (personal R2 flow)
          if (!confirmedTest && isTR && !m2 && (sess.currentRound || 1) === 2) {
            setClientRound(2); clientRoundRef.current = 2;
            const d2 = ls.get(draft2Key);
            if (d2?.text) setR2Text(d2.text);
            setR2Shared(m.story?.shared ?? false);
            const savedMarks = ls.get(marksKey);
            if (savedMarks !== null) {
              if (Array.isArray(savedMarks)) setMarkedLines(savedMarks);
              marksDoneRef.current = true;
              setStage('write2');
            } else {
              setStage('mark');
            }
            return;
          }
          const hasDir = m.story && (m.story.arrow || m.story.stays);
          setStage(j.map ? (hasDir ? 'end' : 'map') : 'waiting');
          return;
        }
        // Test mode: skip closed check and live round detection
        if (!confirmedTest && !(sess.status === 'open')) { setStage('closed'); return; }
        if (!confirmedTest && isTR && (sess.currentRound || 1) === 2) {
          // Fresh visitor or reload in R2: if they have R1 draft text, stay on write with r2Open warning
          setClientRound(2); clientRoundRef.current = 2;
          if (d && d.text) {
            setContext(d.context || ''); setSignal(d.signal || null); setText(d.text || ''); setStartedAt(d.startedAt || null);
            setR2Open(true);
            setStage('write');
          } else {
            const d2 = ls.get(draft2Key);
            if (d2?.text) setR2Text(d2.text);
            const savedMarks2 = ls.get(marksKey);
            if (savedMarks2 !== null) {
              if (Array.isArray(savedMarks2)) setMarkedLines(savedMarks2);
              marksDoneRef.current = true;
            }
            // No R1 story — skip mark stage entirely
            setStage('write2');
          }
          return;
        }
        if (d) {
          setContext(d.context || ''); setSignal(d.signal || null); setText(d.text || ''); setStartedAt(d.startedAt || null);
          if (d.goal) setGoalText(d.goal);
        }
        const needsScene = !testParam && ((sess.ask && !d?.context) || (sess.signals && sess.signals.length && !d?.signal));
        const needsGoal1 = isTR && sess.goalStep && !d?.goalSeen;
        setStage(d && d.text ? 'write' : needsScene ? 'scene' : (needsGoal1 ? 'goal1' : 'write'));
        return;
      }

      // Prompt: never auto-jump past the ask step; keep old token for "See your last story" link
      if (m) setPastMine(m);
      if (d && d.text) {
        setContext(d.context || ''); setSignal(d.signal || null); setText(d.text || ''); setStartedAt(d.startedAt || null);
        setResumeMode(true);
      } else if (d) {
        setContext(d.context || ''); setSignal(d.signal || null);
      }
      const needsScene = !testParam && (sess.ask || (sess.signals && sess.signals.length));
      setStage(needsScene ? 'scene' : 'write');
    }
    init();
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* keep the draft safe on this device */
  useEffect(() => {
    if (stage === 'loading' || mine) return;
    const t = setTimeout(() => ls.set(draftKey, { context, signal, text, startedAt, goal: goalText, goalSeen: stage !== 'goal1' }), 500);
    return () => clearTimeout(t);
  }, [context, signal, text, startedAt, stage, mine, goalText]); // eslint-disable-line react-hooks/exhaustive-deps

  /* keep R2 draft safe */
  useEffect(() => {
    if (!isTwoRound || mine2) return;
    const t = setTimeout(() => ls.set(draft2Key, { text: r2Text }), 500);
    return () => clearTimeout(t);
  }, [r2Text, mine2, isTwoRound]); // eslint-disable-line react-hooks/exhaustive-deps

  function showBanner(text) {
    if (!text) return;
    setTimerBanner(text);
    clearTimeout(bannerTimer.current);
    bannerTimer.current = setTimeout(() => setTimerBanner(''), 3000);
  }

  /* sessions: wait for open/map (closed/waiting) and sync timer + round transitions */
  useEffect(() => {
    if (!isSession) return;
    const extended = isTwoRound && !mine2 && ['scene', 'goal1', 'name', 'placing', 'map', 'think', 'end'].includes(stage);
    if (!['closed', 'waiting', 'write', 'write2', 'mark'].includes(stage) && !extended) return;
    if (stage !== 'write' && stage !== 'write2') { lastEndsAt.current = undefined; lastPausedAt.current = undefined; }
    const t = setInterval(() => load().then((j) => {
      const sess = j.session;
      const isTR = !!(sess.rounds && sess.rounds.length > 0);
      // Round 2 transition: detect server switching to round 2 (skip for test mode)
      if (!testParam && isTR && (sess.currentRound || 1) === 2 && clientRoundRef.current === 1) {
        clientRoundRef.current = 2;
        setClientRound(2);
        const label = sess.rounds?.[1]?.label;
        showBanner(label ? `Round 2: ${label}` : 'Round 2');
        setR2Open(true);
        setStage((prev) => {
          if (['write2', 'name2', 'placing2', 'mark'].includes(prev)) return prev;
          // Mid-R1 write, name or placing: keep stage, r2Open warning handles display
          if (['write', 'name', 'placing'].includes(prev)) return prev;
          // map, think, end, closed, waiting, scene → go to mark or write2
          const hasMine = !!(ls.get(mineKey));
          const marksChecked = marksDoneRef.current || ls.get(marksKey) !== null;
          return (hasMine && !marksChecked) ? 'mark' : 'write2';
        });
        return;
      }
      if (stage === 'closed' && sess.status === 'open') setStage(sess.ask || (sess.signals || []).length ? 'scene' : 'write');
      if (stage === 'waiting' && j.map) { setReveal(true); setRoundFilter('both'); setStage('map'); }
      if (stage === 'write') {
        if (lastEndsAt.current === undefined) {
          lastEndsAt.current = sess.endsAt; lastPausedAt.current = sess.pausedAt;
        } else {
          const pe = lastEndsAt.current, pp = lastPausedAt.current;
          const ne = sess.endsAt, np = sess.pausedAt;
          if (!pe && ne) showBanner(`Timer started: ${mmss(new Date(ne).getTime() - Date.now())}`);
          else if (!pp && np) showBanner(`Timer paused: ${mmss((sess.remainingSeconds || 0) * 1000)}`);
          else if (pp && !np) showBanner('Timer resumed');
          else if (pe && ne && pe !== ne && !np) { const r = new Date(ne).getTime() - Date.now(); if (r > 0) showBanner(`Timer restarted: ${mmss(r)}`); }
          lastEndsAt.current = ne; lastPausedAt.current = np;
        }
      }
    }).catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const isPaused = isSession && !!(s && s.pausedAt);
  const sharedEndRaw = s && s.endsAt ? new Date(s.endsAt).getTime() : null;
  // An already-expired session timer shouldn't bypass the "Start my X minutes" button —
  // treat it as no timer so each visitor gets their own pacing. Test mode always uses
  // a personal timer so test writers are independent of the live session timer.
  const sharedEnd = testParam ? null : (sharedEndRaw && sharedEndRaw > now ? sharedEndRaw : null);
  const minutes = (s && s.minutes) || 10;
  const end = isSession && sharedEnd ? sharedEnd : startedAt ? startedAt + minutes * 60000 : null;
  const left = isPaused
    ? (s.remainingSeconds != null ? s.remainingSeconds * 1000 : end ? Math.max(0, end - now) : minutes * 60000)
    : (end ? end - now : minutes * 60000);
  const over = !isPaused && (end ? left <= 0 : false);

  function startWriting() {
    if (!startedAt) setStartedAt(Date.now());
    setTimeout(() => taRef.current && taRef.current.focus(), 50);
  }

  function toggleMic(isR2 = false) {
    const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SR) { setMsg('Speaking works in Chrome and Safari. Typing works everywhere.'); return; }
    if (listening && recRef.current) { recRef.current.stop(); return; }
    const r = new SR(); r.continuous = true; r.interimResults = false; r.lang = 'en-US';
    r.onresult = (e) => {
      let add = '';
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) add += e.results[i][0].transcript;
      if (add) {
        if (isR2) setR2Text((t) => (t && !/\s$/.test(t) ? t + ' ' : t) + add.trim());
        else setText((t) => (t && !/\s$/.test(t) ? t + ' ' : t) + add.trim());
      }
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recRef.current = r; r.start(); setListening(true);
    if (!isR2 && !startedAt) setStartedAt(Date.now());
  }

  function splitSentences(body) {
    if (!body) return [];
    const byNewline = body.split(/\n+/).map((s) => s.trim()).filter((s) => s.length > 0);
    if (byNewline.length >= 3) return byNewline;
    const bySentence = (body.match(/[^.!?]+[.!?]*/g) || [body]).map((s) => s.trim()).filter((s) => s.length > 10);
    return bySentence.length > 0 ? bySentence : [body];
  }

  function goToWrite2() {
    const savedMarks = ls.get(marksKey);
    if (savedMarks !== null) {
      if (Array.isArray(savedMarks)) setMarkedLines(savedMarks);
      marksDoneRef.current = true;
      setStage('write2');
      return;
    }
    setStage('mark');
  }

  async function submit() {
    setSubmitting(true); setStage('placing'); setMsg('');
    try {
      const pid = isTwoRound ? (ls.get(pidKey) || (() => { const p = genPid(); ls.set(pidKey, p); return p; })()) : null;
      const r = await fetch(`${base}/stories`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, headline, name, shared, context, signal: signal ? `${signal.type}: ${signal.text}` : '', website: hp, started_at: startedAt, ...(role && { role }), ...(pid && { participant_id: pid, round: 1 }), ...(goalText && { goal: goalText }) }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not save your story.');
      const m = { story: j.story, token: j.token };
      ls.set(mineKey, m); ls.del(draftKey); setMine(m); setResumeMode(false); setPastMine(null);
      if (j.warning) setMsg(j.warning);
      // If R2 is already open when R1 is submitted, go to mark step (or write2 if marks done)
      if (isTwoRound && clientRoundRef.current === 2) {
        const d2 = ls.get(draft2Key);
        if (d2?.text) setR2Text(d2.text);
        setR2Shared(m.story?.shared ?? false);
        setR2Open(false);
        goToWrite2();
        return;
      }
      if (j.map) { setMap(j.map); setReveal(true); setTimeout(() => setStage('map'), 900); }
      else setStage('waiting');
    } catch (e) { setMsg(String(e.message || e)); setStage('name'); }
    finally { setSubmitting(false); }
  }

  async function submitR2() {
    setR2Submitting(true); setStage('placing2'); setMsg('');
    const pid = ls.get(pidKey) || (() => { const p = genPid(); ls.set(pidKey, p); return p; })();
    try {
      const r = await fetch(`${base}/stories`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: r2Text, headline: r2Headline, name: mine?.story?.name || '', shared: r2Shared, context: '', signal: '', website: '', participant_id: pid, round: 2 }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not save your story.');
      const m2 = { story: j.story, token: j.token };
      ls.set(mine2Key, m2); ls.del(draft2Key); setMine2(m2);
      if (s && s.goalStep) setGrPhase('D');
      if (j.warning) setMsg(j.warning);
      setRoundFilter('both');
      if (j.map) { setMap(j.map); setReveal(true); setTimeout(() => setStage('map'), 900); }
      else setStage('waiting');
    } catch (e) { setMsg(String(e.message || e)); setStage('name2'); }
    finally { setR2Submitting(false); }
  }

  async function saveArrow(body) {
    if (!mine) return;
    const r = await fetch(`/api/stories/${mine.story.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: mine.token, ...body }) });
    if (!r.ok) { setMsg('Could not save your arrow. Try again.'); return false; }
    return true;
  }

  const points = useMemo(() => {
    const pts = (map && map.points) || [];
    let result = [...pts];
    if (mine) {
      const has = pts.some((p) => p.id === mine.story.id);
      if (!has) result = [...result, { ...mine.story, label: 'You' }];
    }
    if (mine2) {
      const has = pts.some((p) => p.id === mine2.story.id);
      if (!has) result = [...result, { ...mine2.story, label: 'You' }];
    }
    return result;
  }, [map, mine, mine2]);
  const displayPoints = useMemo(() => {
    if (!isTwoRound || roundFilter === 'both') return points;
    return points.filter((p) => String(p.round || 1) === roundFilter);
  }, [points, isTwoRound, roundFilter]);
  const me = mine ? points.find((p) => p.id === mine.story.id) : null;
  const me2 = mine2 ? points.find((p) => p.id === mine2.story.id) : null;
  const myQsTemplate = s && map && map.axes ? questions(map.axes, me) : [];
  const myQs = myQsData ? myQsData : myQsTemplate;

  function setArrow(_id, xy) {
    setMap((m) => ({ ...m, points: m.points.map((p) => (p.id === mine.story.id ? { ...p, arrow: xy, stays: false } : p)) }));
    // Also update mine.story so test stories (excluded from map.points) track their arrow
    const updated = { ...mine, story: { ...mine.story, arrow: xy, stays: false } };
    setMine(updated); ls.set(mineKey, updated);
    saveArrow({ arrow: xy });
    setDrawing(false);
    setQi(0); setQCardDismissed(false); setStage('end');
    fetchPersonalizedQuestions({ arrow: xy });
  }
  function stay() {
    setMap((m) => ({ ...m, points: m.points.map((p) => (p.id === mine.story.id ? { ...p, arrow: null, stays: true } : p)) }));
    const updated = { ...mine, story: { ...mine.story, arrow: null, stays: true } };
    setMine(updated); ls.set(mineKey, updated);
    saveArrow({ stays: true }); setDrawing(false);
    setQi(0); setQCardDismissed(false); setStage('end');
    fetchPersonalizedQuestions({ stays: true });
  }
  function restart() {
    ls.del(mineKey); ls.del(draftKey); ls.del(arrowsKey); ls.del(readingKey); ls.del(questionsKey);
    ls.del(mine2Key); ls.del(draft2Key); ls.del(pidKey); ls.del(goalKey); ls.del(marksKey);
    window.location.reload();
  }

  async function fetchReading() {
    setReadingStage('loading'); setMsg('');
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 110_000);
    try {
      const r = await fetch(`/api/stories/${mine.story.id}/reading`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: mine.token, stage: readingStageVal, lens: readingLens }),
        signal: ctrl.signal,
      });
      clearTimeout(to);
      const j = await r.json();
      if (!r.ok) { setReadingStage('error'); setMsg(j.error || 'Could not get reading.'); return; }
      ls.set(readingKey, j.reading);
      setReadingResult(j.reading);
      setReadingCardIdx(0);
      setReadingStage('done');
    } catch (e) {
      clearTimeout(to);
      setReadingStage('error');
      setMsg(e.name === 'AbortError' ? 'Took too long. Try again.' : String(e.message || 'Something went wrong.'));
    }
  }
  function scrollToMap() {
    setTimeout(() => {
      if (mapRef.current && typeof window !== 'undefined' && window.innerWidth < 860) {
        mapRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 50);
  }
  function tryAnotherDirection() {
    if (me && me.arrow) {
      const updated = [...pastArrows, me.arrow].slice(-4);
      setPastArrows(updated);
      ls.set(arrowsKey, updated);
    }
    setQi(0); setQCardDismissed(false);
    setDrawing(true);
    setShowMap(true);
    setStage('map');
    scrollToMap();
  }
  useEffect(() => {
    if (mine) {
      setNotes(ls.get('sm-notes-' + mine.story.id) || {});
      setPastArrows(ls.get(arrowsKey) || []);
      const saved = ls.get(readingKey);
      if (saved) { setReadingResult(saved); setReadingCardIdx(0); setReadingStage('done'); }
      const savedQs = ls.get(questionsKey);
      if (savedQs) setMyQsData(savedQs);
      setSharedStory(mine.story.shared ?? false);
    }
  }, [mine]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setTestMode(sessionStorage.getItem('sm_test') === '1');
  }, []);
  useEffect(() => {
    // Keep map visible on all stages — user controls visibility with the toggle button
    setShowMap(true);
    // Default R2 shared flag to R1's choice when entering write2 stage
    if (stage === 'write2') setR2Shared(mine?.story?.shared ?? false);
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { clientRoundRef.current = clientRound; }, [clientRound]);
  useEffect(() => {
    if (grPhase === 'done' || grPhase === 'result') {
      setTimeout(() => drawAreaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 150);
    }
  }, [grPhase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (stage === 'mark' && !mine) setStage('write2');
  }, [stage, mine]); // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchPersonalizedQuestions(body) {
    if (!mine) return;
    setMyQsLoading(true);
    setMyQsData(null);
    try {
      const r = await fetch(`/api/stories/${mine.story.id}/questions`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: mine.token, ...body }),
      });
      const j = await r.json();
      if (r.ok && Array.isArray(j.questions)) {
        ls.set(questionsKey, j.questions);
        setMyQsData(j.questions);
      }
    } catch {}
    setMyQsLoading(false);
  }
  async function saveArrowEffect(v) {
    setArrowEffect(v);
    if (!mine) return;
    await fetch(`/api/stories/${mine.story.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: mine.token, arrow_effect: v }),
    }).catch(() => {});
  }
  async function toggleShared(v) {
    if (!mine) return;
    setSharedStory(v);
    setMap((m) => m ? {
      ...m,
      points: m.points.map((p) => p.id === mine.story.id ? { ...p, body: v ? mine.story.body : null, context: v ? mine.story.context : null } : p),
    } : m);
    await fetch(`/api/stories/${mine.story.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: mine.token, shared: v }),
    });
  }
  function note(i, v) { const n = { ...notes, [i]: v }; setNotes(n); if (mine) ls.set('sm-notes-' + mine.story.id, n); }

  async function handleEmailSubmit(e) {
    e.preventDefault();
    if (!mine || !emailAddr.trim()) return;
    setEmailStatus('sending');
    try {
      const r = await fetch(`/api/stories/${mine.story.id}/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: mine.token, email: emailAddr.trim(), follow_up: emailFollowUp, website: emailHp, readingRaw: readingResult?.raw || null }),
      });
      const j = await r.json();
      if (!r.ok) { setEmailStatus('error'); return; }
      setEmailStatus('sent');
    } catch { setEmailStatus('error'); }
  }

  if (err) return <main className="flow"><BrandBar /><p className="warn center">{err}</p></main>;
  if (stage === 'test-not-ready') return (
    <main className="flow"><BrandBar />
      <section className="stage center" style={{ gap: 18, paddingTop: 40 }}>
        <p className="warn">Turn on Test mode in Admin first.</p>
      </section>
    </main>
  );
  if (!s || stage === 'loading') return <main className="flow"><BrandBar /><p className="note center">Loading…</p></main>;

  const stepIdx = { scene: 0, goal1: 1, write: 1, name: 2, placing: 2, waiting: 3, map: 3, think: 4, end: 4, write2: 1, mark: 1, name2: 2, placing2: 2 }[stage] ?? 0;
  const lead = leadLine(s, context, signal);
  const r1Lead = isTwoRound && s.rounds?.[0]?.prompt ? s.rounds[0].prompt : lead;
  const slug = s.cardSlug || s.slug || 'keep-circling';
  const dec = decision(s.cardSlug || s.slug, s.title);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const drift = DRIFT.test(text.slice(-180));
  const { tags, shape } = signalColors(points);
  // Between rounds: R2 started but user hasn't submitted R2 yet
  const isMidR2 = isTwoRound && clientRound === 2 && !!mine && !mine2;
  const grInProgress = !!(s?.goalStep && mine2 && grPhase !== null && grPhase !== 'done' && grPhase !== 'result');

  return (
    <main className="flow">
      <BrandBar right={!isSession && (
        <a className="textlink decision-link" href="/" aria-label="Choose a different decision">
          <span className="decision-full">Choose a different decision</span>
          <span className="decision-short" aria-hidden="true">↺ Decisions</span>
        </a>
      )} />
      {!['closed'].includes(stage) && (
        <div className="steps" aria-label="Progress">
          {STEPS.map((t, i) => <div key={t} className={i < stepIdx ? 'done' : i === stepIdx ? 'on' : ''}>{t}</div>)}
        </div>
      )}

      {stage === 'closed' && (
        <section className="stage center" style={{ gap: 18, paddingTop: 40 }}>
          <div className="icon-badge" dangerouslySetInnerHTML={{ __html: artSvg(slug) }} />
          <h3>{s.bigQuestion || s.title || dec.q}</h3>
          <p className="sub">Writing hasn't started yet. This page opens by itself when it does.</p>
        </section>
      )}

      {stage === 'goal1' && (
        <section className="stage narrow">
          <div className="stage-head">
            <h3>What's your goal for {s.year || 'next year'}?</h3>
            <p className="sub">One line. We'll come back to it after you write.</p>
          </div>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); ls.set(goalKey, goalText); setStage('write'); }}>
            <input
              autoFocus
              value={goalText}
              maxLength={140}
              placeholder="e.g. Lead my own team by year end"
              onChange={(e) => setGoalText(e.target.value)}
              style={{ fontSize: 16 }}
              aria-label="Your goal"
            />
            <div className="center" style={{ gap: 12 }}>
              <button className="big primary" type="submit">Start writing →</button>
              <button type="button" className="textlink" style={{ fontSize: 13 }} onClick={() => { setGoalText(''); ls.set(goalKey, ''); setStage('write'); }}>Skip</button>
            </div>
          </form>
        </section>
      )}

      {stage === 'scene' && (
        <section className="stage">
          <div className="stage-head">
            <div className="icon-badge" dangerouslySetInnerHTML={{ __html: artSvg(slug) }} />
            <h3>{s.bigQuestion || dec.q}</h3>
            {!s.bigQuestion && dec.why && <p className="sub">{dec.why}</p>}
          </div>
          {resumeMode ? (
            <div className="stack" style={{ maxWidth: 480, margin: '0 auto', gap: 14 }}>
              <p className="sub">You have an unfinished draft for this prompt.</p>
              <div className="row">
                <button className="big primary" type="button" onClick={() => setStage('write')}>Continue your draft →</button>
                <button type="button" className="quiet" onClick={() => {
                  setText(''); setContext(''); setSignal(null); setStartedAt(null);
                  ls.del(draftKey); setResumeMode(false);
                }}>Start fresh</button>
              </div>
              {pastMine && <p className="note center"><button type="button" className="textlink" onClick={() => { setMine(pastMine); setStage(map ? 'map' : 'waiting'); }}>See your last story →</button></p>}
            </div>
          ) : (
            <>
              {s.ask ? (
                <form className="ask" onSubmit={(e) => { e.preventDefault(); if (context.trim()) setStage(isTwoRound && s.goalStep ? 'goal1' : 'write'); }}>
                  <label htmlFor="ask">{s.ask.label}</label>
                  <input id="ask" autoFocus value={context} maxLength={140} onChange={(e) => setContext(e.target.value)} placeholder={s.ask.placeholder} />
                  <p className="note">One line is enough. It sets the scene for your story.</p>
                  <div className="center"><button className="big primary" type="submit" disabled={!context.trim()}>Write for {minutes} minutes →</button></div>
                </form>
              ) : (
                <>
                  <div className="twoways">
                    <div className="way">
                      <span className="kicker">Already have something in mind?</span>
                      <button className="big primary" type="button" onClick={() => { setSignal(null); setStage(isTwoRound && s.goalStep ? 'goal1' : 'write'); }}>Write for {minutes} minutes →</button>
                    </div>
                    <div className="way">
                      <span className="kicker">Want a nudge?</span>
                      <p className="sub">Pick a signal below. Signals are made-up glimpses of how this could change. They're there to get you imagining, not to tell you what to write.</p>
                    </div>
                  </div>
                  <div className="signals">
                    {s.signals.map((g, i) => (
                      <button key={i} type="button" className="sigcard" style={{ '--i': i }} onClick={() => { setSignal(g); setStage(isTwoRound && s.goalStep ? 'goal1' : 'write'); }}>
                        <svg className="sig-art" viewBox="0 0 100 92" dangerouslySetInnerHTML={{ __html: signalIcon(g.type) }} />
                        {g.type && <span className="sig-type">{g.type}</span>}
                        <span>{g.text}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {pastMine && <p className="note center" style={{ marginTop: 14 }}><button type="button" className="textlink" onClick={() => { setMine(pastMine); setStage(map ? 'map' : 'waiting'); }}>See your last story →</button></p>}
            </>
          )}
        </section>
      )}

      {stage === 'write' && (
        <section className="stage">
          {r2Open && (
            <div className="timer-banner" role="status" style={{ marginBottom: 10, background: 'var(--frame)' }}>
              Round 2 is open. Finish story 1 in the next 2 minutes.
              {text.trim().length >= 20 && (
                <button type="button" className="textlink" style={{ marginLeft: 12, fontSize: 13 }}
                  onClick={() => { setR2Open(false); if (!mine) { const d2 = ls.get(draft2Key); if (d2?.text) setR2Text(d2.text); setStage('write2'); } }}>
                  Write story 2 →
                </button>
              )}
            </div>
          )}
          <div className="stage-head" style={{ marginBottom: 10 }}>
            {(s.bigQuestion || dec.q) && <p className="kicker">{s.bigQuestion || dec.q}</p>}
            {(() => {
              if (!r1Lead) return null;
              const raw = r1Lead.split('. ');
              const parts = raw.length > 1
                ? raw.map((p, i) => i < raw.length - 1 ? p + '.' : p).filter(Boolean)
                : [r1Lead];
              if (parts.length <= 1) return <p className="scene">{r1Lead}</p>;
              return (
                <div className="scene-block">
                  {parts.map((line, i) => <p key={i} className={i === 0 ? 'scene scene-ctx' : 'scene'}>{line}</p>)}
                </div>
              );
            })()}
            {s.ask && context && <p className="note center" style={{ marginTop: 4 }}><button type="button" className="textlink change" onClick={() => setStage('scene')}>Change</button></p>}
            <p className="anchor">{ANCHOR}</p>
          </div>
          {signal && (
            <div className="pinned">
              <svg viewBox="0 0 100 92" dangerouslySetInnerHTML={{ __html: signalIcon(signal.type) }} />
              <div><div className="sig-type kicker">{signal.type}</div>{signal.text}
                <div className="row" style={{ marginTop: 8 }}><button type="button" className="textlink change" onClick={() => setStage('scene')}>Pick another</button><button type="button" className="textlink change" onClick={() => setSignal(null)}>Write without it</button></div></div>
            </div>
          )}
          <div className="rules"><span>Don't plan it</span><span>Don't make it good</span><span>Anything is valid</span><span>Keep going</span></div>
          {timerBanner && <div className="timer-banner" role="status" aria-live="polite">{timerBanner}</div>}
          {!startedAt && !(isSession && sharedEnd) ? (
            <div className="center" style={{ marginTop: 26, gap: 14 }}>
              <button className="big primary" type="button" onClick={startWriting}>Start my {minutes} minutes</button>
              <button type="button" className="textlink" onClick={toggleMic}>Or speak it instead 🎙</button>
              {testMode && (
                <button type="button" className="quiet" onClick={() => {
                  const story = TEST_STORIES[fillIdx % TEST_STORIES.length];
                  setText(story);
                  setFillIdx((f) => f + 1);
                  setStartedAt(Date.now());
                }}>Fill with a sample story</button>
              )}
            </div>
          ) : (
            <>
              <div className="writebar">
                <span className={'timer' + (!isPaused && end && left < 60000 ? ' low' : '') + (isPaused ? ' paused' : '')} aria-live="off">{isPaused ? '⏸ ' + mmss(left) : over ? '00:00' : mmss(left)}</span>
                <span className="row">
                  <span className="note">{words} words</span>
                  <button type="button" className={'quiet mic' + (listening ? ' live' : '')} onClick={toggleMic}>{listening ? 'Listening… tap to stop' : 'Speak 🎙'}</button>
                </span>
              </div>
              <textarea ref={taRef} className="page" aria-label="Your story" value={text} onChange={(e) => { setText(e.target.value); if (!startedAt) setStartedAt(Date.now()); }} placeholder="I wake up and the first thing I see is…" />
              {drift && <p className="nudge">Stay in the scene. What are you doing right now?</p>}
              {over && <p className="nudge">Time. Finish your sentence, then give it a name.</p>}
              {testMode && (
                <div style={{ marginTop: 6, textAlign: 'center' }}>
                  <button type="button" className="quiet" onClick={() => {
                    setText(TEST_STORIES[fillIdx % TEST_STORIES.length]);
                    setFillIdx((f) => f + 1);
                    if (!startedAt) setStartedAt(Date.now());
                  }}>Fill with a sample story</button>
                </div>
              )}
              <div className="center" style={{ marginTop: 18 }}>
                <button className="big" type="button" disabled={!testMode && text.trim().length < 20} onClick={() => { if (recRef.current) recRef.current.stop(); setStage('name'); }}>I'm done writing →</button>
              </div>
            </>
          )}
          {msg && <p className="note center" style={{ marginTop: 10 }}>{msg}</p>}
        </section>
      )}

      {stage === 'name' && (
        <section className="stage narrow">
          {r2Open && (
            <div className="timer-banner" role="status" style={{ marginBottom: 10, background: 'var(--frame)' }}>
              Round 2 is open. Finish story 1 in the next 2 minutes.
            </div>
          )}
          <div className="stage-head">
            <h3>Give this future a name.</h3>
            <p className="sub">Three to five words. What you'd call this world.</p>
          </div>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <input autoFocus aria-label="Scenario headline" value={headline} maxLength={80} onChange={(e) => setHeadline(e.target.value)} placeholder="The quiet takeover" style={{ font: "400 24px var(--title)", textAlign: 'center' }} />
            <div>
              <label htmlFor="nm">{isSession ? 'Name on the shared screen (optional)' : 'Your name (optional)'}</label>
              <input id="nm" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Leave blank to stay anonymous" />
            </div>
            {(s.roles || DEFAULT_ROLES).length > 0 && (
              <div>
                <label htmlFor="fl-role">Your role (optional)</label>
                <select id="fl-role" value={role} onChange={(e) => setRole(e.target.value)}
                  style={{ minHeight: 44, fontSize: 16, padding: '0 12px' }}>
                  <option value="">—</option>
                  {(s.roles || DEFAULT_ROLES).map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
            )}
            <label className="check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Let others read my full story on the map (your name shows only if you add one)</label>
            <div className="hp" aria-hidden="true"><input tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} /></div>
            <div className="center" style={{ gap: 10, marginTop: 8 }}>
              <button className="big primary" type="submit" disabled={submitting}>{submitting ? 'Placing your story…' : 'Place my story on the map'}</button>
              <button type="button" className="textlink" disabled={submitting} onClick={() => setStage('write')}>Back to my story</button>
            </div>
            {msg && <p className="warn center">{msg}</p>}
          </form>
        </section>
      )}

      {stage === 'placing' && (
        <section className="stage placing">
          <svg viewBox="0 0 180 180" aria-hidden="true">
            {[34, 54, 74, 88].map((r, i) => <ellipse key={i} cx="90" cy="90" rx={r} ry={r * 0.55} fill="none" stroke={i % 2 ? '#79998b' : '#afbeb1'} strokeWidth="1.5" />)}
            <circle cx="90" cy="90" r="8" fill="#a72f39" />
          </svg>
          <h3>Placing your story…</h3>
          <LoadingBar stages={PLACING_STAGES} />
        </section>
      )}

      {stage === 'mark' && mine && (
        <section className="stage">
          <div className="stage-head" style={{ marginBottom: 16 }}>
            <p className="kicker">Your first story</p>
            <h3>Which of these would you still want if the goal never happened?</h3>
            <p className="sub" style={{ marginTop: 6 }}>Tap 2 or 3. These are what we'll test next.</p>
          </div>
          <div className="mark-list">
            {splitSentences(mine.story.body).map((sentence, i) => {
              const isSel = markedLines.includes(sentence);
              const atLimit = markedLines.length >= 3;
              const dimmed = atLimit && !isSel;
              return (
                <button key={i} type="button"
                  className={'mark-row' + (isSel ? ' selected' : '') + (dimmed ? ' dimmed' : '')}
                  disabled={dimmed}
                  onClick={() => setMarkedLines((prev) => {
                    if (prev.includes(sentence)) return prev.filter((s) => s !== sentence);
                    if (prev.length >= 3) return prev;
                    return [...prev, sentence];
                  })}>
                  {isSel && <span className="mark-check" aria-hidden="true">✓</span>}
                  <span className="mark-text">{sentence}</span>
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, marginTop: 16 }}>
            <button className="big primary" type="button" disabled={markedLines.length < 1} onClick={() => {
              const marked = markedLines.slice(0, 3);
              ls.set(marksKey, marked);
              marksDoneRef.current = true;
              if (marked.length > 0) {
                fetch(`/api/stories/${mine.story.id}`, {
                  method: 'PATCH', headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ token: mine.token, marked }),
                }).catch(() => {});
              }
              setR2Open(false);
              setStage('write2');
            }}>Continue {markedLines.length > 0 ? `(${markedLines.length} of 3 picked)` : ''} →</button>
            <button className="textlink" type="button" onClick={() => {
              ls.set(marksKey, []);
              marksDoneRef.current = true;
              setR2Open(false);
              setStage('write2');
            }}>Skip</button>
          </div>
          {msg && <p className="note center" style={{ marginTop: 10 }}>{msg}</p>}
        </section>
      )}

      {(stage === 'write2' || (stage === 'mark' && !mine)) && (
        <section className="stage">
          <div className="stage-head" style={{ marginBottom: 10 }}>
            {s.rounds?.[1]?.label && <p className="kicker">{s.rounds[1].label}</p>}
            {(s.rounds?.[1]?.prompt || s.bigQuestion || dec.q) && (
              <p className="scene">{s.rounds?.[1]?.prompt || s.bigQuestion || dec.q}</p>
            )}
            {!mine && <p className="note" style={{ marginTop: 6 }}>You missed Round 1, so there's no comparison this time.</p>}
            <p className="anchor">{ANCHOR}</p>
          </div>
          {timerBanner && <div className="timer-banner" role="status" aria-live="polite">{timerBanner}</div>}
          <div className="writebar">
            <span className={'timer' + (!isPaused && end && left < 60000 ? ' low' : '') + (isPaused ? ' paused' : '')} aria-live="off">
              {isPaused ? '⏸ ' + mmss(left) : over ? '00:00' : mmss(left)}
            </span>
            <span className="row">
              <span className="note">{r2Text.trim() ? r2Text.trim().split(/\s+/).length : 0} words</span>
              <button type="button" className={'quiet mic' + (listening ? ' live' : '')} onClick={() => toggleMic(true)}>{listening ? 'Listening… tap to stop' : 'Speak 🎙'}</button>
            </span>
          </div>
          {testMode && (
            <div style={{ marginTop: 4, textAlign: 'center' }}>
              <button type="button" className="quiet" onClick={() => {
                const story = TEST_STORIES[fillIdx % TEST_STORIES.length];
                setR2Text(story);
                setR2Headline('The quiet pivot');
                setFillIdx((f) => f + 1);
              }}>Fill with a sample story</button>
            </div>
          )}
          {mine && (
            <details className="r1-collapse" open={r1Expanded} onToggle={(e) => setR1Expanded(e.currentTarget.open)}>
              <summary>Your first story</summary>
              <div className="r1-body"><p>{mine.story.body}</p></div>
            </details>
          )}
          {markedLines.length > 0 && (
            <details className="marks-collapse">
              <summary>Lines you marked</summary>
              <div className="marks-body">
                <p className="marks-hint">Try to keep these if they still fit.</p>
                <ul className="marks-list">{markedLines.map((line, i) => <li key={i}>{line}</li>)}</ul>
              </div>
            </details>
          )}
          <textarea ref={taRef} className="page" aria-label="Your round 2 story" value={r2Text} onChange={(e) => setR2Text(e.target.value)} placeholder="I wake up and the first thing I see is…" />
          <div className="rules"><span>Don't plan it</span><span>Don't make it good</span><span>Anything is valid</span><span>Keep going</span></div>
          <div className="write-submit-bar">
            <button className="big" type="button" disabled={r2Text.trim().length < 20} onClick={() => { if (recRef.current) recRef.current.stop(); setStage('name2'); }}>I'm done writing →</button>
          </div>
          {msg && <p className="note center" style={{ marginTop: 10 }}>{msg}</p>}
        </section>
      )}

      {stage === 'name2' && (
        <section className="stage narrow">
          <div className="stage-head">
            <h3>Give this future a name.</h3>
            <p className="sub">Three to five words. What you'd call this world.</p>
          </div>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); submitR2(); }}>
            <input autoFocus aria-label="Scenario headline" value={r2Headline} maxLength={80} onChange={(e) => setR2Headline(e.target.value)} placeholder="The quiet pivot" style={{ font: "400 24px var(--title)", textAlign: 'center' }} />
            <label className="check"><input type="checkbox" checked={r2Shared} onChange={(e) => setR2Shared(e.target.checked)} /> Let others read this story too</label>
            <div className="center" style={{ gap: 10, marginTop: 8 }}>
              <button className="big primary" type="submit" disabled={r2Submitting}>{r2Submitting ? 'Placing your story…' : 'Place this story on the map'}</button>
              <button type="button" className="textlink" disabled={r2Submitting} onClick={() => setStage('write2')}>Back to my story</button>
            </div>
            {msg && <p className="warn center">{msg}</p>}
          </form>
        </section>
      )}

      {stage === 'placing2' && (
        <section className="stage placing">
          <svg viewBox="0 0 180 180" aria-hidden="true">
            {[34, 54, 74, 88].map((r, i) => <ellipse key={i} cx="90" cy="90" rx={r} ry={r * 0.55} fill="none" stroke={i % 2 ? '#79998b' : '#afbeb1'} strokeWidth="1.5" />)}
            <circle cx="90" cy="90" r="8" fill="#a72f39" />
          </svg>
          <h3>Placing your round 2 story…</h3>
          <LoadingBar stages={PLACING_STAGES} />
        </section>
      )}

      {stage === 'waiting' && (
        <section className="stage center" style={{ gap: 16, paddingTop: 30 }}>
          <h3>Your story is in. Look up at the screen.</h3>
          <p className="sub">Your dot shows up here when the map is shared.</p>
          {mine && <div className="peek narrow" style={{ textAlign: 'left' }}>{mine.story.headline && <strong>{mine.story.headline}</strong>}<p className="storytext">{mine.story.body}</p></div>}
        </section>
      )}

      {(stage === 'map' || stage === 'think' || stage === 'end') && map && map.axes && (
        <section className="stage mapgrid" data-stage={stage}>
          <div>
            {isTwoRound && (
              <div className="round-seg" style={{ maxWidth: 300, margin: '0 auto 12px' }}>
                {[['1', 'Round 1'], ['both', 'Both'], ['2', 'Round 2']].map(([v, label]) => (
                  <button key={v} type="button" className={'round-seg-btn' + (roundFilter === v ? ' on' : '')} onClick={() => setRoundFilter(v)}>{label}</button>
                ))}
              </div>
            )}
            <div ref={mapRef} className={showMap ? '' : 'map-collapsed'}>
              <StoryMap axes={map.axes} quads={map.quads} quadrants={map.quadrants} points={displayPoints} background={map.background || []}
                youId={mine && mine.story.id} youId2={mine2 && mine2.story.id} selId={peek} reveal={reveal}
                onSelect={(pid) => setPeek(pid === peek ? null : pid)}
                arrowFor={!isMidR2 && drawing && mine ? mine.story.id : null} onArrow={setArrow}
                pastArrowEnds={pastArrows.length ? pastArrows : undefined}
                sessionRoles={s && s.roles} />
            </div>
            {/* Legend — only once an arrow or stays decision exists */}
            {me && (me.arrow || me.stays) && (
              <p style={{ font: '12px var(--body)', color: 'var(--sage)', margin: '8px 4px 2px' }}>● You  → where you'd rather be</p>
            )}
            {/* Controls row: Redraw left, Hide map right */}
            {(stage === 'think' || stage === 'end') && (
              <div className="map-controls-row">
                <span>
                  {!isMidR2 && mine && me && me.x != null && (
                    <button type="button" className="textlink" onClick={tryAnotherDirection}>Redraw arrow ↺</button>
                  )}
                </span>
                <button type="button" className="textlink map-toggle" onClick={() => setShowMap(v => !v)}>
                  {showMap ? 'Hide map' : 'Show map ↓'}
                </button>
              </div>
            )}
            {/* Write another — stays under map */}
            {!isMidR2 && !isSession && stage === 'end' && (
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 10 }}>
                <button type="button" className="textlink" style={{ fontSize: 13 }} onClick={restart}>Write another ↺</button>
              </div>
            )}
            {/* Mobile-only drawing controls appear directly under the map */}
            {stage === 'map' && !isMidR2 && drawing && (
              <div className="draw-mobile-hint">
                <p className="nudge">Tap or drag on the map to where you'd rather be. Anywhere you like.</p>
                <div className="row">
                  <button type="button" onClick={stay}>I'd stay here</button>
                  <button type="button" className="quiet" onClick={() => setDrawing(false)}>Cancel</button>
                </div>
              </div>
            )}
            {/* Compare card — shown from map stage onward once both stories submitted */}
            {!isMidR2 && ['map', 'think', 'end'].includes(stage) && mine2 && mine && (() => {
              const flip = mine2.story?.flip;
              const retryFlip = async () => {
                setFlipLoading(true); setFlipError(false);
                try {
                  const r = await fetch(`/api/stories/${mine2.story.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: mine2.token, retry_flip: true }) });
                  const j = await r.json();
                  if (j.flip) { const upd = { ...mine2, story: { ...mine2.story, flip: j.flip } }; setMine2(upd); ls.set(mine2Key, upd); }
                  else setFlipError(true);
                } catch { setFlipError(true); }
                finally { setFlipLoading(false); }
              };
              if (flipLoading) return <div key="fl" className="flip-wrap" style={{ marginTop: 12 }}><div className="flip-loading">Comparing your two stories…</div></div>;
              const flipIsEmpty = flip && !flip.survived?.length && !flip.disappeared?.length && !flip.appeared?.length && !flip.marked_survived?.length;
              if (!flip || flipError || flipIsEmpty) return (
                <div key="fe" className="flip-wrap" style={{ marginTop: 12 }}>
                  <div className="flip-error">
                    <span className="note">Couldn't compare. Try again</span>
                    <button type="button" className="quiet" onClick={retryFlip}>Retry</button>
                  </div>
                </div>
              );
              const r1Label = s.rounds?.[0]?.label || 'Story 1';
              const r2Label = s.rounds?.[1]?.label || 'Story 2';
              const markedSurvivedData = flip.marked_survived;
              const hasMarks = Array.isArray(markedSurvivedData) && markedSurvivedData.length > 0;
              let markedKept = [], markedGone = [], survivedUnmarked = [];
              if (hasMarks) {
                markedKept = markedSurvivedData.filter((m) => m.survived).map((m) => m.line);
                markedGone = markedSurvivedData.filter((m) => !m.survived).map((m) => m.line);
                const markedSet = new Set(markedSurvivedData.map((m) => m.line));
                survivedUnmarked = (flip.survived || []).filter((s) => !markedSet.has(s)).slice(0, 3);
              }
              const survived = hasMarks ? [] : (flip.survived || []).slice(0, 4);
              const disappeared = hasMarks ? [] : (flip.disappeared || []).slice(0, 3);
              const appeared = hasMarks ? [] : (flip.appeared || []).slice(0, 3);
              const allItems = hasMarks
                ? [...markedKept, ...markedGone, ...survivedUnmarked]
                : [...survived, ...disappeared, ...appeared];
              const grDPicking = !!(s.goalStep && grPhase === 'D' && !pickedLine);
              const grDPicked = !!(s.goalStep && grPhase === 'D' && pickedLine);
              return (
                <div key="ft" className="cmp-card">
                  <p className="cmp-intro">Two different years help you see what you care about.</p>

                  {/* Phase D — collapsed: show only the picked line + care input */}
                  {grDPicked ? (
                    <div className="gr-section">
                      <p className="cmp-both-head" style={{ marginBottom: 0 }}>Pick one line. What does it say you care about?</p>
                      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                        <span style={{ flex: 1, font: '400 15px/1.4 var(--body)', color: 'var(--paper)' }}>{pickedLine}</span>
                        <button type="button" className="textlink change" onClick={() => setPickedLine(null)}>Change</button>
                      </div>
                      <input value={care} maxLength={80} placeholder="calm, time with my kids, making things"
                        onChange={(e) => setCare(e.target.value)}
                        style={{ fontSize: 16 }} aria-label="What it says you care about" />
                      <div className="row">
                        <button type="button" className="primary" disabled={grSaving} onClick={async () => {
                          setGrSaving(true);
                          try {
                            await fetch(`/api/stories/${mine2.story.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: mine2.token, picked_line: pickedLine, care: care.trim() }) });
                            const upd = { ...mine2, story: { ...mine2.story, picked_line: pickedLine, care: care.trim() } };
                            setMine2(upd); ls.set(mine2Key, upd); setGrPhase('E');
                          } catch {}
                          setGrSaving(false);
                        }}>Next →</button>
                        <button type="button" className="textlink" style={{ fontSize: 13 }} onClick={() => setGrPhase('done')}>Skip →</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {hasMarks ? (
                        <>
                          {markedKept.length > 0 && (
                            <div>
                              <p className="cmp-both-head">Marked and still there</p>
                              {grDPicking ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  {markedKept.map((item, i) => <button key={i} type="button" className="cmp-item-btn" onClick={() => setPickedLine(item)}>{item}</button>)}
                                </div>
                              ) : (
                                <ul className="cmp-both-list">{markedKept.map((item, i) => <li key={i}>{item}</li>)}</ul>
                              )}
                              {!grDPicking && <p className="note" style={{ marginTop: 4 }}>These may be what you value.</p>}
                            </div>
                          )}
                          {markedGone.length > 0 && (
                            <div>
                              <p className="cmp-only-head">Marked, gone without the goal</p>
                              {grDPicking ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  {markedGone.map((item, i) => <button key={i} type="button" className="cmp-item-btn" onClick={() => setPickedLine(item)}>{item}</button>)}
                                </div>
                              ) : (
                                <ul className="cmp-only-list">{markedGone.map((item, i) => <li key={i}>{item}</li>)}</ul>
                              )}
                              {!grDPicking && <p className="note" style={{ marginTop: 4 }}>These may be what you wanted from the goal.</p>}
                            </div>
                          )}
                          {survivedUnmarked.length > 0 && (
                            <div>
                              <p className="cmp-both-head">Showed up in both, not marked</p>
                              {grDPicking ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  {survivedUnmarked.map((item, i) => <button key={i} type="button" className="cmp-item-btn" onClick={() => setPickedLine(item)}>{item}</button>)}
                                </div>
                              ) : (
                                <ul className="cmp-both-list">{survivedUnmarked.map((item, i) => <li key={i}>{item}</li>)}</ul>
                              )}
                              {!grDPicking && <p className="note" style={{ marginTop: 4 }}>You didn't mark these. Do they matter?</p>}
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          {survived.length > 0 && (
                            <div>
                              <p className="cmp-both-head">Showed up in both</p>
                              {grDPicking ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  {survived.map((item, i) => <button key={i} type="button" className="cmp-item-btn" onClick={() => setPickedLine(item)}>{item}</button>)}
                                </div>
                              ) : (
                                <ul className="cmp-both-list">{survived.map((item, i) => <li key={i}>{item}</li>)}</ul>
                              )}
                            </div>
                          )}
                          {disappeared.length > 0 && (
                            <div>
                              <p className="cmp-only-head">Only in: {r1Label}</p>
                              {grDPicking ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  {disappeared.map((item, i) => <button key={i} type="button" className="cmp-item-btn" onClick={() => setPickedLine(item)}>{item}</button>)}
                                </div>
                              ) : (
                                <ul className="cmp-only-list">{disappeared.map((item, i) => <li key={i}>{item}</li>)}</ul>
                              )}
                            </div>
                          )}
                          {appeared.length > 0 && (
                            <div>
                              <p className="cmp-only-head">Only in: {r2Label}</p>
                              {grDPicking ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  {appeared.map((item, i) => <button key={i} type="button" className="cmp-item-btn" onClick={() => setPickedLine(item)}>{item}</button>)}
                                </div>
                              ) : (
                                <ul className="cmp-only-list">{appeared.map((item, i) => <li key={i}>{item}</li>)}</ul>
                              )}
                            </div>
                          )}
                        </>
                      )}
                      {grDPicking && allItems.length > 0 && (
                        <p style={{ margin: 0, textAlign: 'right' }}>
                          <button type="button" className="textlink" style={{ fontSize: 13 }} onClick={() => setGrPhase('done')}>Skip →</button>
                        </p>
                      )}
                    </>
                  )}

                  {/* E: new goal */}
                  {s.goalStep && grPhase === 'E' && (
                    <div className="gr-section">
                      {goalText && <p className="gr-prev">Your goal: {goalText}</p>}
                      <p className="cmp-both-head" style={{ marginBottom: 0 }}>Rewrite it so it starts from what you care about.</p>
                      <input autoFocus value={newGoal} maxLength={200}
                        placeholder="I want to be calm at home, so I'll write before work."
                        onChange={(e) => setNewGoal(e.target.value)}
                        style={{ fontSize: 16 }} aria-label="Your rewritten goal" />
                      <div className="row">
                        <button type="button" className="primary" disabled={!newGoal.trim() || grSaving} onClick={async () => {
                          setGrSaving(true);
                          try {
                            await fetch(`/api/stories/${mine2.story.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: mine2.token, new_goal: newGoal.trim() }) });
                            const upd = { ...mine2, story: { ...mine2.story, new_goal: newGoal.trim() } };
                            setMine2(upd); ls.set(mine2Key, upd); setGrPhase('result');
                          } catch {}
                          setGrSaving(false);
                        }}>Save</button>
                        <button type="button" className="textlink" style={{ fontSize: 13 }} onClick={() => setGrPhase('done')}>Skip →</button>
                      </div>
                    </div>
                  )}

                  {/* Result after E */}
                  {s.goalStep && grPhase === 'result' && newGoal && (
                    <div className="gr-section">
                      <div className="gr-result">
                        {goalText && (
                          <div>
                            <span className="gr-result-label">You started with</span>
                            <p className="gr-result-text" style={{ color: 'var(--muted)', fontSize: 15 }}>{goalText}</p>
                          </div>
                        )}
                        <div>
                          <span className="gr-result-label">Now</span>
                          <p className="gr-result-text">{newGoal}</p>
                        </div>
                        <div className="row">
                          <button type="button" className="ghost" onClick={() => {
                            navigator.clipboard?.writeText(newGoal).catch(() => {});
                          }}>Copy</button>
                          <button type="button" className="textlink" style={{ fontSize: 13 }} onClick={() => setGrPhase('E')}>Edit</button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
          <div className="side">
            {isMidR2 && (
              <div className="stack" style={{ gap: 14, padding: '12px 0' }}>
                <p className="sub" style={{ margin: 0 }}>Round 2 is next. Keep this page open.</p>
                <button className="big primary" type="button" onClick={() => { const d2 = ls.get(draft2Key); if (d2?.text) setR2Text(d2.text); setR2Shared(mine?.story?.shared ?? false); setR2Open(false); goToWrite2(); }}>
                  Write Round 2 →
                </button>
              </div>
            )}
            {testParam && testMode && isTwoRound && mine && !mine2 && clientRound === 1 && (
              <div className="stack" style={{ gap: 14, padding: '12px 0' }}>
                <button className="big primary" type="button" onClick={() => {
                  const d2 = ls.get(draft2Key); if (d2?.text) setR2Text(d2.text);
                  setR2Shared(mine?.story?.shared ?? false);
                  setClientRound(2); clientRoundRef.current = 2;
                  goToWrite2();
                }}>
                  Test: start Round 2
                </button>
              </div>
            )}
            {!isMidR2 && stage === 'map' && me && me.x != null && (
              <div className="landed" ref={drawAreaRef}>
                {!grInProgress && (
                  <ResultCard
                    axes={map.axes}
                    quadrants={map.quadrants}
                    quads={map.quads}
                    x={me.x}
                    y={me.y}
                    arrow={me.arrow}
                    kicker="YOUR STORY LANDED IN"
                  />
                )}
                {!grInProgress && !drawing && (
                  <div className="stack" style={{ marginTop: 6 }}>
                    <button className="big primary" type="button" onClick={() => { setDrawing(true); setPeek(null); scrollToMap(); }}>{me.arrow || me.stays ? 'Redraw my arrow' : "Draw where you'd rather be"}</button>
                  </div>
                )}
                {drawing && (
                  <div className="stack draw-desktop-hint" style={{ marginTop: 6 }}>
                    <p className="nudge">Tap or drag on the map to where you'd rather be. Anywhere you like.</p>
                    <div className="row">
                      <button type="button" onClick={stay}>I'd stay here</button>
                      <button type="button" className="quiet" onClick={() => setDrawing(false)}>Cancel</button>
                    </div>
                  </div>
                )}
                {!grInProgress && (
                  <label className="check" style={{ marginTop: 8 }}>
                    <input type="checkbox" checked={sharedStory} onChange={(e) => toggleShared(e.target.checked)} />
                    Let others read my full story
                  </label>
                )}
              </div>
            )}
            {!isMidR2 && stage === 'map' && me && me.x == null && <p className="sub">Your story is saved but not placed yet. {msg}</p>}
            {stage === 'map' && s && s.kind === 'visitor' && (
              <p className="note" style={{ borderTop: '1px solid var(--frame)', paddingTop: 10, marginTop: 2 }}>
                Your own map. When others bring this decision, they'll appear here.
              </p>
            )}

            {!isMidR2 && stage === 'think' && (myQsLoading || myQs.length > 0) && (
              <div className="qcard" key={myQsLoading ? 'loading' : qi}>
                {myQsLoading ? (
                  <LoadingBar stages={QUESTIONS_STAGES} />
                ) : (
                  <>
                    {qi === 0 && me && (me.arrow || me.stays) && map && map.axes && (
                      <p className="context-line" style={{ font: '13px var(--body)', color: 'var(--sage)', margin: '0 0 10px' }}>
                        {directionContext(map.axes, me)}
                      </p>
                    )}
                    <div className="qdots">
                      {myQs.map((_, i) => <span key={i} className={i <= qi ? 'on' : ''} />)}
                    </div>
                    <p className="q">{renderQ(myQs[qi])}</p>
                    {!isSession && <textarea rows={3} aria-label="Your notes (only on this device)" placeholder="Jot it down. Only you can see this." value={notes[qi] || ''} onChange={(e) => note(qi, e.target.value)} />}
                    <div className="row">
                      {qi > 0 && <button type="button" className="quiet" onClick={() => setQi(qi - 1)}>Back</button>}
                      {qi < myQs.length - 1
                        ? <button type="button" onClick={() => setQi(qi + 1)}>Next question</button>
                        : <button type="button" onClick={() => setStage('end')}>Done</button>}
                    </div>
                  </>
                )}
              </div>
            )}

            {!isMidR2 && stage === 'end' && (
              <div className="stack">
                {/* Questions appear first, as swipeable cards, before analysis/email */}
                {!qCardDismissed && (myQsLoading || myQs.length > 0) && (
                  <div className="qcard" key={myQsLoading ? 'loading' : qi}>
                    {myQsLoading ? (
                      <LoadingBar stages={QUESTIONS_STAGES} />
                    ) : (
                      <>
                        {qi === 0 && me && (me.arrow || me.stays) && map && map.axes && (
                          <p className="context-line" style={{ font: '13px var(--body)', color: 'var(--sage)', margin: '0 0 10px' }}>
                            {directionContext(map.axes, me)}
                          </p>
                        )}
                        <div className="qdots">
                          {myQs.map((_, i) => <span key={i} className={i <= qi ? 'on' : ''} />)}
                        </div>
                        <p className="q">{renderQ(myQs[qi])}</p>
                        {!isSession && <textarea rows={3} aria-label="Your notes (only on this device)" placeholder="Jot it down. Only you can see this." value={notes[qi] || ''} onChange={(e) => note(qi, e.target.value)} />}
                        <div className="row">
                          {qi > 0 && <button type="button" className="quiet" onClick={() => setQi(qi - 1)}>Back</button>}
                          {qi < myQs.length - 1
                            ? <button type="button" onClick={() => setQi(qi + 1)}>Next question</button>
                            : <button type="button" onClick={() => setQCardDismissed(true)}>Done</button>}
                        </div>
                      </>
                    )}
                  </div>
                )}
                <h3>A narrative only runs if nothing interrupts it.</h3>
                <p className="sub">You just drew the interrupt.</p>
                {mine && (
                  <div style={{ borderTop: '1px solid var(--frame)', paddingTop: 14, marginTop: 2 }}>
                    <p style={{ font: '14px var(--body)', color: 'var(--sage)', margin: '0 0 10px' }}>
                      Did drawing the arrow change how you see this decision?
                    </p>
                    {arrowEffect ? (
                      <p style={{ font: '13px var(--body)', color: 'var(--sage)', margin: 0 }}>You said: {arrowEffect}</p>
                    ) : (
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        {['Yes', 'A little', 'No'].map((v) => (
                          <button key={v} type="button" className="ghost" style={{ fontSize: 14 }} onClick={() => saveArrowEffect(v)}>{v}</button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <p className="note workshop-note" style={{ marginTop: 4 }}>Facing this decision as a team? <a className="textlink" href="https://engineering-workshops.themohammadkhan.com/?utm_source=story-map">Run it in a workshop →</a></p>
                <div className="reading-panel">
                  {readingStage === 'idle' && (
                    <button type="button" className="endcard reading-cta" onClick={() => setReadingStage('picking')}>
                      <strong>Get your reading</strong>What your story reveals that you didn't plan to write.
                    </button>
                  )}
                  {readingStage === 'error' && (
                    <div className="stack">
                      <p className="warn" style={{ margin: 0 }}>{msg || 'Could not get reading.'}</p>
                      <div className="row">
                        <button type="button" className="big primary" onClick={fetchReading}>Try again</button>
                        <button type="button" className="quiet" onClick={() => setReadingStage('idle')}>Not now</button>
                      </div>
                    </div>
                  )}
                  {readingStage === 'picking' && (
                    <div className="stack">
                      <span className="kicker">Where are you with this decision?</span>
                      <div className="stage-picks">
                        {[['early', 'Just starting', "You're still figuring out what you want."],
                          ['mid', 'In the middle', "You've gone some distance. Not done yet."],
                          ['deep', 'Deep in it', "You've been here a long time. This is your world."]].map(([val, label, desc]) => (
                          <button key={val} type="button"
                            className={'stage-pick' + (readingStageVal === val ? ' on' : '')}
                            onClick={() => setReadingStageVal(val)}>
                            <strong>{label}</strong>{desc}
                          </button>
                        ))}
                      </div>
                      <div className="row">
                        <button type="button" className="big primary" disabled={!readingStageVal} onClick={fetchReading}>Read my story</button>
                        <button type="button" className="quiet" onClick={() => setReadingStage('idle')}>Not now</button>
                      </div>
                      {msg && <p className="warn">{msg}</p>}
                    </div>
                  )}
                  {readingStage === 'loading' && (
                    <div className="reading-loading">
                      <svg viewBox="0 0 180 180" aria-hidden="true">
                        {[34, 54, 74, 88].map((r, i) => <ellipse key={i} cx="90" cy="90" rx={r} ry={r * 0.55} fill="none" stroke={i % 2 ? '#79998b' : '#afbeb1'} strokeWidth="1.5" />)}
                        <circle cx="90" cy="90" r="8" fill="#a72f39" />
                      </svg>
                      <LoadingBar stages={READING_STAGES} />
                    </div>
                  )}
                  {readingStage === 'done' && readingResult && (() => {
                    const raw = readingResult.raw || '';
                    const chunks = ('## ' + raw.replace(/^\s*## /, '')).split(/\n(?=## )/);
                    const cards = chunks.map((chunk) => {
                      const nl = chunk.indexOf('\n');
                      const header = (nl === -1 ? chunk : chunk.slice(0, nl)).replace(/^## /, '').trim();
                      const body = nl === -1 ? '' : chunk.slice(nl + 1).trim();
                      return { header, body };
                    }).filter((s) => s.header && s.body.trim());
                    if (!cards.length) return <button type="button" className="quiet" onClick={() => setReadingStage('idle')}>Try getting your reading again</button>;
                    return (
                      <div>
                        <p className="note" style={{ margin: '0 0 10px', fontSize: 13 }}>The full reading will be in your email. Expand any section to read it now.</p>
                        <div className="reading-sections">
                          {cards.map((c, i) => (
                            <details key={i} className={'reading-section' + (c.header.startsWith('PART 3') ? ' highlight' : '')} open={i === 0}>
                              <summary>{c.header}</summary>
                              <div className="reading-body">{renderMd(c.body)}</div>
                            </details>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
                {mine && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16, borderTop: '1px solid var(--frame)', paddingTop: 18 }}>
                    <div className="panel" style={{ borderRadius: 12, padding: '20px 20px 18px' }}>
                      <div className="stack" style={{ gap: 12 }}>
                        <strong style={{ font: '400 20px var(--title)', color: 'var(--paper)', display: 'block' }}>Keep your story</strong>
                        {emailStatus === 'sent' ? (
                          <div>
                            <p className="ok" style={{ margin: 0 }}>Sent. Check your inbox.</p>
                            <p className="note" style={{ marginTop: 8, fontSize: 13 }}>Didn't receive it? Check spam, or <button type="button" className="textlink" onClick={() => setEmailStatus('idle')}>try a different email</button>.</p>
                          </div>
                        ) : emailStatus === 'sending' ? (
                          <LoadingBar stages={EMAIL_STAGES} />
                        ) : (
                          <form onSubmit={handleEmailSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                            <div>
                              <label htmlFor="em-email">Email</label>
                              <input id="em-email" type="email" value={emailAddr} onChange={(e) => setEmailAddr(e.target.value)}
                                placeholder="you@example.com" autoComplete="email" />
                            </div>
                            <label className="check">
                              <input type="checkbox" checked={emailFollowUp} onChange={(e) => setEmailFollowUp(e.target.checked)} />
                              Want me to follow up with you about this?
                            </label>
                            <div className="hp" aria-hidden="true">
                              <input tabIndex={-1} autoComplete="off" value={emailHp} onChange={(e) => setEmailHp(e.target.value)} />
                            </div>
                            <div>
                              <button className="big primary" type="submit" disabled={!emailAddr.trim()}>
                                Email it to me
                              </button>
                              {emailStatus === 'error' && <p className="warn" style={{ margin: '8px 0 0' }}>Couldn't send. Try again.</p>}
                            </div>
                            <p className="note" style={{ margin: 0 }}>We'll email your story and reading. No newsletter unless you ask.</p>
                          </form>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                {/* Try a different decision — bottom of end screen */}
                <div style={{ textAlign: 'center', paddingTop: 4 }}>
                  <a className="textlink" style={{ fontSize: 13 }} href="/">Try a different decision →</a>
                </div>
              </div>
            )}

            {peek && (() => {
              const p = points.find((x) => x.id === peek);
              if (!p || p.id === (mine && mine.story.id)) return null;
              return (
                <div className="peek">
                  <ResultCard
                    axes={map.axes}
                    quadrants={map.quadrants}
                    quads={map.quads}
                    x={p.x}
                    y={p.y}
                    arrow={p.arrow}
                    kicker="THIS STORY LANDED IN"
                  />
                  {p.headline && <strong style={{ font: '400 22px var(--title)', display: 'block', marginTop: 10 }}>{p.headline}</strong>}
                  {p.label && <span className="kicker">{p.label}</span>}
                  {p.body ? (
                    <>
                      {(p.context || p.signal) && <p className="note">{[p.context, p.signal].filter(Boolean).join(' · ')}</p>}
                      <p className="storytext">{p.body}</p>
                    </>
                  ) : (
                    <p className="note">This writer kept their story private.</p>
                  )}
                </div>
              );
            })()}
          </div>
        </section>
      )}
      {stage === 'end' && mine && <div className="fic-row"><FictioneeringBlock prefillEmail={emailAddr} /></div>}
      {stage === 'end' && <><TestimonialsFeatured /><TestimonialsWall /></>}
    </main>
  );
}
