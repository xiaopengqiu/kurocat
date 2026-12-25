// Node 20: node --experimental-websocket scripts/check-pet-play.mjs
// Exercises real 2D/3D task gestures and interruption/interaction priority.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const fixture=(_req,res)=>{
res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<meta charset="utf-8"><body style="background:#202329;color:#eee;margin:0"><script type="module">
import {KuroCatEngine} from '/src/catEngine.ts';
import {KuroCatEngine3D} from '/src/catEngine3d.ts';
import {DEFAULT_BUILTIN_CATS} from '/src/catSkins.ts';
import {holidayRuntime} from '/src/holiday.ts';
import {PlayControls} from '/src/playControls.ts';
import '/src/style.css';
window.runTaskChecks=()=>{
 document.body.style.setProperty('background','#202329','important');
 let now=1000;performance.now=()=>now;Math.random=()=>0;holidayRuntime.configure({holidayMode:'off'});
 const assert=(condition,message)=>{if(!condition)throw Error(message)},results=[];
 for(const [mode,Engine] of [['2D',KuroCatEngine],['3D',KuroCatEngine3D]]){
  const holder=document.createElement('div');holder.style.cssText='width:378px;height:400px';const source=document.createElement('canvas');source.style.cssText='width:378px;height:400px';holder.append(source);document.body.append(holder);
  const engine=new Engine(source,{embedded:true});engine.stop();if(mode==='3D')engine.setCatSkin(DEFAULT_BUILTIN_CATS.find(x=>x.id==='ragdoll'));else engine.setCatAppearance('ragdoll');
  engine.setDeskToy(true);
  const step=ms=>{for(let i=0;i<Math.ceil(ms/20);i++){now+=20;if(mode==='3D'){engine.lastFrameMs=now;engine.update(.02)}else engine.update(.02,now)}engine.stop()};
  const row=document.createElement('div');row.style.cssText='display:flex;flex-wrap:wrap';document.body.append(row);
  const picture=label=>{if(mode==='3D')engine.renderer.render(engine.scene,engine.camera);else engine.render();const frame=document.createElement('canvas');frame.width=source.width;frame.height=source.height;frame.getContext('2d').drawImage(source,0,0);frame.style.cssText='width:195px;height:auto;display:block';const box=document.createElement('div');box.textContent=mode+' '+label;box.append(frame);row.append(box)};
  for(const expected of ['bat','hug','roll']){
   engine.startPetPlay('toy');step(700);assert(engine.playPose.mode===expected,mode+' missing '+expected);assert(engine.getPetPlayState().toy,mode+' missing toy hit target');assert(engine.shouldPauseAutoTyping(),mode+' typing interrupts game');
   if(mode==='3D')assert(engine.arms.every(x=>x.shoulder.distanceTo(x.hand)<1.7),'stretched toy arm');picture({bat:'拍球',hug:'抱球',roll:'推球'}[expected]);step(3000);assert(!engine.playPose.active,'toy never settles');
  }
  const moveMouse=()=>{engine.pauseTaskMotion();engine.onGlobalMouseMove(.8,.7);engine.onWindowCursor(.75,.65,true);step(300)};
  engine.setDeskToy(false);
  engine.startPetPlay('fly');step(600);moveMouse();
  assert(engine.playPose.mode==='fly' && engine.playPose.visible,mode+' mouse dismissed firefly');
  assert(!engine.getPetPlayState().toy,mode+' firefly captures ball clicks');
  picture('追飞虫');step(2800);picture('合爪');step(1400);
  assert(!engine.playPose.active && !engine.getPetPlayState().toy,'firefly does not expire');
  engine.startPetPlay('tail');step(1400);picture('追尾巴');
  assert(engine.playPose.mode==='tail' && !engine.getPetPlayState().toy,'tail play missing');
  step(2300);assert(!engine.playPose.active,'tail never settles');
  engine.setDeskToy(true);
  engine.startPetPlay('peek');step(900);moveMouse();
  assert(engine.playPose.peek>.8,mode+' ordinary mouse movement dismisses peek');picture('躲猫猫');
  engine.onMouseDown('left');step(20);assert(!engine.playPose.active,'button does not stop game');engine.onMouseUp('left');
  engine.startPetPlay('fly');step(200);engine.onKeyDown(65,false);step(20);assert(!engine.playPose.active,'key does not stop game');engine.onKeyUp(65);
  engine.startPetPlay('toy');step(200);engine.setTaskWaiting(true);step(20);assert(!engine.playPose.active,'waiting does not take priority');engine.setTaskWaiting(false);
  engine.startPetPlay('toy');step(200);engine.setPrivacyMode(true);step(20);assert(!engine.getPetPlayState().toy,'privacy leaks interactive toy');
  engine.setPrivacyMode(false);engine.setDeskToy(false);step(20);assert(!engine.getPetPlayState().toy,'disabled toy remains');
  engine.stop();holder.remove();if(mode==='3D')engine.dispose();results.push(mode+': toy variations, firefly, tail, pointer movement, key/waiting/privacy and hit regions PASS');
 }
 let active=false,action,rects=[];
 const target={setDeskToy(){},startPetPlay(value){action=value;active=true},stopPetPlay(){active=false},getPetPlayState(){return {active,toy:{x:100,y:120,radius:12}}}};
 const controls=new PlayControls(()=>target,()=>true,value=>{rects=value},()=>{},()=>{},()=>[]);
 controls.sync();assert(rects.length===1,'idle must capture only the ball');
 document.querySelector('.pet-play-hit').click();assert(action==='toy','toy click does not start action');
 controls.start('fly');assert(action==='fly'&&rects.length===2,'manual game missing stop region');
 document.querySelector('.pet-play-stop').click();assert(!active&&rects.length===1,'stop region did not clear');
 results.push('Controls: toy click, stop button and bounded capture regions PASS');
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
  await call('Emulation.setDeviceMetricsOverride',{width:1400,height:1850,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:server.resolvedUrls.local[0]+'task-test'});
  for(let i=0;i<100&&!await evaluate('Boolean(window.runTaskChecks)');i++)await wait(100);
  const results=await evaluate('runTaskChecks()');
  assert.equal(results.length,3);
  console.log(results.join('\n'));
  const shot=await call('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1400,height:490,scale:1}});
  const output=path.join(tmpdir(),'kurocat-games.png');
  await writeFile(output,Buffer.from(shot.result.data,'base64'));
  console.log('Preview: '+output);
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await server.close();
  await new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));
  await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
