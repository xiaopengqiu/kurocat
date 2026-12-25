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
import {DEFAULT_BUILTIN_CATS} from '/src/catSkins.ts';
import { playHandover } from '/src/catHandover.ts';
import { CatSwitchAnimation, catSwitchMotion, catSwitchPose, CAT_SWITCH_SAMPLE_MS, CAT_SWITCH_MS } from '/src/catSwitch.ts';
window.runSwitchChecks = async () => {
  const results = [];
  const assert = (value, reason) => { if (!value) throw Error(reason); };
  for (const [mode, Engine] of [['2D', KuroCatEngine], ['3D', KuroCatEngine3D]]) {
    const source = document.createElement('canvas');
    source.style.cssText = 'width:420px;height:440px';
    const holder=document.createElement('div');holder.style.width='420px';holder.append(source);document.body.append(holder);
    const engine = new Engine(source, {embedded:true});
    engine.stop();
    const skin={...DEFAULT_BUILTIN_CATS.find(x=>x.id==='ragdoll'),id:'calico',builtin:false,furColor:'#f7f4ec',furSecondaryColor:'#282625',pattern:'calico',calicoPatchColor:'#e99031',tailColor:'#e99031',tailTipColor:'#282625'};
    if(mode==='3D')engine.setCatSkin(skin);else engine.setCatAppearance('calico',skin);
    if (mode === '3D') {engine.setCollar('red');engine.update(1/60);}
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
      ? JSON.stringify({stance:engine.switchWalk,shaderStance:engine.furSystem.uniforms.uSwitchWalk.value,root:engine.catRoot.rotation.toArray(),hind:engine.hindPaws.map(p=>[p.position.toArray(),p.parent===engine.catRoot]),head:engine.headRot, pupils:engine.eyes.map(e=>e.mat.uniforms.uPupilCenter.value.toArray()), paws:[engine.paws.L.pos.toArray(),engine.paws.R.pos.toArray()]})
      : JSON.stringify({head:engine.headTilt, gaze:[engine.eyeLookX,engine.eyeLookY], paws:[engine.leftPaw.pos,engine.rightPaw.pos], motion:engine.switchMotion});
    const pixels = canvas => canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    for (const style of ['polite','peek','grumpy']) for (const role of ['incoming','outgoing']) {
      const face=role==='outgoing'?'angry':'rest';
      setLive(-1);
      const before=liveState();
      const first=engine.captureSwitchFrame(face,catSwitchMotion(1200,role,style));
      assert(liveState()===before, mode+' capture mutated live input state');
      setLive(1);
      const second=engine.captureSwitchFrame(face,catSwitchMotion(1200,role,style));
      const a=pixels(first), b=pixels(second);
      assert(a.some((v,i)=>i%4===3&&v>0),mode+' empty frame');
      assert(a.every((v,i)=>v===b[i]),mode+' '+role+' still follows live mouse');
      results.push(mode+' '+style+' '+role+': cursor-independent pose, live state restored');
    }
    // Check the actual rendered limb placement, not just the timeline values.
    if(mode==='3D') {
      const render=engine.renderer.render.bind(engine.renderer);
      let sampled=false;
      const limbSizes={};
      engine.renderer.render=(scene,camera)=>{
        limbSizes[engine.switchWalk>.99?'walk':'sit']=JSON.stringify({
          arms:engine.arms.map(a=>({radii:a.limb.caps.map(c=>c.scale.x),paw:a.paw.scale.toArray()})),
          hindPaws:engine.hindPaws.map(p=>p.scale.toArray()),
        });
        if(engine.switchWalk>.99) {
          sampled=true;
          assert(engine.catRoot.rotation.x===0,'walking still rotates the seated body');
          assert(engine.arms.every(a=>Math.abs(a.shoulder.z-a.hand.z)<.40),'front paws reach ahead of shoulders');
          assert(engine.hindLegs.every(l=>l.fill.mesh.visible),'walking hind legs are hidden');
          const paws=[...engine.arms.map(a=>a.paw),...engine.hindPaws];
          assert(paws.every(p=>p.position.y>=engine.homePos.y && p.position.y<engine.homePos.y+.3),'feet leave ground plane');
          assert(engine.arms.every(a=>a.shoulder.distanceTo(a.hand)<1.2),'walking arm stretches');
        }
        render(scene,camera);
      };
      engine.captureSwitchFrame('rest',catSwitchMotion(500,'incoming'));
      assert(sampled,'four-foot pose was not rendered');
      engine.captureSwitchFrame('rest',catSwitchMotion(3800,'incoming'));
      assert(limbSizes.walk===limbSizes.sit,'sitting and walking use different leg/paw proportions');
      engine.renderer.render=render;
    }
    for (const breed of ['black','ragdoll']) {
      const builtin=DEFAULT_BUILTIN_CATS.find(s=>s.id===breed);
      if(mode==='3D')engine.setCatSkin(builtin);else engine.setCatAppearance(breed,builtin);
      const before=liveState();
      for (const ms of [0,500,1900,3800]) assert(engine.captureSwitchFrame('rest',catSwitchMotion(ms,'incoming')),mode+' '+breed+' missing pose');
      assert(liveState()===before,mode+' '+breed+' capture leaked standing deformation');
    }
    if(mode==='3D')engine.setCatSkin(skin);else engine.setCatAppearance('calico',skin);
    // Reset deliberate extreme input before the visual preview.
    if(mode==='3D') {engine.headRot={yaw:0,pitch:0,roll:0};engine.paws.L.pos.set(-.3,.16,.54);engine.paws.R.pos.set(.3,.16,.54);}
    else {engine.eyeLookX=0;engine.eyeLookY=0;engine.headTilt=0;engine.leftPaw.pos={x:170,y:300};engine.rightPaw.pos={x:220,y:300};}
    const row=document.createElement('div');row.style.display='flex';
    for (const [role,ms] of [['incoming',500],['outgoing',1300],['outgoing',2500],['incoming',3800]]) {
      const figure=document.createElement('div');figure.textContent=mode+' '+role+' '+ms+'ms';
      const frame=engine.captureSwitchFrame(role==='outgoing'?'angry':'rest',catSwitchMotion(ms,role));
      frame.style.cssText='display:block;width:240px;height:auto';figure.append(frame);row.append(figure);
    }
    document.body.append(row);
    const start=performance.now();
    const sequence=engine.captureSwitchSequence('incoming');
    window.captureTimings??=[];window.captureTimings.push({mode,frames:sequence.length,ms:Math.round(performance.now()-start)});
    if (mode==='3D') {
      const stage = document.createElement('div');
      const animation = new CatSwitchAnimation(stage);
      engine.setCatSkin(DEFAULT_BUILTIN_CATS.find(s => s.id === 'black'));
      const opening = engine.captureSwitchFrame('rest');
      engine.setCatSkin(DEFAULT_BUILTIN_CATS.find(s => s.id === 'ragdoll'));
      const closing = engine.captureSwitchFrame('rest');
      const play = () => playHandover(animation, engine, 'black', 'ragdoll', opening, closing, 30);
      const restored = () => !animation.active && !stage.childElementCount && engine.catRoot.visible && engine.catLimbs.visible;
      const pending = play();
      animation.cancel();
      await pending;
      assert(restored(), 'cancelled preparation restarted the handover');
      await play();
      assert(animation.active && !engine.catRoot.visible && stage.childElementCount === 1, 'overlapping 3D actors');
      animation.cancel();
      assert(restored(), 'cancelled handover left the live cat hidden');
      await play();
      await new Promise(resolve => setTimeout(resolve, 1250));
      const frame = stage.firstElementChild;
      const rgba = pixels(frame);
      for (const x of [.3, .7]) {
        const pixel = Math.floor(frame.height * .6) * frame.width + Math.floor(frame.width * x);
        assert(rgba[4 * pixel + 3] > 0, 'missing actor during handover');
      }
      await new Promise(resolve => setTimeout(resolve, 3900));
      assert(restored(), 'completed handover did not restore the live cat');
      results.push('3D built-in handover: preparation, cancellation, two actors and final seat');
      engine.dispose();
    }
    holder.remove();
  }
  return results;
};
window.makeSwitchPreview=(single=false)=>{
 const holder=document.createElement('div');holder.style.width='420px';document.body.append(holder);
 const canvas=document.createElement('canvas');canvas.style.cssText='width:420px;height:440px';holder.append(canvas);
 const engine=new KuroCatEngine3D(canvas,{embedded:true});engine.stop();engine.update(1/60);
 engine.setCatSkin(DEFAULT_BUILTIN_CATS.find(x=>x.id==='ragdoll'));engine.setCollar('red');
 const old=engine.captureSwitchSequence('outgoing');
 engine.setCatSkin({...DEFAULT_BUILTIN_CATS.find(x=>x.id==='ragdoll'),id:'calico',builtin:false,furColor:'#f7f4ec',eyeColorTop:'#c8e562',eyeColorBottom:'#92b846',pattern:'calico',calicoPatchColor:'#e99031',tailColor:'#e99031',tailTipColor:'#282625'});
 const next=single ? Array.from({length:115},(_,i)=>{
 const motion=catSwitchMotion(i*CAT_SWITCH_SAMPLE_MS,'incoming');
 return engine.captureSwitchFrame('rest',{...motion,turn:-1.35});
 }) : engine.captureSwitchSequence('incoming');
 engine.setSwitchDeskOnly(true);
 const desk=document.createElement('canvas');desk.width=canvas.width;desk.height=canvas.height;desk.getContext('2d').drawImage(canvas,0,0);
 const output=document.createElement('canvas');output.width=420;output.height=440;const ctx=output.getContext('2d');const frames=[];
 for(let ms=0;ms<=CAT_SWITCH_MS;ms+=CAT_SWITCH_SAMPLE_MS){
  const pose=catSwitchPose(ms),i=Math.floor(ms/CAT_SWITCH_SAMPLE_MS);
  ctx.fillStyle='#202329';ctx.fillRect(0,0,420,440);ctx.drawImage(desk,0,0,420,440);
  if(!single) ctx.drawImage(old[Math.min(i,old.length-1)],pose.oldX*4.2,0,420,440);
  ctx.drawImage(next[Math.min(i,next.length-1)],single?0:pose.newX*4.2,0,420,440);
  frames.push(output.toDataURL('image/png').split(',')[1]);
 }
 holder.remove();engine.dispose();return frames;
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
  assert.equal(results.length,13);
  console.log(results.join('\n'));
  console.log(await evaluate('window.captureTimings'));
  const shot=await call('Page.captureScreenshot',{format:'png'});
  const output=path.join(tmpdir(),'kurocat-switch-poses.png');
  await writeFile(output,Buffer.from(shot.result.data,'base64'));
  console.log('Preview: '+output);
  if(process.env.SWITCH_PREVIEW) {
    const frames=await evaluate('makeSwitchPreview()');
    await writeFile(process.env.SWITCH_PREVIEW,JSON.stringify(frames));
    console.log('Animation frames: '+process.env.SWITCH_PREVIEW);
    await writeFile(process.env.SWITCH_PREVIEW+'.single',JSON.stringify(await evaluate('makeSwitchPreview(true)')));
  }
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await server.close();
  await new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));
  await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
