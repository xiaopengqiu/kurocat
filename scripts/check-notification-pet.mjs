// Node 20: node --experimental-websocket scripts/check-notification-pet.mjs
// Verify real 2D/3D ear clearance, viewport clamping and space reuse.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const fixture = (_req,res)=>{
res.setHeader('Content-Type','text/html; charset=utf-8');
res.end(`<meta charset="utf-8"><style>html,body{background:#17191e!important}</style><body style="background:#17191e;margin:0"><canvas id="pet-canvas"></canvas><div class="pet-notifications"><div id="download" class="update-toast hidden"><span class="update-toast-text"></span></div><div id="agent-bubble" class="agent-bubble hidden"></div></div><script type="module">
import '/src/style.css';
import {holidayRuntime} from '/src/holiday.ts';
import { KuroCatEngine } from '/src/catEngine.ts';
import { KuroCatEngine3D } from '/src/catEngine3d.ts';
import {observePetNotificationSpace,showPetNotification,setUpdateNotificationText} from '/src/petNotifications.ts';
const mode=new URLSearchParams(location.search).get('mode');
const theme=new URLSearchParams(location.search).get('theme')||'off';holidayRuntime.configure({holidayMode:theme,holidayEffects:'off'});
const canvas=document.querySelector('canvas');
const engine=new (mode==='3d'?KuroCatEngine3D:KuroCatEngine)(canvas,{embedded:false});
engine.setTaskWorking(true); engine.start();
await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
window.chooseTheme=theme=>holidayRuntime.configure({holidayMode:theme,holidayEffects:'off'});
observePetNotificationSpace(document.querySelector('.pet-notifications'),()=>engine.resize(),()=>{const head=engine.getNotificationAnchor();if(head&&!window.initialHead)window.initialHead=head;return head});
const agent=document.querySelector('#agent-bubble');agent.classList.add('working');agent.innerHTML='<span class="agent-bubble-icon"></span><span class="agent-bubble-label">正在处理这一步…</span><span class="agent-bubble-elapsed">1分35秒</span>';
showPetNotification(agent);
const download=document.querySelector('#download');setUpdateNotificationText(download.querySelector('span'),'正在下载 v5.1.11…',7);showPetNotification(download);
window.probe=()=>({head:engine.getNotificationAnchor(),rect:document.querySelector('.pet-notifications').getBoundingClientRect().toJSON()});window.ready=true;
</script>`);
};
const server = await createServer({
  server: { host: '127.0.0.1', port: 0 }, configFile: false,
  plugins: [{name:'task-fixture', configureServer(server) { server.middlewares.use('/task-test', fixture); }}],
});
await server.listen();
const profile = await mkdtemp(path.join(tmpdir(), 'kurocat-switch-poses-'));
const chrome = spawn(process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless', '--no-first-run', '--disable-background-networking', '--enable-unsafe-swiftshader',
  '--use-gl=angle', '--use-angle=swiftshader', '--remote-debugging-port=0', '--user-data-dir='+profile, 'about:blank',
], {stdio:'ignore'});
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
let ws;
try {
  let port;
  for(let i=0;i<100;i++) { try { port=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];break; } catch { await wait(50); } }
  assert.ok(port,'Chrome failed to start');
  const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws=new WebSocket(tabs[0].webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
  let id=0;const pending=new Map();
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){pending.get(m.id)?.(m);pending.delete(m.id)}};
  const call=(method,params={})=>new Promise(resolve=>{pending.set(++id,resolve);ws.send(JSON.stringify({id,method,params}))});
  const evaluate=async expression=>{
    const result=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert.ok(!result.result?.exceptionDetails,JSON.stringify(result.result?.exceptionDetails));
    return result.result?.result?.value;
  };
  for(const mode of ['2d','3d']) for(const theme of ['off','halloween','mid-autumn']) for(const [width,height] of [[260,220],[420,440]]) {
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:2,mobile:false});
    await call('Page.navigate',{url:server.resolvedUrls.local[0]+'task-test?mode='+mode+'&theme='+theme});
    for(let i=0;i<100&&!await evaluate('Boolean(window.ready)');i++)await wait(100);
    assert.ok(await evaluate('Boolean(window.ready)'),'engine fixture failed');
    await wait(1500);
    const bounds=await evaluate(`({pet:document.querySelector('canvas').getBoundingClientRect().top,notices:document.querySelector('.pet-notifications').getBoundingClientRect().bottom})`);
    const placement=await evaluate('probe()');
    assert.ok(Math.abs(placement.head.y-placement.rect.bottom-10)<7,'ear gap incorrect: '+JSON.stringify(placement));
    const expectedCenter=Math.max(placement.rect.width/2,Math.min(width-placement.rect.width/2,placement.head.x));
    assert.ok(Math.abs(expectedCenter-placement.rect.x-placement.rect.width/2)<7,'head center mismatch: '+JSON.stringify(placement));
    assert.ok(placement.rect.left>=-1&&placement.rect.right<=width+1,'stack clipped');
    const initial=await evaluate('initialHead');
    if(initial.y>=placement.rect.height+10)assert.equal(bounds.pet,14,'ample headroom should not resize the pet');
    assert.ok(bounds.pet<height*(theme === 'off' ? .35 : .65),'camera initialization excessively shrank pet: '+JSON.stringify(bounds));
    const shot=await call('Page.captureScreenshot',{format:'png'});
    const output=path.join(tmpdir(),'kurocat-anchored-'+mode+'-'+theme+'-'+width+'.png');
    await writeFile(output,Buffer.from(shot.result.data,'base64'));
    console.log(mode+'/'+theme+' PASS '+JSON.stringify(bounds)+' '+output);
    if(theme==='off'&&width===420){
      await evaluate(`chooseTheme('halloween')`);await wait(900);
      const switched=await evaluate('probe()');
      assert.ok(switched.head.y-switched.rect.bottom>=3,'changing outfits overlaps the bubble');
      await evaluate(`chooseTheme('off')`);await wait(600);
      assert.ok(await evaluate(`document.querySelector('canvas').getBoundingClientRect().top`)<=bounds.pet+8,'removing the hat must restore the previous space allocation');
    }
    await evaluate(`document.querySelector('#download').classList.add('hidden')`);
    await wait(500);
    const solo=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(path.join(tmpdir(),'kurocat-anchored-solo-'+mode+'-'+theme+'-'+width+'.png'),Buffer.from(solo.result.data,'base64'));
  }

} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await server.close();
  await new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));
  await rm(profile,{recursive:true,force:true});
}
