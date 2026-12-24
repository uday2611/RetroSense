import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, Aperture, ArrowRight, Bell, Camera, Check,
  ChevronDown, Crosshair, Gauge, Menu, Pause,
  Play, RefreshCw, Settings2, Sparkles, X,
  Database, Download, Factory, FileText, Layers3, Search, TrendingUp, Wrench
} from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import './styles.css';
import './industrial.css';

import { EDGE, WS, hosted, session, request, prepareCapture, pauseCapture, stopCapture } from './transport';
type Point = [number, number];
type Mode = 'synthetic' | 'camera' | 'video';
type Status = 'fresh' | 'unreadable' | 'stale' | 'offline';
type Config = { id: string; name: string; minimum: number; maximum: number; unit: string; warning: number; critical: number; hysteresis: number; cooldown: number; demo: boolean };
type Calibration = Config & { roi: [number, number, number, number]; center: Point; minimum_tick: Point; maximum_tick: Point; clockwise: boolean };
type Reading = { event_id: string; captured_at: number; received_at: number; value: number | null; quality: number; status: Status; source: Mode; reason: string; processed_fps: number };
type Sample = Pick<Reading, 'captured_at' | 'value' | 'status' | 'quality'>;
type Analytics = { samples: number; window_seconds: number; updated_at: number | null; rate: number | null; eta: number | null; anomaly: number | null; reason: string };
type GaugeData = Config & { level: 'normal' | 'warning' | 'critical'; status: Status; latest: Reading | null; last_valid: Reading | null; age: number | null; history: Sample[]; analytics: Analytics };
type Alert = { id: string; gauge_id: string; name: string; captured_at: number; created_at: number; level: string; previous_level: string; value: number; unit: string; delivery: string };
type Snapshot = { server_time: number; gauges: GaugeData[]; events: Alert[]; browser_received_at?: number };
type EdgeState = { mode: Mode; demo_input: boolean; online: boolean; paused: boolean; error: string; width: number; height: number; fps: number; calibrations: Calibration[] };
type Answer = { provider?: string; intent?: string; answer: string; start: number | null; end: number; samples: number; evidence: { gauge: string; value: number; unit: string; time?: number; captured_at?: number; level?: string }[] };
const empty: Snapshot = { server_time: 0, gauges: [], events: [] };
const sourceNames: Record<Mode, string> = { synthetic: 'Synthetic demo', camera: 'Live camera', video: 'Prerecorded video' };
const statusNames: Record<Status, string> = { fresh: 'Live', unreadable: 'Unreadable', stale: 'Stale', offline: 'Offline' };
const formatTime = (t: number | null | undefined) => t ? new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
const formatValue = (v: number | null | undefined, decimals = 1) => v == null ? '—' : v.toFixed(decimals);
const ageText = (age: number | null) => age == null ? 'No valid reading' : age < 1 ? 'Just now' : age < 60 ? `${Math.floor(age)}s ago` : `${Math.floor(age / 60)}m ago`;

async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await request(url, body === undefined ? undefined : { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body) });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data.detail === 'string' ? data.detail : data.detail?.[0]?.msg || `Request failed (${response.status})`);
  }
  return response.json();
}

function useMonitoring() {
  const [snapshot, setSnapshot] = useState(empty);
  const [connected, setConnected] = useState(false);
  const [connectionError,setConnectionError] = useState('');
  useEffect(() => {
    let stopped = false, socket: WebSocket, retry: number;
    let applied = 0;
    const apply = (next: Snapshot) => {
      if (!stopped && next.server_time >= applied) {
        applied = next.server_time;
        setSnapshot({...next,browser_received_at:Date.now()/1000});
      }
    };
    const retryLater = () => {
      if (!stopped) { setConnected(false); retry = window.setTimeout(connect, 2500); }
    };
    const connect = async () => {
      try {
        apply(await api<Snapshot>('/api/snapshot'));
        if (!stopped) setConnectionError('');
        if (stopped) return;
        const ws = socket = new WebSocket(WS, session || []);
        ws.onopen = () => { if (!stopped) setConnected(true); };
        ws.onmessage = e => apply(JSON.parse(e.data));
        ws.onclose = retryLater;
        ws.onerror = () => ws.close();
      } catch (e) { if (!stopped) setConnectionError((e as Error).message); retryLater(); }
    };
    connect();
    return () => { stopped = true; clearTimeout(retry); socket?.close(); };
  }, []);
  return { snapshot, connected, connectionError };
}

function useEdge() {
  const [edge, setEdge] = useState<EdgeState | null>(null);
  const refresh = () => api<EdgeState>(`${EDGE}/edge/status`).then(setEdge).catch(() => setEdge(null));
  useEffect(() => { refresh(); const timer = setInterval(refresh, 1000); return () => clearInterval(timer); }, []);
  return {edge, refresh};
}

function Badge({children, tone = 'muted'}: {children: React.ReactNode; tone?: string}) {
  return <span className={`badge ${tone}`}><span className="badge-dot" />{children}</span>;
}

function Preview({edge, overlay = false, children}: {edge: EdgeState | null; overlay?: boolean; children?: React.ReactNode}) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let active = true, previous = '', pending = false;
    const update = async () => {
      if (pending) return;
      pending = true;
      try {
        const response = await request(`${EDGE}/edge/preview?overlay=${overlay}`, { cache: 'no-store' });
        if (response.ok && active) {
          const next = URL.createObjectURL(await response.blob());
          if (!active) { URL.revokeObjectURL(next); return; }
          setUrl(next);
          if (previous) URL.revokeObjectURL(previous);
          previous = next;
        }
      } catch { /* Local edge is offline. */ } finally { pending = false; }
    };
    update();
    const timer = setInterval(update, 350);
    return () => { active = false; clearInterval(timer); if (previous) URL.revokeObjectURL(previous); };
  }, [overlay, edge?.mode]);
  return <div className="preview" style={{aspectRatio: `${edge?.width || 960}/${edge?.height || 480}`}}>
    {edge?.online && url ? <img src={url} alt="Edge-camera preview" draggable={false} /> : <div className="preview-empty"><Camera size={25}/><span>Waiting for input</span></div>}
    {children}
  </div>;
}

function Trend({g, range}: {g: GaugeData; range: number}) {
  const latest = g.history.at(-1)?.captured_at || Date.now()/1000;
  const history = g.history.filter(s => s.captured_at >= latest-range);
  return <div className="chart">
    {history.length > 1 ? <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={history} margin={{top: 12, right: 9, bottom: 3, left: 0}}>
        <CartesianGrid stroke="#e7e9ec" strokeDasharray="3 5" vertical={false}/>
        <XAxis type="number" domain={['dataMin','dataMax']} dataKey="captured_at" tickFormatter={formatTime} minTickGap={55} tick={{fill: '#91a5aa', fontSize: 11}} axisLine={false} tickLine={false}/>
        <YAxis domain={[g.minimum,g.maximum]} tick={{fill:'#91a5aa',fontSize:11}} width={42} axisLine={false} tickLine={false}/>
        <Tooltip contentStyle={{background:'#fff',border:'1px solid #dadde2',borderRadius:4,color:'#20252b'}} labelFormatter={v => formatTime(Number(v))} formatter={v => [v == null ? 'Unreadable' : `${Number(v).toFixed(2)} ${g.unit}`, g.name]}/>
        <ReferenceLine y={g.warning} stroke="#e5b75d" strokeDasharray="5 5" label={{value:'WARN',position:'insideTopRight',fill:'#e5b75d',fontSize:10}}/>
        <ReferenceLine y={g.critical} stroke="#f27877" strokeDasharray="5 5" label={{value:'CRITICAL',position:'insideTopRight',fill:'#f27877',fontSize:10}}/>
        <Area type="linear" dataKey="value" stroke="#2563eb" strokeWidth={1.6} fill="transparent" connectNulls={false} isAnimationActive={false} dot={false}/>
      </AreaChart>
    </ResponsiveContainer> : <div className="empty-state">{g.status==='fresh'?'Collecting valid readings…':'No recent readings in this time range.'}</div>}
  </div>;
}

