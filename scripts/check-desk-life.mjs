// Node 20: node --experimental-websocket scripts/check-desk-life.mjs
// Real cat engines with local stand-ins for Tauri and the two Visit sockets.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const fixture = (_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><body style="background:#354052!important"><canvas id="pet-canvas"></canvas><canvas id="pet-canvas-3d"></canvas><script type="module">
import '/src/style.css';
import {DeskLife} from '/src/deskLife.ts';
import {KuroCatEngine} from '/src/catEngine.ts';
import {KuroCatEngine3D} from '/src/catEngine3d.ts';
import {DEFAULT_BUILTIN_CATS as cats} from '/src/catSkins.ts';
import {setActiveLocale} from '/src/i18n.ts';
import {holidayRuntime} from '/src/holiday.ts';
import {loadAquariumState,addCaughtFishToAquarium,saveAquariumState} from '/src/aquariumTypes.ts';
import {loadFishingSnapshot} from '/src/fishingTypes.ts';
setActiveLocale('zh-CN');
holidayRuntime.configure({holidayMode:'off'});
const A = document.querySelector('#pet-canvas'), B = document.querySelector('#pet-canvas-3d');
const flat = new KuroCatEngine(A), solid = new KuroCatEngine3D(B);
const rag = cats.find(c=>c.id==='ragdoll');
flat.setCatAppearance('ragdoll',rag); solid.setCatSkin(rag);
let spatial=solid;
const app = new DeskLife({flat,spatial:()=>spatial,breed:()=>rag.id,cats:()=>cats,allowed:()=>true,privacy:()=>false,prepare(){}});
window.app=app;
window.mode = is3d => {
 app.stop();
 spatial=is3d?solid:null;
 A.classList.toggle('hidden',is3d); B.classList.toggle('hidden',!is3d);
 flat.stop(); solid.stop(); app.target.resize(); app.sync();
};
window.mode(true);
window.check = (ok,msg) => {if(!ok) throw Error(msg)};
window.drawPose = async (action, age, begin=true) => {
 if(begin) await app.start(action);
 const engine=app.target;
 engine.stop();
 const now=performance.now();
 const life=engine.life;
 life.startAt=now-age; life.lastFrame=now-15;
 for(let i=0;i<10;i++){
  engine.lastFrameMs=now;
  engine.update(.033,now);
 }
 app.sync();
 if(spatial) {
  spatial.externalRenderHook?.(.035);
  spatial.renderer.render(spatial.scene,spatial.camera);
 } else flat.render();
 return {action:life.action,point:engine.features().mouth, stage:document.querySelector('#life-stage').innerText};
};
window.wandPose = async (btState) => {
 const life=app.target.life;
 life.start('wand',performance.now());
 life.wand={active:true,btState,moodTier:'calm',aloof:false,stalkMode:'crouch_wiggle',
    stalkProgress:.7,creepStep:0,maxCreepSteps:2,trajectory:'parabola',pounceProgress:.47,
    facing:1,velX:.6,velY:0,isDrifting:false,isSkidding:false,gazeX:.3,gazeYUp:.1};
 for(let i=0;i<15;i++)life.driver.step(life.wand,.025);
 return drawPose('wand',750,false);
};
window.fill = () => {
 let tank=loadAquariumState();
 for(const speciesId of ['koi','salmon','angler','turtle','manta','puffer']) tank=addCaughtFishToAquarium(tank,{speciesId,quality:2,cm:12}).nextState;
 saveAquariumState(tank);
};
for(const {prototype} of [(await import('/src/fishingDesktop.ts')).DesktopFishingController,
    (await import('/src/fishingDesktop2d.ts')).DesktopFishingController2D]){
 const start = prototype.start;
 prototype.start = function(){window.boat=this;return start.call(this)};
}
window.testCatch = () => {
 const toggle = document.querySelector('.life-fishing-mode');
 toggle.click();
 check(loadFishingSnapshot().playMode==='manual','manual mode');
 const before=loadFishingSnapshot();
 const count=loadAquariumState().tankFish.length;
 const species=spatial?'salmon':'koi';
 boat.triggerBite(species);boat.finishCatch(false);
 check(loadAquariumState().tankFish.length===count+1,'no fish');
 toggle.click();check(loadFishingSnapshot().playMode==='companion','auto mode');
 boat.triggerBite(species);boat.finishCatch(true);
 const after=loadFishingSnapshot();
 check(after.caughtCount===before.caughtCount+2,'lost catch');
 check(loadAquariumState().tankFish.length===count+1,'duplicate fish');
 check(Object.keys(after.treatBag).some(f=>after.treatBag[f]>before.treatBag[f]),'no treats');
 return [species,after.treatBag];
};
window.testLife = async () => {
 const life=app.target.life;
 const {mouth,radius,tail}=app.target.features();
 check(app.zone(mouth.x,mouth.y-radius*.1)==='nose','nose');
 check(app.zone(mouth.x,mouth.y+radius*.32)==='chin','chin');
 const tip=tail.at(-1);
 check(app.tailBounds().some(([l,t,r,b])=>tip.x>=l*innerWidth&&tip.x<=r*innerWidth&&tip.y>=t*innerHeight&&tip.y<=b*innerHeight),'native tail capture');
 check(app.zone(tail.at(-1).x,tail.at(-1).y)==='tailPoke','tail');
 for(let i=0;i<12;i++)life.start('chin',0);
 life.stop();life.select('ragdoll');life.point('chin',100);
 check(life.pose(790).chin>0,'anticipating chin');
 for(let i=0;i<8;i++)life.start('tailPoke',0);
 life.stop();life.point('tailPoke',100);check(life.pose(740).tail>0,'guard tail');
 life.pat(200);check(life.step(1740,500,true).a==='knead','knead after pat');
 life.start('knit',1);life.knitting.totalSeconds=5399.6;life.step(510,0,true);
 check(life.knitting.wearSantaHat,'hat unlock');
 life.start('knit',530);life.knitting.scarfSeconds=5399.6;life.step(1050,0,true);
 check(life.knitting.wearChristmasScarf,'scarf unlock');
 life.start('doze',1,true);life.pointerMoved();check(!life.active,'idle did not wake');
 life.start('yawn',1);life.pointerMoved();check(life.active,'manual action interrupted');
 life.select('black');life.point('chin',100);check(!life.pose(740).chin,'memory leaked between cats');
 life.select('ragdoll');
 await app.start('hat');await app.start('scarf');
 const stock=loadFishingSnapshot().treatBag.chicken;
 await app.start('treat','chicken');
 const start=life.startAt;
 life.feed(.2,0,false);
 life.step(start+10,0,true);life.step(start+3050,0,true);
 check(life.step(start+3490,0,true).swat>.9,'impatient swat');
 app.stop();check(loadFishingSnapshot().treatBag.chicken===stock,'early deduction');
 await app.start('treat','chicken');
 life.feed(0,0,true);
 for(let i=1;i<=44;i++)life.step(life.startAt+100*i,0,true);
 check(life.remaining===0&&loadFishingSnapshot().treatBag.chicken===stock-1,'finish feeding');
 app.stop();app.typing(1);
 for(let i=1;i<=51;i++)app.typing(i*60000);
 check(!app.gift.hidden,'gift');app.gift.click();
 check(JSON.parse(localStorage.getItem('kuro-gifts')).length===1,'claim gift');
 app.stop();
 return 'touch, memory, knead, knitting, feeding, gifts';
};
window.testWand = async () => {
 const pos={x:200,y:300},size={width:420,height:440};
 let mouse={x:730,y:230},moves=[];
 window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'}},invoke:async (method,args)=>{
   switch(method.split('|')[1]){
   case 'current_monitor':return {position:{x:0,y:0},size:{width:1500,height:960},scaleFactor:1,workArea:{position:{x:0,y:0},size:{width:1500,height:960}}};
   case 'outer_position':return pos;
   case 'outer_size':return size;
   case 'cursor_position':return mouse;
   case 'set_position':moves.push(args.value.toJSON());break;
   default:throw Error(method);
   }
 }};
 const rng=Math.random;
 Math.random=()=>.6;
 await app.start('wand');
 Math.random=rng;
 for(let i=0;i<260;i++){
   mouse.x=770+Math.sin(i*.53)*210;
   await new Promise(r=>setTimeout(r,18));
 }
 app.stop();
 await new Promise(r=>setTimeout(r,40));
 check(moves.length>1,'no pursuit');
 const last=moves.at(-1);
 check(last.Physical.x===200&&last.Physical.y===300,'not restored');
 return 'wand positions '+moves.length;
};
window.testVisit = async () => {
 const sent=[];
 const others=[];
 class Socket extends EventTarget {
   static OPEN=1;
   constructor(){super();this.readyState=1;others.push(this);queueMicrotask(()=>this.dispatchEvent(new Event('open')));}
   close(){this.readyState=3;}
   recv(msg){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(msg)}));}
   send(s){
     const m=JSON.parse(s);
     sent.push(m.t);
     const peer=others.find(x=>x!==this);
     if(m.t==='register') {this.id=m.uid;this.recv({t:'registered',uid:this.id});}
     if(m.t==='knock')peer.recv({t:'incoming_knock',fromUid:this.id,fromNick:'Mia',mode:'desk'});
     if(m.t==='knock_reply'&&m.accept){
       this.recv({t:'room_joined',roomId:'r',role:'host',peer:{uid:peer.id,nick:'Mia',breed:'black'}});
       peer.recv({t:'room_joined',roomId:'r',role:'guest',peer:{uid:this.id,nick:'Pip',breed:'black'}});
     }
     if(m.t.startsWith('v_'))peer.recv(m);
   }
 }
 window.WebSocket=Socket;
 const {visit}=await import('/src/visit/friendDesk.ts');
 const b=document.createElement('div');
 localStorage.setItem("kurocat_visit_uid_v1","KC-2222222");
 const v=visit(b,flat,'black',cats,()=>{});
 localStorage.removeItem("kurocat_visit_uid_v1"); app.target.start();
 await app.start('visit');
 await new Promise(r=>setTimeout(r,10));
 const q=sel=>document.querySelector('.life-visit '+sel);
 q('form input').value='KC-2222222';
 q('form').requestSubmit();
 check(!b.querySelector('.life-invite div').hidden,'no incoming invitation');
 b.querySelector('[data-accept]').click();
 check(!q('footer').hidden,'missing peer');
 q('[data-yarn]').click();
 check(!b.querySelector('.life-yarn').hidden,'no yarn');
 q('[data-pat]').click();
 check(sent.includes('v_pat'),'no pat');
 window.other=v;
 return sent;
};
window.ready=true;
</script>`);
};
const server = await createServer({
  server: { host: '127.0.0.1', port: 0 }, configFile: false,
  plugins: [{name:'life-fixture', configureServer(server) { server.middlewares.use('/life-test', fixture); }}],
});
await server.listen();
const profile = await mkdtemp(path.join(tmpdir(), 'kurocat-life-'));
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
  await call('Emulation.setDeviceMetricsOverride',{width:420,height:440,deviceScaleFactor:1,mobile:false});
  const errors=[];
  const previous=ws.onmessage;
  ws.onmessage=e=>{
    const m=JSON.parse(e.data);
    if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error') errors.push(m.params.args.map(arg=>arg.value).join(' '));
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description);
    previous(e);
  };
  await call('Runtime.enable');
  await call('Page.navigate',{url:server.resolvedUrls.local[0]+'life-test'});
  for(let i=0;i<150&&!await evaluate('Boolean(window.ready)');i++)await wait(100);
  assert.ok(await evaluate('Boolean(window.ready)'),JSON.stringify(errors));
  async function shot(name){
    await wait(70);
    const shot=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(path.join(tmpdir(),'kuro-'+name+'.png'),Buffer.from(shot.result.data,'base64'));
    if(errors.length) throw Error(errors.join(' '));
  }
  for(const spatial of [true,false]){
    await evaluate('mode('+spatial+')');
    const prefix=spatial?'3d':'2d';
    for(const state of ['stalk','pounce','catch']){
      const pose=await evaluate('wandPose("'+state+'")');
      assert.ok(pose.point.x>0&&pose.point.x<420&&pose.point.y>0&&pose.point.y<440,JSON.stringify(pose));
      await shot(prefix+state);
    }
    for(const [a,age] of Object.entries({knead:860,groom:1840,doze:1640,yawn:1100,nose:560,chin:900,tailPoke:700,call:940,knit:2020,treat:660,fish:0,...(spatial?{cafe:0}:{})})){
      console.log(prefix,a,await evaluate('drawPose("'+a+'",'+age+')'));
      await shot(prefix+a);
      if(a==='fish') console.log('Catch',await evaluate('testCatch()'));
      if(a==='cafe'){
        await evaluate('history.replaceState(null,"","?cafeStudio=1");drawPose("cafe",0)');
        await evaluate('document.querySelector("[data-latte-tool=template]").click()');
        await shot('latte');
        await evaluate('document.querySelector("[data-latte-tool=done]").click()');
        assert.equal(await evaluate('document.documentElement.classList.contains("cafe-latte-open")'),false);
      }
    }
    await evaluate('app.stop()');
    assert.equal(await evaluate('!!app.target.fishing2dHook||!!app.target.externalRenderHook'),false);
  }
  await evaluate('mode(true);fill();drawPose("tank",0)');
  await shot('tank');
  await evaluate('app.stop()');
  console.log(await evaluate('testLife()'));
  console.log(await evaluate('testWand()'));
  console.log(await evaluate('testVisit()'));
  await shot('visit');
  await evaluate('document.querySelector("[data-leave]").click()');
  assert.equal(await evaluate('document.body.classList.contains("life-duo")'),false);
  await evaluate('other.dispose()');
  await evaluate('app.stop()');
  // Mount the production pages with the same event bridge used by the native menu.
  await call('Page.enable');
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`
   const listeners={};
   window.trigger=(event,payload)=>listeners[event]({payload});
   window.__TAURI_INTERNALS__={
     metadata:{currentWindow:{label:location.pathname.includes('menu')?'menu':'main'}},
     transformCallback:fn=>fn,
     invoke:async (method,args)=>{
       if(method==='plugin:event|listen')listeners[args.event]=args.handler;
       if(method==='plugin:event|emit_to')window.sent=args;
       if(method==='get_settings')return {catBreed:'ragdoll',keyboardLayout:'65',keyboardOrientation:'cat',tailKeyIds:[],renderMode:'3d',scale:1,language:'zh-CN',idleAnimationsEnabled:true};
       if(method==='get_app_version')return '5.1.16';
       if(method==='get_resolved_locale')return 'zh-CN';
       if(method==='get_cats')return [];
       if(method==='set_pet_play_bounds')window.bounds=args.bounds;
       if(method==='get_game_active'||method==='is_win7_ulw_mode')return false;
       return null;
     }
   };
  `});
  for(const page of ['menu.html','index.html']){
    await call('Page.navigate',{url:server.resolvedUrls.local[0]+page});
    const ready='location.pathname==="/'+page+'" && document.querySelectorAll("[data-life]").length===17';
    for(let i=0;i<100&&!await evaluate(ready);i++)await wait(80);
    assert.ok(await evaluate(ready),JSON.stringify(errors));
    if(page==='menu.html'){
      await evaluate('document.querySelector("[data-life=treat]").scrollIntoView({block:"center"})');
      await shot('menu');
      assert.equal(await evaluate('document.querySelector("[data-life=treat]").click();window.sent?.payload'),'treat');
    } else {
      for(let i=0;i<100&&!await evaluate('!document.querySelector("#pet-canvas-3d").classList.contains("hidden")');i++)await wait(80);
      await evaluate('trigger("cat-life","treat")');
      await wait(300);
      await shot('main');
      assert.equal(await evaluate('document.querySelector(".life-tube").hidden'),false);
      assert.ok(await evaluate('window.bounds.some(b=>b.join()==="0,0,1,1")'));
      await evaluate('trigger("kuro-input",{kind:"mouseMove",nx:.46,ny:.3})');
      assert.equal(await evaluate('document.querySelector(".life-tube").hidden'),false);
      await evaluate('trigger("kuro-input",{kind:"keyDown",vk:27})');
      assert.equal(await evaluate('document.querySelector(".life-tube").hidden'),true);
      await wait(200);
      assert.ok(await evaluate('!window.bounds.some(b=>b.join()==="0,0,1,1")'));
    }
  }
  assert.deepEqual(errors,[]);
  console.log('All interactions passed, captures in '+tmpdir());
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await server.close();
  await new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));
  await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
