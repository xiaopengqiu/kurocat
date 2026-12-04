// Node 20: node --experimental-websocket scripts/check-holiday-outfits.mjs
// Checks real 2D/3D holiday outfits, interactions and headwear clearance.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const fixture = (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<meta charset="utf-8"><body style="background:#202329;color:#e9edf1;margin:0"><script type="module">
import { KuroCatEngine } from '/src/catEngine.ts';
import { KuroCatEngine3D } from '/src/catEngine3d.ts';
import { holidayRuntime, HOLIDAY_THEMES } from '/src/holiday.ts';
import { DEFAULT_BUILTIN_CATS } from '/src/catSkins.ts';
window.runTaskChecks = () => {
  let now=1000;performance.now=()=>now;
  const results=[];
  const assert=(value,message)=>{if(!value)throw Error(message)};
  for(const [mode,Engine] of [['2D',KuroCatEngine],['3D',KuroCatEngine3D]]){
    const holder=document.createElement('div');holder.style.cssText='width:378px;height:400px';
    const source=document.createElement('canvas');source.style.cssText='width:378px;height:400px';holder.append(source);document.body.append(holder);
    const engine=new Engine(source,{embedded:true});engine.stop();
    const skin=DEFAULT_BUILTIN_CATS.find(c=>c.id==='ragdoll');
    if(mode==='3D')engine.setCatSkin(skin);else engine.setCatAppearance('ragdoll');
    const step=ms=>{for(let i=0;i<Math.ceil(ms/20);i++){now+=20;if(mode==='3D'){engine.lastFrameMs=now;engine.update(.02)}else engine.update(.02,now)}engine.stop()};
    const render=()=>{if(mode==='3D')engine.renderer.render(engine.scene,engine.camera);else engine.render()};
    const row=document.createElement('div');row.style.cssText='display:flex;flex-wrap:wrap';document.body.append(row);
    const picture=label=>{
      render();const frame=document.createElement('canvas');frame.width=source.width;frame.height=source.height;frame.getContext('2d').drawImage(source,0,0);frame.style.cssText='width:240px;height:auto;display:block';
      const figure=document.createElement('div');figure.textContent=mode+' '+label;figure.append(frame);row.append(figure);return frame;
    };
    for(const theme of HOLIDAY_THEMES){
      holidayRuntime.configure({holidayMode:theme,holidayEffects:'full'});holidayRuntime.preview(theme,now);step(800);
      if(theme==='christmas'||theme==='lunar-new-year')render();else picture({'lantern-festival':'元宵','dragon-boat':'端午','mid-autumn':'中秋','halloween':'万圣节'}[theme]);
      if(mode==='3D'){
        const decor=engine.holidayDecor;
        assert(decor.headwear.filter(x=>x.visible).length===(['christmas','mid-autumn','halloween'].includes(theme)?1:0),'stale headwear '+theme);
        if(theme==='mid-autumn')assert(engine.holidayHug>.5&&decor.cake.position.y>.5,'missing mooncake hug');
        if(theme==='halloween')assert(decor.fangs.visible,'missing fangs');
        if(theme==='lantern-festival')assert(decor.flowerGlow.emissiveIntensity>.5,'missing lantern glow');
      }
      holidayRuntime.configure({holidayMode:theme,holidayEffects:'off'});step(20);render();
      const anchor=engine.getNotificationAnchor();assert(anchor&&Number.isFinite(anchor.y),'missing anchor '+theme);
      const sample=document.createElement('canvas');sample.width=source.width;sample.height=source.height;const ctx=sample.getContext('2d');ctx.drawImage(source,0,0);const pixels=ctx.getImageData(0,0,sample.width,sample.height).data;
      let top=sample.height;outer:for(let y=0;y<sample.height;y++)for(let x=0;x<sample.width;x++)if(pixels[(y*sample.width+x)*4+3]>64){top=y;break outer;}
      const rect=source.getBoundingClientRect();
      assert(anchor.y<=rect.top+top*rect.height/sample.height+4,mode+' anchor overlaps '+theme+' '+JSON.stringify({anchor,top,rect:rect.toJSON()}));
      if(mode==='3D')assert(!engine.holidayDecor.sceneProps.visible&&!engine.holidayDecor.cake.visible,'outfit-only leaks scenery');
      engine.setHeadphones(true);step(800);render();
      if(mode==='3D')assert(engine.holidayDecor.headwear.every(x=>!x.visible),'headphones collide with headwear');
      engine.setHeadphones(false);step(800);
    }
    holidayRuntime.configure({holidayMode:'off'});step(20);render();
    if(mode==='3D')assert(engine.holidayDecor.headwear.every(x=>!x.visible)&&!engine.holidayDecor.sachet.visible,'old outfit remains after off');
    engine.stop();holder.remove();if(mode==='3D')engine.dispose();results.push(mode+': all six outfits, exclusive headwear, ear/headwear clearance, responses, outfit-only and headphones PASS');
  }
  return results;
};
</script>`);
};
const controls = async (_req,res) => {
  let html=await readFile(new URL('../menu.html',import.meta.url),'utf8');
  html=html.replace(/<script type="module"[^>]*><\/script>/g,'');
  const setup=`<script type="module">
import '/src/style.css';
import {bindHolidayControls,syncHolidayControls} from '/src/holidayPreferences.ts';
import {HOLIDAY_THEMES} from '/src/holiday.ts';
import {setActiveLocale,applyDomTranslations} from '/src/i18n.ts';
let settings={holidayMode:'auto',holidayEffects:'light'},preview;
bindHolidayControls(async patch=>{settings={...settings,...patch};syncHolidayControls(settings)},theme=>{preview=theme});
window.checkControls=()=>{
  for(const locale of ['zh-CN','zh-TW','en-US','ja-JP','ko-KR']){
    setActiveLocale(locale);applyDomTranslations();
    for(const theme of HOLIDAY_THEMES){
      const select=document.querySelector('#holiday-mode');select.value=theme;select.dispatchEvent(new Event('change'));
      if(settings.holidayMode!==theme)throw Error('selection did not save '+theme);
      const button=document.querySelector('[data-holiday-preview="'+theme+'"]');button.click();
      if(preview!==theme||button.textContent.startsWith('menu.'))throw Error('preview or translation missing '+locale+'/'+theme);
      const status=document.querySelector('#holiday-status');if(status.textContent.includes('menu.'))throw Error('status translation missing');
    }
  }
  return 'PASS: manual selection, preview buttons and labels in all five locales';
};
</script>`;
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html.replace('</body>',setup+'</body>'));
};
const server = await createServer({
  server: { host: '127.0.0.1', port: 0 }, configFile: false,
  plugins: [{name:'task-fixture', configureServer(server) { server.middlewares.use('/task-test', fixture); server.middlewares.use('/controls-test', controls); }}],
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
  const shot=await call('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1000,height:570,scale:1}});
  const output=path.join(tmpdir(),'kurocat-holiday-outfits.png');
  await writeFile(output,Buffer.from(shot.result.data,'base64'));
  console.log('Preview: '+output);
  await call('Page.navigate',{url:server.resolvedUrls.local[0]+'controls-test'});
  for(let i=0;i<100&&!await evaluate('Boolean(window.checkControls)');i++)await wait(50);
  console.log(await evaluate('checkControls()'));
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await server.close();
  await new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));
  await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