function Timeline({events, all = false}: {events: Alert[]; all?: boolean}) {
  const shown = all ? events : events.slice(0, 5);
  return <div className="timeline">{shown.length ? shown.map(e => <div className="event" key={e.id}>
    <span className={`event-icon ${e.level}`}>{e.level === 'normal' ? <Check size={15}/> : <Bell size={15}/>}</span>
    <div><strong>{e.level === 'normal' ? 'Returned to normal' : `${e.level[0].toUpperCase()+e.level.slice(1)} threshold`}</strong><p>{e.name} · {e.value.toFixed(2)} {e.unit}</p>{all && <small>Delivery · {e.delivery}</small>}</div>
    <time>{formatTime(e.captured_at)}</time>
  </div>) : <div className="empty-state"><Bell size={23}/><span>No threshold events yet</span><small>Events appear when a gauge crosses a limit.</small></div>}</div>;
}

function SourceControl({edge, refresh, notify}: {edge: EdgeState | null; refresh: () => void; notify: (s: string) => void}) {
  const [mode, setMode] = useState<Mode>('synthetic');
  const [file,setFile] = useState<File>();
  const [location, setLocation] = useState('0');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (edge?.mode) setMode(edge.mode); }, [edge?.mode]);
  const action = async (path: string, body: unknown, message: string) => {
    setBusy(true);
    try {
      let start: (()=>void)|undefined;
      if (hosted && path!=='pause') {
        stopCapture();
        if (path==='source' && mode!=='synthetic') start=await prepareCapture(mode,file,notify);
      }
      const result=await api<{paused?:boolean}>(EDGE+'/edge/'+path,hosted && path==='source'?{mode}:body);
      if (path==='pause') pauseCapture(!!result.paused);
      start?.(); refresh(); notify(message);
    } catch(e) { if(hosted && path!=='pause') stopCapture(); notify((e as Error).message); }
    finally { setBusy(false); }
  };
  return <div className="source-controls">
    <label htmlFor="input-source">Input source</label>
    <div className="select-wrap"><select id="input-source" value={mode} onChange={e => {const value=e.target.value as Mode;setMode(value);setLocation(value==='camera'?'0':value==='video'?'fixtures/synthetic.avi':'');}}>
      <option value="synthetic">Synthetic demo</option><option value="camera">Live camera</option><option value="video">Prerecorded video</option>
    </select><ChevronDown size={15}/></div>
    {hosted && mode !== 'synthetic' && <p>Start input sends grayscale frames to the server for analysis in this session. Only share authorized footage. Stop capture to release the camera.</p>}
    {hosted && mode==='video' && <input type="file" accept="video/*" onChange={e=>setFile(e.target.files?.[0])}/>}
    {!hosted && mode !== 'synthetic' && <label className="field">{mode === 'camera' ? 'Webcam index or stream URL' : 'Local video path'}<input type={mode === 'camera' && location.includes('://') ? 'password' : 'text'} value={location} onChange={e=>setLocation(e.target.value)}/></label>}
    <div className="source-buttons"><button className="primary" disabled={busy} onClick={()=>action('source',{mode,location},`${sourceNames[mode]} started`)}><Play size={15} fill="currentColor"/> Start input</button>
      <button className="secondary" title={edge?.paused ? 'Resume capture' : 'Pause capture'} disabled={busy} onClick={()=>action('pause',{},edge?.paused?'Capture resumed':'Capture paused')}>{edge?.paused ? <Play size={16}/> : <Pause size={16}/>}{edge?.paused?"Resume":"Pause"}</button></div>
    <button className="text-button" disabled={busy} onClick={()=>action('reset',{},'Demo readings and calibrations reset')}><RefreshCw size={14}/> Reset demo</button>
  </div>;
}

