// Node 20: node --experimental-websocket scripts/check-task-motions.mjs
// Exercises real 2D/3D task gestures and interruption/interaction priority.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const fixture = (_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<body style="background:#202329;color:white;margin:0"><script type="module">
import { KuroCatEngine } from '/src/catEngine.ts';
import { KuroCatEngine3D } from '/src/catEngine3d.ts';

window.runTaskChecks = () => {
  const results=[];
  let now=1000;performance.now=()=>now;Math.random=()=>0;
  const assert=(value,message)=>{if(!value)throw Error(message)};
  for(const [mode,Engine] of [['2D',KuroCatEngine],['3D',KuroCatEngine3D]]) {
    const source=document.createElement('canvas');source.style.cssText='width:420px;height:440px';
    const holder=document.createElement('div');holder.style.cssText='width:420px;height:440px';holder.append(source);document.body.append(holder);const engine=new Engine(source,{embedded:true});engine.stop();
    const step=ms=>{for(let i=0;i<Math.ceil(ms/20);i++){now+=20;if(mode==='3D'){engine.lastFrameMs=now;engine.update(.02)}else engine.update(.02,now)}engine.stop()};
    const row=document.createElement('div');row.style.cssText='display:flex;flex-wrap:wrap';document.body.append(row);
    const picture=label=>{
      if(mode==='3D')engine.renderer.render(engine.scene,engine.camera);else engine.render();
      const frame=document.createElement('canvas');frame.width=source.width;frame.height=source.height;
      frame.getContext('2d').drawImage(source,0,0);frame.style.cssText='width:240px;height:auto;display:block';
      const figure=document.createElement('div');figure.textContent=mode+' '+label;figure.append(frame);row.append(figure);
    };
    engine.setTaskWorking(true);engine.stop();step(12600);
    assert(engine.taskPose.lookDown>0,mode+' missing keyboard glance');picture('glance');
    step(18000);assert(Math.abs(engine.taskPose.headRoll)>0,mode+' missing tilt');picture('tilt');
    step(18000);assert(engine.taskPose.wrist>0,mode+' missing wrist motion');picture('wrist');
    engine.pauseTaskMotion();engine.triggerTaskInterrupted();step(500);
    assert(engine.taskPose.settle>0,mode+' missing cancellation motion');picture('cancel');
    engine.setTaskWorking(true);step(20);assert(engine.taskPose.settle===0,mode+' stale cancellation');
    step(12600);engine.patHead(1);step(200);assert(engine.taskPose.lookDown===0,mode+' fidget overrides pet');
    assert(engine.shouldPauseAutoTyping(),mode+' pet does not pause typing');
    step(2000);engine.setTaskWaiting(true);step(600);
    assert(engine.taskPose.attention>0,mode+' waiting does not look at viewer');picture('waiting');
    engine.patHead(1);step(300);
    assert(engine.taskPose.acknowledge>0&&engine.taskWaiting,mode+' waiting tap must acknowledge without confirming');picture('reply');
    engine.setTaskWorking(true);step(20);assert(engine.taskPose.attention===0,mode+' stale waiting pose');
    for(let i=0;i<20;i++){engine.petGesture.stroke(now,1);step(100)}
    step(600);assert(engine.petArmTuck>0.1&&engine.shouldPauseAutoTyping(),mode+' missing pet afterglow');picture('afterglow');
    if(mode==='3D')assert(engine.arms.every(arm=>arm.shoulder.distanceTo(arm.hand)<1.4),mode+' petting arm still stretched to mouse');
    step(1500);assert(!engine.shouldPauseAutoTyping(),mode+' petting never resumes work');picture('resume');
    engine.setTaskWorking(false);engine.clearTaskCompletion();
    for(const style of ['nod','stretch','tired']) {
      engine.triggerTaskCompletion(style==='tired',false,style);step(style==='nod'?400:800);
      const finish=engine.taskFinish.pose(now);
      assert(style==='nod'?finish.nod>0:style==='stretch'?engine.idleStretch>0:finish.slump>0,mode+' missing completion '+style);
      picture(style);
      engine.pauseTaskMotion();step(20);assert(!engine.taskFinish.pose(now).active,mode+' completion ignores real input');
      step(2000);
    }
    engine.triggerTaskCompletion(false,false,'stretch');step(800);
    engine.setPrivacyMode(true);step(200);
    assert(!engine.taskFinish.pose(now).active,mode+' privacy leaves completion active');assert(engine.taskPose.wrist===0&&engine.taskPose.lookDown===0,mode+' privacy motion');
    engine.setTaskWorking(false);engine.stop();holder.remove();if(mode==='3D')engine.dispose();
    results.push(mode+': three fidgets, cancellation, restart, waiting response, pet afterglow, three completion styles, real-input cancellation, privacy PASS');
  }
  return results;
};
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
  await call('Emulation.setDeviceMetricsOverride',{width:1000,height:1850,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:server.resolvedUrls.local[0]+'task-test'});
  for(let i=0;i<100&&!await evaluate('Boolean(window.runTaskChecks)');i++)await wait(100);
  const results=await evaluate('runTaskChecks()');
  assert.equal(results.length,2);
  console.log(results.join('\n'));
  const shot=await call('Page.captureScreenshot',{format:'png'});
  const output=path.join(tmpdir(),'kurocat-task-motion.png');
  await writeFile(output,Buffer.from(shot.result.data,'base64'));
  console.log('Preview: '+output);
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await server.close();
  await new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));
  await rm(profile,{recursive:true,force:true});
}
