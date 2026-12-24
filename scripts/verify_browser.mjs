// Isolated headless Chromium integration test against the running local demo.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const hosted = process.env.HOSTED_UI;
const dashboard = hosted || 'http://127.0.0.1:8000';
const browserPath = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Chromium/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);
assert(browserPath, 'Set CHROME_PATH to an installed Chromium browser.');
const profile = path.resolve('data', `browser-test-${process.pid}`);
mkdirSync(profile, {recursive:true});
const browser = spawn(browserPath, [
  '--headless=new', ...(hosted ? ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] : []), '--disable-gpu', '--disable-background-networking',
  '--disable-sync', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--window-size=1440,1050', dashboard,
], {windowsHide:true, stdio:'ignore'});
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, label, timeout=12000) {
  const end = Date.now()+timeout;
  while (Date.now()<end) {
    const result = await check();
    if (result) return result;
    await delay(200);
  }
  throw new Error(`Timed out: ${label}`);
}
let socket;
try {
  const portFile=path.join(profile,'DevToolsActivePort');
  await waitFor(()=>existsSync(portFile),'headless test browser');
  const port=readFileSync(portFile,'utf8').split(/\r?\n/)[0];
  const page = await waitFor(async()=>{
    const pages=await fetch(`http://127.0.0.1:${port}/json/list`).then(r=>r.json());
    return pages.find(p=>p.type==='page'&&p.url.startsWith(dashboard));
  },'local dashboard page');
  assert(page,'Local dashboard test page');
  socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  let id=0;
  const pending=new Map();
  socket.addEventListener('message',event=>{
    const result=JSON.parse(event.data);
    if(result.id && pending.has(result.id)) {
      const {resolve,reject}=pending.get(result.id);
      pending.delete(result.id);
      if(result.error) reject(new Error(result.error.message));
      else resolve(result.result);
    }
  });
  function cdp(method,params={}) {
    return new Promise((resolve,reject)=>{
      pending.set(++id,{resolve,reject});
      socket.send(JSON.stringify({id,method,params}));
    });
  }
  async function evaluate(expression) {
    const result=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  }
  async function click(text) {
    await evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!button||button.disabled) throw Error('Unavailable button');button.click()})()`);
  }
  async function tap(x,y) {
    const point=await evaluate(`(()=>{const rect=document.querySelector('.cal-overlay').getBoundingClientRect();return {x:rect.left+rect.width*${x},y:rect.top+rect.height*${y}}})()`);
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
  }
  await waitFor(()=>evaluate("document.querySelector('h1')?.textContent==='Control Room' && document.querySelectorAll('.instrument-card').length>=2"),'rendered gauge cards and preview');
  await waitFor(()=>evaluate("document.body.innerText.toLowerCase().includes('websocket connected')"),'live WebSocket connection');
  await evaluate("document.querySelector('.room-camera').open=true");
  await waitFor(()=>evaluate("document.querySelector('.preview img')?.naturalWidth>0"),'camera preview');
  await click('Live Vision');
  await waitFor(()=>evaluate("document.querySelector('#input-source')!==null"),'live vision controls');
  await click('Reset demo');
  await waitFor(()=>evaluate("document.querySelector('.toast')?.textContent.includes('Demo readings')"),'reset through UI');
  const start=hosted ? Date.now()/1000 : (await fetch('http://127.0.0.1:8765/edge/status').then(r=>r.json())).started_at;
  await click('Calibration Lab');
  await waitFor(()=>evaluate("document.querySelector('h1')?.textContent==='Calibration Lab' && document.querySelector('.preview img')?.naturalWidth>0"),'calibration UI');
  await click('Boiler pressure');
  await click('Retap points');
  const calibrationStart=Date.now();
  await tap(.04,.05);
  await tap(.49,.95);
  await tap(.25,.5);
  await tap(115/960,365/480);
  await tap(365/960,365/480);
  await click('Next: Validate readings');
  await click('Test reading');
  await waitFor(()=>evaluate("document.querySelector('.cal-result strong')?.textContent && !document.querySelector('.cal-result strong').textContent.includes('—')"),'valid test reading');
  await click('Save calibration');
  await waitFor(()=>evaluate("document.querySelector('h1')?.textContent==='Control Room'"),'saved calibration');
  const calibrationSeconds=(Date.now()-calibrationStart)/1000;
  const delays=[];
  const events={};
  let unreadable=false,recovered=false,independent=false;
  let lastFrame=null;
  const end=start+31;
  while(Date.now()/1000<end) {
    const sample=await evaluate(`(()=>({
      now:Date.now()/1000,
      pressure:document.querySelector('[data-gauge="demo-pressure"]')?.dataset.condition,
      temperature:document.querySelector('[data-gauge="demo-temperature"]')?.dataset.condition,
      events:[...document.querySelectorAll('.event')].map(e=>e.innerText),
      frame:document.querySelector('[data-gauge="demo-pressure"] .instrument-value')?.dataset.readingId,
      captured:Number(document.querySelector('[data-gauge="demo-pressure"] .instrument-value')?.dataset.capturedAt),
      chart:!!document.querySelector('.recharts-area')
    }))()`);
    if(sample.frame && sample.frame!==lastFrame && Number.isFinite(sample.captured)) {
      lastFrame=sample.frame;
      delays.push(sample.now-sample.captured);
    }
    if(sample.pressure==='unreadable') {
      unreadable=true;
      independent=independent||sample.temperature==='normal';
    }
    if(unreadable&&sample.pressure==='critical') recovered=true;
    for(const level of ['Warning','Critical']) {
      if(!events[level]&&sample.events.some(e=>e.includes(level+' threshold'))) {
        const crossing=15*((level==='Warning'?7:8.5)-3)/6.4;
        events[level]=+(sample.now-start-crossing).toFixed(3);
      }
    }
    if(recovered&&events.Warning&&events.Critical&&sample.chart) break;
    await delay(250);
  }
  assert(unreadable&&recovered&&independent,'Dashboard unreadable and independent recovery');
  assert(events.Warning!=null&&events.Critical!=null,'Visible threshold transitions');
  const screenshot=await cdp('Page.captureScreenshot',{format:'png'});
  writeFileSync(hosted?'data/hosted.png':'data/dashboard.png',Buffer.from(screenshot.data,'base64'));
  await click('AI Copilot');
  await waitFor(()=>evaluate("document.querySelector('h1')?.textContent==='AI Operations Copilot'"),'copilot page');
  await click('What was the peak pressure in the last 10 minutes?');
  await waitFor(()=>evaluate("document.querySelector('.answer-text')?.textContent.includes('bar') && !!document.querySelector('.evidence .diagnostic-row')"),'copilot evidence');
  await click('हिन्दी');
  await click('कौन सा गेज सीमा के सबसे करीब है?');
  await waitFor(()=>evaluate("document.querySelector('.answer-text')?.textContent.includes('सीमा')"),'Hindi copilot answer');
  await click('Live Vision');
  await waitFor(()=>evaluate("document.querySelector('#input-source')!==null"),'input selector');
  if (hosted) {
    await evaluate("(()=>{const select=document.querySelector('#input-source');select.value='camera';select.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
    await click('Start input');
    await waitFor(()=>evaluate("document.querySelector('.preview-caption')?.innerText.includes('Live camera') && document.querySelector('.preview img')?.naturalWidth===640"),'browser camera upload');
    await click('Stop capture');
    await waitFor(()=>evaluate("document.querySelector('.preview-caption')?.innerText.includes('Synthetic demo') && document.querySelector('.preview img')?.naturalWidth===960"),'stop camera');
    await click('Trend Intelligence');
    await waitFor(()=>evaluate("document.querySelector('h1')?.innerText==='Trend Intelligence' && !!document.querySelector('.recharts-area')"),'trend chart');
    await evaluate("[...document.querySelectorAll('aside button')].find(b=>b.textContent.includes('Alarm Centre')).click()");
    await waitFor(()=>evaluate("document.querySelector('h1')?.innerText==='Alarm Centre' && document.body.innerText.includes('Critical')"),'alarm history');
  } else {
  await evaluate("(()=>{const select=document.querySelector('#input-source');select.value='video';select.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
  await click('Start input');
  await waitFor(()=>evaluate("document.querySelector('.preview-caption')?.innerText.includes('Prerecorded video · synthetic fixture') && document.querySelector('.preview img')?.naturalWidth>0"),'prerecorded fixture through dashboard');
  await evaluate("(()=>{const select=document.querySelector('#input-source');select.value='synthetic';select.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
  await click('Start input');
  await waitFor(()=>evaluate("document.querySelector('.preview-caption')?.innerText.includes('Synthetic demo') && document.querySelector('.preview img')?.naturalWidth>0"),'return to synthetic demo');
  }
  delays.sort((a,b)=>a-b);
  const result={
    verified:['rendered chart and preview','WebSocket connected','UI demo reset','five tap calibration and saved reading','warning and critical transitions','unreadable state and independent second gauge','recovery','English and Hindi copilot evidence',hosted?'Chromium simulated camera upload, stop, trend chart and alarm history':'prerecorded synthetic fixture input and return to live synthetic rendering'],
    automated_calibration_seconds:calibrationSeconds,
    browser_update_observations:delays.length,
    frame_to_browser_dom_p95_seconds:delays.length?+delays[Math.floor((delays.length-1)*.95)].toFixed(3):null,
    frame_to_browser_dom_max_seconds:delays.length?+delays.at(-1).toFixed(3):null,
    threshold_to_visible_event_seconds:events,
    screenshot:hosted?'data/hosted.png':'data/dashboard.png',
  };
  writeFileSync(hosted?'data/hosted-verification.json':'data/browser-verification.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
} finally {
  socket?.close();
  browser.kill();
  if (hosted) browser.unref();
}