const blankCal = (): Calibration => ({id: `gauge-${Date.now()}`,name:'New gauge',minimum:0,maximum:10,unit:'bar',warning:7,critical:8.5,hysteresis:.3,cooldown:30,demo:false,roi:[0,0,1,1],center:[.5,.5],minimum_tick:[.2,.8],maximum_tick:[.8,.8],clockwise:true});
function CalibrationPage({edge, refresh, notify, go}: {edge: EdgeState|null;refresh:()=>void;notify:(s:string)=>void;go:(s:Page)=>void}) {
  const [cal, setCal] = useState(blankCal);
  const [step, setStep] = useState(0);
  const [stage, setStage] = useState(1);
  const [corner, setCorner] = useState<Point|null>(null);
  const [test,setTest] = useState<{value:number|null;quality:number;reason:string}|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const svg = useRef<SVGSVGElement>(null);
  const w=edge?.width||960, h=edge?.height||480;
  const labels=['Tap the first corner of the dial region','Tap the opposite corner','Tap the dial center','Tap the minimum scale tick','Tap the maximum scale tick','Review scale and preview'];
  const stages=['Select equipment & source','Identify gauge region','Centre reference','Scale min / max angles','Units & thresholds','Validate readings','Save & activate'];
  const change = <K extends keyof Calibration>(key:K,value:Calibration[K])=>{setCal(c=>({...c,[key]:value}));setTest(null);setStage(s=>Math.min(s,6));};
  const click = (e:React.PointerEvent<SVGSVGElement>)=>{
    if(step>=5 || stage<2 || !svg.current) return;
    const transform=svg.current.getScreenCTM();
    if(!transform) return;
    const point=svg.current.createSVGPoint();point.x=e.clientX;point.y=e.clientY;
    const local=point.matrixTransform(transform.inverse());
    const p:Point=[Math.max(0,Math.min(1,local.x/w)),Math.max(0,Math.min(1,local.y/h))];
    if(step===0) setCorner(p);
    if(step===1&&corner) change('roi',[Math.min(corner[0],p[0]),Math.min(corner[1],p[1]),Math.abs(corner[0]-p[0]),Math.abs(corner[1]-p[1])]);
    if(step===2) change('center',p);
    if(step===3) change('minimum_tick',p);
    if(step===4) change('maximum_tick',p);
    setStep(s=>s+1);
    if(step===1)setStage(3);
    if(step===2)setStage(4);
    if(step===4)setStage(5);
  };
  const c=[cal.center[0]*w,cal.center[1]*h], lo=[cal.minimum_tick[0]*w,cal.minimum_tick[1]*h], hi=[cal.maximum_tick[0]*w,cal.maximum_tick[1]*h];
  const a=Math.atan2(lo[1]-c[1],lo[0]-c[0]), b=Math.atan2(hi[1]-c[1],hi[0]-c[0]);
  const span=((cal.clockwise?b-a:a-b)+2*Math.PI)%(2*Math.PI);
  const r=Math.min(Math.hypot(lo[0]-c[0],lo[1]-c[1]),Math.hypot(hi[0]-c[0],hi[1]-c[1]));
  const arc=`M ${c[0]+r*Math.cos(a)} ${c[1]+r*Math.sin(a)} A ${r} ${r} 0 ${span>Math.PI?1:0} ${cal.clockwise?1:0} ${c[0]+r*Math.cos(b)} ${c[1]+r*Math.sin(b)}`;
  const submit=async(save:boolean)=>{
    setBusy(true);setError('');
    try {const result=await api<{reading:typeof test}>(`${EDGE}/edge/calibration?save=${save}`,cal);setTest(result.reading);if(save){notify(hosted?'Calibration saved for this session':'Calibration saved to the edge');refresh();go('overview');}else if(result.reading?.value!=null){setStage(7);}}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  };
  return <><Heading section="Engineering / Calibration Lab" title="Calibration Lab" detail="Mark the dial directly on your camera preview."><button className="secondary" onClick={()=>go('overview')}><X size={16}/> Close</button></Heading>
    <div className="step-progress" aria-live="polite">
      <strong>Step {stage} of 7 · {stages[stage-1]}</strong>
      <progress value={stage} max={7} aria-label="Calibration progress"/>
    </div>
    <div className="cal-grid"><section className="panel"><div className="panel-head"><div><h2>Camera preview</h2><p>{edge?sourceNames[edge.mode]:'Edge offline'} · {w} × {h}</p></div><Badge tone={edge?.online&&!edge.paused?'green':'muted'}>{edge?.paused?'Paused':edge?.online?'Online':'Offline'}</Badge></div>
      <div className="cal-step"><strong>{stage===1?'Choose a source or reopen a saved gauge.':stage>=5?stages[stage-1]:labels[step]}</strong>{stage===1?<button className="primary" disabled={!edge?.online} onClick={()=>setStage(2)}>Next: Identify region</button>:<button className="text-button" onClick={()=>{setStage(2);setStep(0);setCorner(null);setTest(null);}}>Retap points</button>}</div>
      <Preview edge={edge}><svg ref={svg} viewBox={`0 0 ${w} ${h}`} className="cal-overlay" onPointerDown={click} aria-label="Tap calibration region and scale points">
        {step>=1 && corner && <circle cx={corner[0]*w} cy={corner[1]*h} r="6" fill="#73e7b9"/>}
        {step>=2 && <rect x={cal.roi[0]*w} y={cal.roi[1]*h} width={cal.roi[2]*w} height={cal.roi[3]*h} stroke="#70efc0" strokeWidth="2.5" strokeDasharray="8 6" fill="#70efc00a"/>}
        {step>=5 && <path d={arc} fill="none" stroke="#73e7b9" strokeWidth="4"/>}
        {[{p:c,label:'Center',visible:step>=3},{p:lo,label:'Min',visible:step>=4},{p:hi,label:'Max',visible:step>=5}].filter(p=>p.visible).map(p=><g key={p.label}><circle cx={p.p[0]} cy={p.p[1]} r="7" stroke="#173028" strokeWidth="2" fill="#73e7b9"/><text x={p.p[0]+12} y={p.p[1]-12} fill="white" stroke="#0b1519" strokeWidth="3" paintOrder="stroke" fontSize="17">{p.label}</text></g>)}
      </svg></Preview>
      <div className="cal-tools" hidden={stage!==1}><SourceControl edge={edge} refresh={refresh} notify={notify}/><div><h3>Saved calibrations</h3>{edge?.calibrations.map(item=><button className="saved-cal" key={item.id} onClick={()=>{setCal(item);setStage(5);setStep(5);setCorner(null);setTest(null);}}><Gauge size={16}/>{item.name}<ArrowRight size={14}/></button>)}<button className="text-button" onClick={()=>{setCal(blankCal());setStage(1);setStep(0);setTest(null);setCorner(null);}}>+ New gauge</button></div></div>
    {stage>1&&<button className="text-button" onClick={()=>{setStage(1);setStep(0);setCorner(null);setTest(null);}}>Back to source selection</button>}
    </section>{stage>=5&&<section className="panel form-panel"><div className="panel-head"><div><h2>Gauge configuration</h2><p>Linear engineering scale</p></div><Settings2 size={19}/></div>
      <div className="form-grid"><label className="field full">Gauge name<input value={cal.name} onChange={e=>change('name',e.target.value)}/></label>
        <label className="field">Minimum<input type="number" value={cal.minimum} onChange={e=>change('minimum',Number(e.target.value))}/></label>
        <label className="field">Maximum<input type="number" value={cal.maximum} onChange={e=>change('maximum',Number(e.target.value))}/></label>
        <label className="field">Unit<input value={cal.unit} onChange={e=>change('unit',e.target.value)}/></label>
        <label className="field">Increasing direction<select value={String(cal.clockwise)} onChange={e=>change('clockwise',e.target.value==='true')}><option value="true">Clockwise</option><option value="false">Counterclockwise</option></select></label>
        <label className="field">Warning limit<input type="number" step="any" value={cal.warning} onChange={e=>change('warning',Number(e.target.value))}/></label>
        <label className="field">Critical limit<input type="number" step="any" value={cal.critical} onChange={e=>change('critical',Number(e.target.value))}/></label>
        <label className="field">Hysteresis<input type="number" step="any" value={cal.hysteresis} onChange={e=>change('hysteresis',Number(e.target.value))}/></label>
        <label className="field">Delivery cooldown (s)<input type="number" value={cal.cooldown} onChange={e=>change('cooldown',Number(e.target.value))}/></label></div>
      {test&&<div className="cal-result"><span>Preview reading</span><strong>{formatValue(test.value,2)} {cal.unit}</strong><small>{test.reason} · {Math.round(test.quality*100)}% quality</small></div>}{error&&<div className="reason-box degraded">{error}</div>}
      <div className="form-actions">{stage===5?<button className="primary" onClick={()=>setStage(6)}>Next: Validate readings</button>:<><button className="secondary" disabled={stage<6||busy} onClick={()=>submit(false)}>Test reading</button><button className="primary" disabled={stage!==7||busy||test?.value==null} onClick={()=>submit(true)}><Check size={16}/> Save calibration</button></>}</div>
      <p className="subtle">Compare the test reading with the dial before saving.</p>
    </section>}</div></>;
}

