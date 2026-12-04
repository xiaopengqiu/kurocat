// Node 20: node --experimental-websocket scripts/check-cat-switch-poses.mjs
// Exercises the real renderers with deliberately conflicting live cursor/paw state.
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
import { catSwitchMotion } from '/src/catSwitch.ts';
window.runSwitchChecks = () => {
  const results = [];
  const assert = (value, reason) => { if (!value) throw Error(reason); };
  for (const [mode, Engine] of [['2D', KuroCatEngine], ['3D', KuroCatEngine3D]]) {
    const source = document.createElement('canvas');
    source.style.cssText = 'width:420px;height:440px';
    document.body.append(source);
    const engine = new Engine(source, {embedded:true});
    engine.stop();
    if (mode === '3D') engine.update(1/60);
    const setLive = sign => {
      if (mode === '3D') {
        Object.assign(engine.headRot, {yaw:sign*.3, pitch:sign*.15, roll:sign*.1});
        for (const eye of engine.eyes) eye.mat.uniforms.uPupilCenter.value.set(sign*.3, sign*.15);
        engine.paws.L.pos.set(sign*2, .2, 1.8);
        engine.paws.R.pos.set(-sign*1.5, .3, 1.5);
      } else {
        engine.eyeLookX=sign; engine.eyeLookY=sign; engine.headTilt=sign*.2;
        engine.leftPaw.pos={x:210+sign*180,y:400};
        engine.rightPaw.pos={x:210-sign*150,y:390};
        engine.leftPaw.mode='mouse'; engine.leftPaw.idleWeight=0;
      }
    };
    const liveState = () => mode === '3D'
      ? JSON.stringify({head:engine.headRot, pupils:engine.eyes.map(e=>e.mat.uniforms.uPupilCenter.value.toArray()), paws:[engine.paws.L.pos.toArray(),engine.paws.R.pos.toArray()]})
      : JSON.stringify({head:engine.headTilt, gaze:[engine.eyeLookX,engine.eyeLookY], paws:[engine.leftPaw.pos,engine.rightPaw.pos], motion:engine.switchMotion});
    const pixels = canvas => canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    for (const style of ['polite','peek','grumpy']) for (const role of ['incoming','outgoing']) {
      const face=role==='outgoing'&&style==='grumpy'?'angry':'rest';
      setLive(-1);
      const before=liveState();
      const first=engine.captureSwitchFrame(face,catSwitchMotion(450,role,style));
      assert(liveState()===before, mode+' capture mutated live input state');
      setLive(1);
      const second=engine.captureSwitchFrame(face,catSwitchMotion(450,role,style));
      const a=pixels(first), b=pixels(second);
      assert(a.some((v,i)=>i%4===3&&v>0),mode+' empty frame');
      assert(a.every((v,i)=>v===b[i]),mode+' '+role+' still follows live mouse');
      results.push(mode+' '+style+' '+role+': cursor-independent pose, live state restored');
    }
    const row=document.createElement('div');row.style.display='flex';
    for (const [role,ms] of [['incoming',130],['outgoing',450],['incoming',450],['incoming',1500]]) {
      const figure=document.createElement('div');figure.textContent=mode+' '+role+' '+ms+'ms';
      const frame=engine.captureSwitchFrame(role==='outgoing'?'angry':'rest',catSwitchMotion(ms,role));
      frame.style.cssText='display:block;width:240px;height:auto';figure.append(frame);row.append(figure);
    }
    document.body.append(row);source.remove();
    if (mode==='3D') engine.dispose();
  }
  return results;
};
</script>`);
};
const server = await createServer({
  server: { host: '127.0.0.1', port: 0 }, configFile: false,
  plugins: [{name:'switch-fixture', configureServer(server) { server.middlewares.use('/switch-test', fixture); }}],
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
  await call('Emulation.setDeviceMetricsOverride',{width:1000,height:600,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:server.resolvedUrls.local[0]+'switch-test'});
  for(let i=0;i<100&&!await evaluate('Boolean(window.runSwitchChecks)');i++)await wait(100);
  const results=await evaluate('runSwitchChecks()');
  assert.equal(results.length,12);
  console.log(results.join('\n'));
  const shot=await call('Page.captureScreenshot',{format:'png'});
  const output=path.join(tmpdir(),'kurocat-switch-poses.png');
  await writeFile(output,Buffer.from(shot.result.data,'base64'));
  console.log('Preview: '+output);
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await server.close();
  await new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));
  await rm(profile,{recursive:true,force:true});
}