function CopilotPage() {
  const [language,setLanguage]=useState('en');
  const [question,setQuestion]=useState('');
  const [answer,setAnswer]=useState<Answer|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const questions=language==='en'?['What was the peak pressure in the last 10 minutes?','Which gauge is closest to its limit?','Which alerts fired this shift?']:['पिछले 10 मिनट में अधिकतम दबाव कितना था?','कौन सा गेज सीमा के सबसे करीब है?','इस शिफ्ट में कौन से अलर्ट आए?'];
  const ask=async(q:string)=>{setQuestion(q);setBusy(true);setError('');try{setAnswer(await api<Answer>('/api/copilot',{question:q}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
  return <><Heading section="Intelligence / AI Copilot" title="AI Operations Copilot" detail="Unrecognized questions may go to Gemini if enabled. Keep sensitive information out."><Badge tone="green">Advisory only</Badge></Heading><div className="copilot-layout"><section className="panel question-panel"><div className="panel-head"><h2><Sparkles size={19}/> Ask a question</h2><div className="segmented"><button className={language==='en'?'active':''} onClick={()=>setLanguage('en')}>English</button><button className={language==='hi'?'active':''} onClick={()=>setLanguage('hi')}>हिन्दी</button></div></div>
    <form onSubmit={e=>{e.preventDefault();ask(question);}}><label className="field">Your question<textarea value={question} onChange={e=>setQuestion(e.target.value)} placeholder={questions[0]}/></label><button className="primary" disabled={busy||!question.trim()}>{busy?'Checking readings…':'Ask copilot'} <ArrowRight size={16}/></button></form>
    <h3>Suggested questions</h3>{questions.map(q=><button className="prompt-button" disabled={busy} key={q} onClick={()=>ask(q)}>{q}<ArrowRight size={16}/></button>)}</section><section className="panel answer-panel" aria-live="polite"><div className="panel-head"><h2>Verified answer</h2><Badge tone="green">Read-only</Badge></div>{busy?<p>Checking readings…</p>:error?<div className="reason-box degraded">{error}</div>:answer?<><small>{answer.provider==='gemini'?'Gemini intent · '+answer.intent+' · Database evidence':'Built-in database query'}</small><h2 className="answer-text">{answer.answer}</h2><div className="evidence-meta"><span>{answer.samples} observations / events</span><span>{formatTime(answer.start)} – {formatTime(answer.end)}</span></div><div className="evidence">{answer.evidence.map((e,i)=><div className="diagnostic-row" key={i}><span>{e.gauge}<small>{formatTime(e.time||e.captured_at)} {e.level||''}</small></span><strong>{e.value.toFixed(2)} {e.unit}</strong></div>)}</div></>:<div className="empty-state"><Sparkles size={30}/><span>Ask a question to view supporting evidence.</span></div>}</section></div></>;
}

const navigation = [
  { label: 'Operations', items: [
    { id: 'overview', label: 'Control Room', icon: Gauge },
    { id: 'floor', label: 'Factory Floor', icon: Factory },
    { id: 'vision', label: 'Live Vision', icon: Aperture },
    { id: 'alerts', label: 'Alarm Centre', icon: Bell },
  ] },
  { label: 'Engineering', items: [
    { id: 'assets', label: 'Asset Registry', icon: Database },
    { id: 'calibration', label: 'Calibration Lab', icon: Crosshair },
    { id: 'maintenance', label: 'Maintenance', icon: Wrench },
    { id: 'settings', label: 'System Settings', icon: Settings2 },
  ] },
  { label: 'Intelligence', items: [
    { id: 'trends', label: 'Trend Intelligence', icon: TrendingUp },
    { id: 'copilot', label: 'AI Copilot', icon: Sparkles },
    { id: 'reports', label: 'Reports', icon: FileText },
  ] },
] as const;
type Page = typeof navigation[number]['items'][number]['id'] | 'asset';
type Go = (page: Page) => void;
const pages = navigation.flatMap(group => [...group.items]);
const assetTag = (g: GaugeData) => ({'demo-pressure':'BLR-001','demo-temperature':'CLG-002'}[g.id] ?? g.id);
const gaugeTone = (g: GaugeData) => g.status === 'fresh' ? g.level : 'offline';
const sourceLabel = (edge: EdgeState | null) => edge ? sourceNames[edge.mode] : 'No input';

function Heading({section, title, detail, children}: {section:string; title:string; detail?:string; children?:React.ReactNode}) {
  return <div className="page-heading"><div><div className="eyebrow">{section.split(" / ")[0]}</div><h1>{title}</h1>{detail && <p>{detail}</p>}</div>
    {children && <div className="heading-actions">{children}</div>}</div>;
}

function Panel({title, detail, action, children, className = ''}: {title:string; detail?:string; action?:React.ReactNode; children:React.ReactNode; className?:string}) {
  return <section className={`panel industrial-panel ${className}`}><div className="panel-head"><div><h2>{title}</h2>{detail && <p>{detail}</p>}</div>{action}</div>{children}</section>;
}

function GaugeStatus({g}: {g:GaugeData}) {
  return <span className={`status-chip ${gaugeTone(g)}`}>{g.status === 'fresh' ? g.level : statusNames[g.status]}</span>;
}

function Readout({g}: {g:GaugeData}) {
  return <div className="measurement" data-reading-id={g.latest?.event_id} data-captured-at={g.latest?.captured_at}><strong>{formatValue(g.last_valid?.value,2)}</strong><span>{g.unit}</span></div>;
}

function GaugeSummary({g}: {g:GaugeData}) {
  return <div className="gauge-summary">
    <div>
      <GaugeStatus g={g}/>
      <Readout g={g}/>
      <span>{g.status==='fresh'?'Updated':'Last valid'} · {ageText(g.age)}</span>
    </div>
    <Dial g={g}/>
  </div>;
}

function GaugePicker({gauges,selected,select}: {
  gauges:GaugeData[]; selected?:string; select:(id:string)=>void
}) {
  return <div className="os-tabs asset-tabs" role="group" aria-label="Select equipment">
    {gauges.map(g=><button key={g.id} aria-pressed={g.id===selected} onClick={()=>select(g.id)}>
      {g.name}
    </button>)}
  </div>;
}

function PlantMap({gauges, selected, select, floor=false}: {gauges:GaugeData[]; selected?:string; select:(id:string)=>void; floor?:boolean}) {
  const mapped=[gauges.find(g=>g.id==='demo-pressure')??gauges[0],gauges.find(g=>g.id==='demo-temperature')??gauges[1]].filter((g):g is GaugeData=>Boolean(g));
  return <div className={`plant-map ${floor?'full-map':''}`}>
    <img className="schematic-layer" src="/industrial/engineering-grid.svg" alt=""/>
    <img className="schematic-layer" src="/industrial/equipment-pipelines.svg" alt="Schematic showing the boiler, cooling tower and connecting steam and water lines"/>
    {mapped.map((g,index)=><button key={g.id} type="button" className={`map-asset asset-${index} ${g.id===selected?'selected':''}`} data-condition={g.status==='fresh'?g.level:g.status} onClick={()=>select(g.id)}>
      <b>{assetTag(g)}</b><small>{g.name}</small><Readout g={g}/><GaugeStatus g={g}/>
    </button>)}
    <div className="map-asset map-pending"><b>PRS-003</b><small>Pressure station</small><span className="status-chip offline">Unconfigured</span></div>
    <div className="map-asset map-pump"><b>PMP-004</b><small>Feed pump</small><span className="status-chip offline">Illustrative</span></div>
    <span className="map-label boiler-label">BOILER NO. 1</span><span className="map-label cooling-label">CT-1 COOLING</span>
    <span className="map-label zone-label">ZONE B · BOILER HOUSE</span>
  </div>;
}

function ReadingChart({g}: {g:GaugeData}) {
  const [range,setRange]=useState(60);
  return <Panel title={`${assetTag(g)} · ${g.name}`} detail={g.status==='fresh'?'Reading history':'Last available readings'}
    action={<div className="segmented" aria-label="Chart range">{[30,60,300].map(n=><button key={n} type="button" aria-pressed={n===range} className={n===range?'active':''} onClick={()=>setRange(n)}>{n===30?'30s':n===60?'1m':'5m'}</button>)}</div>}>
    <Trend g={g} range={range}/>
  </Panel>;
}

function Inspection({g,edge,go}: {g:GaugeData;edge:EdgeState|null;go:Go}) {
  const [tab,setTab]=useState('Live');
  return <Panel title={g.name} detail={assetTag(g)} className="floor-inspection">
    <div className="os-tabs">
      {['Live','Trend','Camera'].map(name=><button key={name} aria-pressed={name===tab} onClick={()=>setTab(name)}>{name}</button>)}
    </div>
    {tab==='Live' && <><GaugeSummary g={g}/>
      <dl className="os-properties">
        <dt>Warning</dt><dd>{g.warning} {g.unit}</dd>
        <dt>Critical</dt><dd>{g.critical} {g.unit}</dd>
        <dt>Rate of change</dt><dd>{formatValue(g.analytics.rate,2)} {g.unit}/min</dd>
      </dl></>}
    {tab==='Trend' && <Trend g={g} range={60}/>}
    {tab==='Camera' && <Preview edge={edge}/>}
    <button className="primary" onClick={()=>go('asset')}>View asset details <ArrowRight size={16}/></button>
    <div className="quick-links">
      <button onClick={()=>go('vision')}>Live Vision</button>
      <button onClick={()=>go('calibration')}>Calibration</button>
      <button onClick={()=>go('alerts')}>Alarms</button>
    </div>
  </Panel>;
}

function Trends({gauges,g,select,go}: {gauges:GaugeData[];g?:GaugeData;select:(id:string)=>void;go:Go}) {
  return <>
    <Heading section="Intelligence" title="Trend Intelligence" detail="Explore how each reading changes over time.">
      <button className="secondary" onClick={()=>go('copilot')}><Sparkles size={16}/> Ask AI Copilot</button>
    </Heading>
    <GaugePicker gauges={gauges} selected={g?.id} select={select}/>
    {g ? <div className="os-split">
      <ReadingChart g={g}/>
      <Panel title="At a glance">
        <GaugeSummary g={g}/>
        <dl className="os-properties">
          <dt>Rate of change</dt><dd>{g.analytics.rate==null?'—':formatValue(g.analytics.rate,2)+' '+g.unit+'/min'}</dd>
          <dt>Time to critical</dt><dd>{g.analytics.eta==null?'Unavailable':Math.ceil(g.analytics.eta)+' s'}</dd>
          <dt>Warning</dt><dd>{g.warning} {g.unit}</dd>
          <dt>Critical</dt><dd>{g.critical} {g.unit}</dd>
        </dl>
        <p className="subtle">{g.analytics.reason}</p>
        <button className="secondary" onClick={()=>go('asset')}>View asset details</button>
      </Panel>
    </div> : <p>No gauges available.</p>}
  </>;
}

function Dial({g}: {g:GaugeData}) {
  const angle = (value:number) => 270 * Math.max(0, Math.min(1, (value-g.minimum)/(g.maximum-g.minimum)));
  const value = g.last_valid?.value;
  const scale = {
    '--warn': angle(g.warning)+'deg',
    '--danger': angle(g.critical)+'deg',
    '--rotation': (angle(value ?? g.minimum)-135)+'deg',
  } as React.CSSProperties;
  return <span className="instrument" style={scale} aria-hidden="true">
    <span className="dial-face">
      <span className="dial-band"/>
      <span className="dial-ticks"/>
      {value!=null && <span className="dial-pointer"/>}
      <span className="dial-hub"/>
      <span className="dial-unit">{g.unit}</span>
      <span className="dial-low">{g.minimum}</span>
      <span className="dial-high">{g.maximum}</span>
    </span>
  </span>;
}

function ControlRoom({snapshot,edge,selected,select,go}: {
  snapshot:Snapshot; edge:EdgeState|null; selected:string|null; select:(id:string)=>void; go:Go
}) {
  const gauges = snapshot.gauges;
  const current = gauges.find(g=>g.id===selected) ?? gauges[0];
  const live = gauges.filter(g=>g.status==='fresh').length;
  const [previewOpen,setPreviewOpen] = useState(false);
  return <div className="control-content">
    <div className="room-heading">
      <div>
        <h1>Control Room</h1>
        <p>{sourceLabel(edge)} · {edge?.paused ? 'Capture paused' : live+' of '+gauges.length+' gauges live'}</p>
      </div>
      <div className="heading-actions">
        <button className="secondary" onClick={()=>go('calibration')}><Crosshair size={16}/> Calibrate gauge</button>
        <button className="primary" onClick={()=>go('vision')}><Camera size={16}/> {edge?.paused?'Open Live Vision to resume':'Live Vision'}</button>
      </div>
    </div>
    <div className="gauge-grid">
      {gauges.map(g=><button key={g.id} type="button" className="instrument-card"
        data-gauge={g.id} data-condition={g.status==='fresh'?g.level:g.status}
        aria-pressed={current?.id===g.id} onClick={()=>select(g.id)}>
        <span className="instrument-copy">
          <span className="instrument-title">{g.name}</span>
          <GaugeStatus g={g}/>
          <span className="instrument-value" data-reading-id={g.latest?.event_id} data-captured-at={g.latest?.captured_at}>
            {formatValue(g.last_valid?.value,g.maximum>50?1:2)} <small>{g.unit}</small>
          </span>
          <span className="reading-age">{g.status==='fresh'?'Updated '+ageText(g.age).toLowerCase():g.last_valid?'Last valid · '+ageText(g.age):'Waiting for a reading'}</span>
        </span>
        <Dial g={g}/>
        <span className="limits"><span>Warning <b>{g.warning} {g.unit}</b></span><span>Critical <b>{g.critical} {g.unit}</b></span></span>
      </button>)}
    </div>
    {!current && <Panel title="No gauges available"><p>Check the input in Live Vision or calibrate a gauge to start monitoring.</p></Panel>}
    <div className="room-panels">
      {current && <div className="room-chart">
        <ReadingChart g={current}/>
        <button className="text-button" onClick={()=>go('asset')}>View asset details <ArrowRight size={15}/></button>
      </div>}
      <Panel title="Recent events" action={<button className="text-button" onClick={()=>go('alerts')}>View all <ArrowRight size={15}/></button>}>
        <Timeline events={snapshot.events.slice(0,3)}/>
      </Panel>
    </div>
    <details className="room-camera" onToggle={event=>setPreviewOpen(event.currentTarget.open)}>
      <summary>Camera preview</summary>
      {previewOpen && <Preview edge={edge}/>}
    </details>
  </div>;
}

function AssetList({gauges,open}: {gauges:GaugeData[];open:(id:string)=>void}) {
  if (!gauges.length) return <p className="empty-state">No matching gauges.</p>;
  return <div className="equipment-list">{gauges.map(g=>
    <button className="equipment-row" key={g.id} onClick={()=>open(g.id)}>
      <span className="equipment-symbol"><Gauge size={22}/></span>
      <span><strong>{g.name}</strong><small>{assetTag(g)} · {g.minimum}–{g.maximum} {g.unit}</small></span>
      <span className="equipment-value"><strong>{formatValue(g.last_valid?.value,2)} {g.unit}</strong>
        <small>{g.status==='fresh'&&g.last_valid?Math.round(g.last_valid.quality*100)+'% confidence':ageText(g.age)}</small>
      </span>
      <GaugeStatus g={g}/><ArrowRight size={16}/>
    </button>)}</div>;
}

function exportAlarms(events:Alert[]) {
  const cell=(value:string|number)=>{
    const raw=String(value);
    const safe=typeof value==='string'&&/^\s*[=+\-@]/.test(raw)?"'"+raw:raw;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  const rows=[['Alarm ID','Time','Asset','Severity','Value','Unit','Delivery'],...events.map(e=>[e.id,new Date(e.captured_at*1000).toISOString(),e.name,e.level,e.value,e.unit,e.delivery])];
  const url=URL.createObjectURL(new Blob([rows.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='retrosense-alert-history.csv';
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function AlarmCentre({events,gauges,open}: {events:Alert[];gauges:GaugeData[];open:(id:string)=>void}) {
  const [filter,setFilter]=useState('all');
  const [query,setQuery]=useState('');
  const [selection,setSelection]=useState<string|null>(null);
  const [ack,setAck]=useState<string[]>([]);
  const [limit,setLimit]=useState(8);
  const results=events.filter(e=>(filter==='all'||e.level===filter||(filter==='acknowledged'&&ack.includes(e.id))) &&
    [e.id,e.name,e.level,...gauges.filter(g=>g.id===e.gauge_id).map(assetTag)].join(' ').toLowerCase().includes(query.toLowerCase()));
  const selected=results.find(e=>e.id===selection)??results[0];
  const gauge=gauges.find(g=>g.id===selected?.gauge_id);
  return <><Heading section="Operations / Alarm Centre" title="Alarm Centre" detail="Threshold events · newest first">
    <button className="secondary" disabled={!results.length} onClick={()=>exportAlarms(results)}><Download size={15}/> Export alert history</button>
  </Heading>
  <div className="os-split alarm-layout">
    <Panel title="Event log" detail={results.length+' events'}>
      <div className="inline-form">
        <input aria-label="Search alarms" placeholder="Search ID or asset…" value={query} onChange={e=>setQuery(e.target.value)}/>
        <select aria-label="Filter alarms" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="all">All events</option><option value="critical">Critical</option>
          <option value="warning">Warning</option><option value="normal">Informational</option>
          <option value="acknowledged">Acknowledged</option>
        </select>
      </div>
      {results.slice(0,limit).map(e=><button className="alarm-row" key={e.id} aria-pressed={e.id===selected?.id} onClick={()=>{
        setSelection(e.id);
        if (window.innerWidth<=960) requestAnimationFrame(()=>document.querySelector('.alarm-detail')?.scrollIntoView({block:'start'}));
      }}>
        <span className={'status-chip '+e.level}>{e.level==='normal'?'Cleared':e.level}</span>
        <span><strong>{e.name}</strong><small>{formatTime(e.captured_at)}{ack.includes(e.id)?' · Acknowledged':''}</small></span>
        <strong>{e.value.toFixed(2)} {e.unit}</strong>
      </button>)}
      {!results.length && <p className="empty-state">No matching events.</p>}
      {limit<results.length && <button className="secondary" onClick={()=>setLimit(limit+8)}>Show more</button>}
    </Panel>
    <Panel title="Event details" detail={selected?.name} className="alarm-detail">
      {selected ? <>
        <div className="measurement"><strong>{selected.value.toFixed(2)}</strong> {selected.unit}</div>
        <dl className="os-properties">
          <dt>Occurred</dt><dd>{new Date(selected.captured_at*1000).toLocaleString()}</dd>
          <dt>Severity</dt><dd>{selected.level}</dd>
          <dt>Delivery</dt><dd>{selected.delivery}</dd>
        </dl>
        {selected.level!=='normal' && <>
          <button className="primary" disabled={ack.includes(selected.id)} onClick={()=>setAck([...ack,selected.id])}>
            <Check size={16}/>{ack.includes(selected.id)?'Acknowledged':'Acknowledge'}
          </button>
          <p className="subtle">Acknowledgments are local to this view.</p>
        </>}
        {gauge && <><details><summary>Latest 60 seconds</summary><Trend g={gauge} range={60}/></details>
          <button className="secondary" onClick={()=>open(gauge.id)}>Open asset</button></>}
      </>:<p>No event selected.</p>}
    </Panel>
  </div></>;
}

function VisionPage({edge,g,refresh,notify,go}: {edge:EdgeState|null;g?:GaugeData;refresh:()=>void;notify:(s:string)=>void;go:Go}) {
  const [overlay,setOverlay]=useState(false);
  return <><Heading section="Operations / Live Vision" title="Live Vision Inspection" detail={sourceLabel(edge)+(hosted?' · Server processing':' · Frames processed on device')}>
    <button className="secondary" onClick={()=>go('calibration')}><Crosshair size={15}/> Calibration Lab</button>{g&&<button className="primary" onClick={()=>go('asset')}>Open asset {assetTag(g)}</button>}
  </Heading><div className="os-split"><div className="os-stack">
    <Panel title="Camera inspection" detail={edge?edge.width+'×'+edge.height+' · '+formatValue(edge.fps)+' FPS':'Waiting for input'} action={<label className="toggle"><input type="checkbox" checked={overlay} onChange={e=>setOverlay(e.target.checked)}/> Debug overlays</label>}><Preview edge={edge} overlay={overlay}/><p className="subtle preview-caption">{sourceLabel(edge)}{edge?.demo_input&&edge.mode==='video'?' · synthetic fixture':''}</p></Panel>
    {g&&<details className="history-fold"><summary>Reading history</summary><ReadingChart g={g}/></details>}
    </div><div className="os-stack">
    <Panel title="Camera controls" detail={edge?.paused?'Capture paused':sourceLabel(edge)}><SourceControl edge={edge} refresh={refresh} notify={notify}/></Panel>
    <Panel title={g?.name??'Reading'} detail={g&&assetTag(g)}>{g?<><GaugeSummary g={g}/><details><summary>Technical details</summary><dl className="os-properties"><dt>Measurement unit</dt><dd>{g.unit}</dd><dt>Reading confidence</dt><dd>{g.latest?formatValue(g.latest.quality*100,0)+'%':'—'}</dd><dt>Processing rate</dt><dd>{formatValue(edge?.fps)} FPS</dd><dt>Reading quality</dt><dd>{g.latest?.reason??'Waiting for readings'}</dd><dt>Last valid reading</dt><dd>{ageText(g.age)}</dd></dl></details></>:<p>Calibrate a gauge to inspect readings.</p>}</Panel></div></div></>;
}

function AssetRegistry({snapshot,open,go,initialQuery}: {snapshot:Snapshot;open:(id:string)=>void;go:Go;initialQuery:string}) {
  const [query,setQuery]=useState(initialQuery);
  const [state,setState]=useState('all');
  const gauges=snapshot.gauges.filter(g=>[g.name,assetTag(g)].join(' ').toLowerCase().includes(query.toLowerCase())&&(state==='all'||gaugeTone(g)===state));
  return <><Heading section="Engineering / Asset Registry" title="Asset Registry" detail={snapshot.gauges.length+' registered assets'}><button className="primary" onClick={()=>go('calibration')}><Crosshair size={15}/> Register asset</button></Heading>
    <Panel title="Registered equipment" action={<div className="inline-form"><input aria-label="Search assets" placeholder="Search ID or name…" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="Asset status" value={state} onChange={e=>setState(e.target.value)}>{['all','normal','warning','critical','offline'].map(item=><option key={item} value={item}>{item==='all'?'All statuses':item}</option>)}</select></div>}><AssetList gauges={gauges} open={open}/></Panel></>;
}

function AssetDetail({g,edge,go}: {g?:GaugeData;edge:EdgeState|null;go:Go}) {
  const [tab,setTab]=useState('Overview');
  if(!g)return <Heading section="Engineering / Asset Registry" title="Asset detail" detail="No calibrated asset is available."/>;
  return <><Heading section="Engineering / Asset Registry" title={assetTag(g)+' · '+g.name} detail={sourceLabel(edge)+' · Last valid '+ageText(g.age)}>
    <button className="secondary" onClick={()=>go('assets')}>Asset Registry</button><button className="secondary" onClick={()=>go('vision')}>Open Live Vision</button><button className="primary" onClick={()=>go('calibration')}>Recalibrate</button>
  </Heading><div className="os-tabs asset-tabs">{['Overview','Trend','Camera','Calibration','Maintenance'].map(name=><button key={name} onClick={()=>setTab(name)} className={tab===name?'active':''}>{name}</button>)}</div>
  <div className="asset-detail-grid">
    {tab==='Overview'&&<Panel title="Current status"><GaugeSummary g={g}/><dl className="os-properties"><dt>Warning</dt><dd>{g.warning} {g.unit}</dd><dt>Critical</dt><dd>{g.critical} {g.unit}</dd><dt>Hysteresis</dt><dd>{g.hysteresis} {g.unit}</dd><dt>Cooldown</dt><dd>{g.cooldown}s</dd></dl></Panel>}
    {(tab==='Overview'||tab==='Trend')&&<ReadingChart g={g}/>}
    {tab==='Camera'&&<Panel title="Camera feed" detail={sourceLabel(edge)}><Preview edge={edge}/>{g.id==='demo-pressure'&&<details className="reference-frame"><summary>Reference photo</summary><img src="/industrial/boiler-reference.png" alt="Boiler pressure gauge reference"/></details>}</Panel>}
    {tab==='Calibration'&&<Panel title="Calibration profile" detail={edge?.calibrations.some(c=>c.id===g.id)?(hosted?'Saved for this session':'Saved on the edge reader'):'Unavailable'}><button className="secondary" onClick={()=>go('calibration')}>Open Calibration Lab</button></Panel>}
    {tab==='Maintenance'&&<Panel title="Maintenance"><button className="secondary" onClick={()=>go('maintenance')}>Open Maintenance Workspace</button></Panel>}
  </div></>;
}

function Reports({snapshot,edge,open}: {snapshot:Snapshot;edge:EdgeState|null;open:(id:string)=>void}) {
  const templates=['Equipment monitoring summary','Alarm history','Calibration records','Reading quality report','Operational trend summary'];
  const [selected,setSelected]=useState(templates[0]);
  return <><Heading section="Intelligence / Reports" title="Reports & Audit History" detail="Monitoring and alarm records">
    <button className="secondary" onClick={()=>window.print()}>Print</button><button className="primary" disabled={!snapshot.events.length} onClick={()=>exportAlarms(snapshot.events)}><Download size={15}/> Export alarm CSV</button>
  </Heading><div className="os-split report-layout"><Panel title="Report types">{templates.map(template=><button key={template} className={'report-option '+(selected===template?'active':'')} onClick={()=>setSelected(template)}>{template}<ArrowRight size={14}/></button>)}</Panel>
  <Panel title={selected}><div className="report-paper"><p>Gauge reader · {sourceLabel(edge)} · {formatTime(snapshot.server_time)}</p>
    {selected==='Alarm history'?<Timeline events={snapshot.events} all/>:selected==='Calibration records'?<ul>{edge?.calibrations.map(c=><li key={c.id}>{c.name} · {c.minimum}–{c.maximum} {c.unit}</li>)}</ul>:
      selected==='Reading quality report'?<dl className="os-properties">{snapshot.gauges.map(g=><React.Fragment key={g.id}><dt>{g.name}</dt><dd>{g.latest?Math.round(g.latest.quality*100)+'% · '+statusNames[g.status]:'Waiting'}</dd></React.Fragment>)}</dl>:
      selected==='Operational trend summary'?<div className="os-stack">{snapshot.gauges.map(g=><ReadingChart key={g.id} g={g}/>)}</div>:<AssetList gauges={snapshot.gauges} open={open}/>}</div></Panel></div></>;
}

function App() {
  const {snapshot,connected,connectionError}=useMonitoring();
  const {edge,refresh}=useEdge();
  const [clock,setClock]=useState(Date.now()/1000);
  useEffect(()=>{const handle=setInterval(()=>setClock(Date.now()/1000),1000);return()=>clearInterval(handle);},[]);
  const displayed = connected ? snapshot : {...snapshot,gauges:snapshot.gauges.map(g=>{
    const elapsed=g.latest?Math.max(0,clock-g.latest.captured_at):Infinity;
    const status:Status=elapsed>10?'offline':elapsed>4?'stale':g.status;
    return {...g,status,age:g.last_valid?Math.max(0,clock-g.last_valid.captured_at):null,
      analytics:status==='fresh'?g.analytics:{...g.analytics,eta:null,rate:null,reason:'Current reading is unavailable or stale'}};
  })};
  function pageFromHash():Page {
    const slug=location.hash.slice(1);
    return slug==='asset'?slug:pages.find(item=>item.id===slug)?.id??'overview';
  }
  const [page,setPage]=useState<Page>(pageFromHash);
  const [selected,setSelected]=useState<string>('demo-pressure');
  const [search,setSearch]=useState('');
  const [registryQuery,setRegistryQuery]=useState('');
  const [toast,setToast]=useState('');
  const [navOpen,setNavOpen]=useState(false);
  const timer=useRef<number>();
  const notify=(message:string)=>{setToast(message);clearTimeout(timer.current);timer.current=window.setTimeout(()=>setToast(''),4800);};
  const go:Go=(next)=>{
    if(next!==page) window.history.pushState(null,'','#'+next);
    setPage(next);setNavOpen(false);window.scrollTo({top:0});
  };
  useEffect(()=>{
    const sync=()=>{setPage(pageFromHash());setNavOpen(false);};
    window.addEventListener('hashchange',sync);
    return ()=>window.removeEventListener('hashchange',sync);
  },[]);
  const gauge=displayed.gauges.find(g=>g.id===selected)??displayed.gauges[0];
  const activeAlarms=displayed.gauges.filter(g=>g.status==='fresh'&&g.level!=='normal').length;
  const openAsset=(id:string)=>{setSelected(id);go('asset');};
  let view:React.ReactNode;
  switch(page) {
    case 'overview':view=<ControlRoom snapshot={displayed} edge={edge} selected={selected} select={setSelected} go={go}/>;break;
    case 'floor':view=<><Heading section="Operations / Factory Floor" title="Factory Floor Digital Twin" detail="Pune Plant 02 · Illustrative layout · Zone B Boiler House"><button className="secondary" onClick={()=>go('assets')}>Asset Registry</button><button className="primary" onClick={()=>go('overview')}>Control Room</button></Heading><GaugePicker gauges={displayed.gauges} selected={gauge?.id} select={setSelected}/>
      <div className="os-split floor-layout"><Panel title="Equipment map"><PlantMap gauges={displayed.gauges} selected={gauge?.id} select={setSelected} floor/><div className="map-legend">Orange outline · Selected equipment</div></Panel>{gauge&&<Inspection key={gauge.id} g={gauge} edge={edge} go={go}/>}</div></>;break;
    case 'vision':view=<VisionPage edge={edge} g={gauge} refresh={refresh} notify={notify} go={go}/>;break;
    case 'alerts':view=<AlarmCentre events={displayed.events} gauges={displayed.gauges} open={openAsset}/>;break;
    case 'assets':view=<AssetRegistry key={registryQuery} snapshot={displayed} open={openAsset} go={go} initialQuery={registryQuery}/>;break;
    case 'asset':view=<AssetDetail key={gauge?.id} g={gauge} edge={edge} go={go}/>;break;
    case 'calibration':view=<CalibrationPage edge={edge} refresh={refresh} notify={notify} go={go}/>;break;
    case 'maintenance':view=<><Heading section="Engineering / Maintenance" title="Maintenance Workspace" detail="Calibration and input status for monitored equipment"><button className="primary" onClick={()=>go('calibration')}>Open Calibration Lab</button></Heading><div className="os-split"><Panel title="Equipment status" detail="Select an asset to review its readings."><AssetList gauges={displayed.gauges} open={openAsset}/></Panel><Panel title="Calibration records" detail={(edge?.calibrations.length??0)+' saved profiles'}>
        {edge?.calibrations.map(c=><div className="profile-line" key={c.id}><Crosshair size={16}/>{c.name}</div>)}
        <details><summary>Inspection queue</summary><p>Work orders require a connected maintenance system.</p></details></Panel></div></>;break;
    case 'settings':view=<><Heading section="Engineering / System Settings" title="System Settings" detail="Input configuration"><button className="secondary" onClick={refresh}>Test connection</button></Heading><div className="os-split settings-layout"><Panel title="Cameras & inputs"><SourceControl edge={edge} refresh={refresh} notify={notify}/></Panel><div className="os-stack"><Panel title="Edge gateway" detail="EDGE-GW-01"><dl className="os-properties"><dt>Gateway</dt><dd>{edge?.online?'Online':'Offline'}</dd><dt>Measured FPS</dt><dd>{edge?.paused?'Paused':formatValue(edge?.fps)}</dd><dt>Last sync</dt><dd>{formatTime(displayed.server_time)}</dd><dt>Processing</dt><dd>{hosted?'Server':'Local'}</dd></dl></Panel><Panel title="Thresholds & alerts"><p>Thresholds are configured per calibration profile.</p><button className="secondary" onClick={()=>go('calibration')}>Calibration Lab</button></Panel></div></div></>;break;
    case 'trends':view=<Trends gauges={displayed.gauges} g={gauge} select={setSelected} go={go}/>;break;
    case 'copilot':view=<CopilotPage/>;break;
    case 'reports':view=<Reports snapshot={displayed} edge={edge} open={openAsset}/>;break;
  }
  return <div className="app industrial">
    <aside className={'sidebar '+(navOpen?'expanded':'')}><button type="button" className="brand" onClick={()=>go('overview')} aria-label="RetroSense Control Room"><div className="brand-icon"><Gauge size={22}/></div><div>RetroSense<small>INDUSTRIAL OS</small></div></button>
      <nav aria-label="Workspace">{navigation.map(group=><div className="nav-group" key={group.label}><div className="workspace-label">{group.label}</div>{group.items.map(n=><button key={n.id} title={n.label} aria-label={n.label} aria-current={page===n.id?'page':undefined} className={page===n.id||(page==='asset'&&n.id==='assets')?'active':''} onClick={()=>go(n.id)}><n.icon size={17}/><span>{n.label}</span>{n.id==='alerts'&&activeAlarms>0&&<b className="nav-count">{activeAlarms}</b>}</button>)}</div>)}</nav>
      <div className="sidebar-bottom"><div className="edge-health"><strong><span className={'live-dot '+(edge?.online?'':'inactive')}/> EDGE-GW-01</strong><small>{edge?.online?(hosted?'Server CPU · Temporary session':'Local CPU · Frames stay on device'):'Waiting for edge reader'}</small></div></div>
    </aside>
    <main><header className="topbar"><div className="command-context"><div><Factory size={16}/><span><small>PLANT</small>Pune Plant 02</span></div><div className="command-zone"><Layers3 size={16}/><span><small>ZONE</small>B · Boiler House</span></div></div>
      <form className="command-search" onSubmit={e=>{e.preventDefault();setRegistryQuery(search.trim());go('assets');}}><Search size={15}/><input aria-label="Search assets or tags" placeholder="Search assets, tags…" value={search} onChange={e=>setSearch(e.target.value)}/></form>
      <div className="topbar-right">{hosted && edge?.mode!=='synthetic' && <button className="secondary" onClick={()=>{stopCapture();api('/edge/source',{mode:'synthetic'}).then(refresh).catch(()=>notify('Capture stopped locally. Reconnect to resume demo.'));}}>Stop capture</button>}<Badge tone={connected?'green':'warning'}>{connected?'EDGE-GW-01':'Reconnecting'}</Badge><button type="button" className="icon-button" onClick={()=>go('alerts')} aria-label="Alarm Centre"><Bell size={17}/>{activeAlarms>0&&<small>{activeAlarms}</small>}</button><time>{formatTime(clock)}</time></div>
    </header>
    {connectionError && <p role="status" className="reason-box degraded">{connectionError} · Retrying automatically</p>}
    <div className={'content '+(page==='overview'?'control-page':'workspace page-'+page)}>{view}</div>
    <footer className="system-strip"><span><i className={'live-dot '+(connected?'':'inactive')}/> {connected?'WebSocket connected':'Reconnecting'}</span><span>{edge?.paused?'CAPTURE PAUSED':'PROCESSING　'+formatValue(edge?.fps)+' FPS'}</span><span>LAST SYNC　{formatTime(displayed.server_time)}</span><span>INPUT　{sourceLabel(edge)}</span><span>{hosted?'SERVER PROCESSING · Temporary session':'LOCAL PROCESSING　Frames stay on device'}</span></footer>
    </main>
    <nav className="mobile-nav" aria-label="Quick navigation">{navigation[0].items.map((n,i)=><button key={n.id} aria-current={page===n.id?'page':undefined} onClick={()=>go(n.id)}><n.icon size={19}/>{['Control','Floor','Vision','Alarms'][i]}</button>)}<button aria-expanded={navOpen} onClick={()=>setNavOpen(!navOpen)}><Menu size={19}/>More</button></nav>
    {toast&&<div className="toast" role="status"><Activity size={18}/>{toast}<button onClick={()=>setToast('')} aria-label="Dismiss"><X size={17}/></button></div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
