// Run after npm run build. Requires Chrome and Node 20 with --experimental-websocket (or Node 22+).
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname || 'scripts', '..');
const dist = path.join(root, 'dist');
const compile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const notices = compile(await readFile(path.join(root, 'src/petNotifications.ts'), 'utf8'));
const agent = compile((await readFile(path.join(root, 'src/agentCompanion.ts'), 'utf8'))
  .replace("import { catAudio } from './audio';", 'const catAudio = { playAgentNotice() {} };')
  .replace("'./petNotifications'", "'/notices.js'"));
const mainHtml = await readFile(path.join(dist, 'index.html'), 'utf8');
const obsHtml = await readFile(path.join(dist, 'obs.html'), 'utf8');
const cssLinks = html => [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]*>/g)].map(m => m[0]).join('');
const noticeHtml = (await readFile(path.join(root, 'index.html'), 'utf8')).split('    <div class="pet-notifications">')[1].split('    <div id="tail-picker-bar"')[0];
const setup = `<script type="module">
import { AgentCompanionController } from '/agent.js';
import { setUpdateNotificationText, showPetNotification, observePetNotificationSpace, bindNotificationDetails } from '/notices.js';
let now=1000, next=0; const tasks=new Map();
performance.now=()=>now;
window.setTimeout=(cb,ms)=>{tasks.set(++next,{cb,at:now+ms});return next};
window.clearTimeout=id=>tasks.delete(id);
const target={onKeyDown(){},onKeyUp(){},triggerCrossDemo(){},triggerCuriousDemo(){},triggerWakeDemo(){},triggerTaskCompletion(){},clearTaskCompletion(){}};
const bubble=document.querySelector('#agent-bubble');
const controller=new AgentCompanionController({bubbleEl:bubble,getTarget:()=>target,allowSound:()=>false,is3DTarget:()=>false});
const stack=document.querySelector('.pet-notifications');
let stopLayout;const layout=anchored=>{stopLayout?.();if(stack)stopLayout=observePetNotificationSpace(stack,()=>{},anchored?()=>window.mockHead:null)};layout(false);
const details=bindNotificationDetails(bubble,active=>controller.setBubbleHovered(active));
window.testNotice={
 anchor(head){window.mockHead=head;layout(Boolean(head))},
 hover(){const r=bubble.getBoundingClientRect();details.pointer(r.x+r.width/2,r.y+r.height/2)},
 leave(){details.pointer(-1,-1)},
 event: props=>controller.handleEvent({kind:'status',source:'Very long third-party client name',autoType:false,...props}),
 advance(ms){const to=now+ms;for(let n=0;n<1000;n++){const due=[...tasks].filter(([,t])=>t.at<=to).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;now=due[1].at;tasks.delete(due[0]);due[1].cb()}now=to},
 update(text,percent,buttons=false){const el=document.querySelector('#update-toast');setUpdateNotificationText(document.querySelector('#update-toast-text'),text,percent);document.querySelectorAll('.update-toast-btn,.update-toast-close').forEach(b=>b.classList.add('hidden'));if(buttons){document.querySelector('#btn-toast-open').classList.remove('hidden');document.querySelector('#btn-toast-close').classList.remove('hidden')}showPetNotification(el)},
};
</script>`;
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let body, type = 'text/html';
    if (url.pathname === '/agent.js') { body = agent; type = 'text/javascript'; }
    else if (url.pathname === '/notices.js') { body = notices; type = 'text/javascript'; }
    else if (url.pathname === '/desktop' || url.pathname === '/obs') {
      const obs = url.pathname === '/obs';
      body = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + cssLinks(obs ? obsHtml : mainHtml)
        + (obs ? obsHtml.match(/<style>([\s\S]*?)<\/style>/)[0] : '')
        + '<style>body{background:#17191e!important}*{animation:none!important}</style>'
        + (obs ? '<div id="agent-bubble" class="agent-bubble hidden"></div>' : '<canvas id="pet-canvas"></canvas><div id="cat-switch-stage"></div><div class="pet-notifications">' + noticeHtml) + setup;
    } else if (url.pathname.startsWith('/assets/')) { body = await readFile(path.join(dist, url.pathname)); type = url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript'; }
    else { res.writeHead(404).end(); return; }
    res.writeHead(200, {'Content-Type':type+'; charset=utf-8'}).end(body);
  } catch (error) { res.writeHead(500).end(String(error)); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const profile = await mkdtemp(path.join(tmpdir(), 'kurocat-notice-check-'));
const chrome = spawn(process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless','--no-first-run','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'], {stdio:'ignore'});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let ws;
try {
  let port;
  for(let i=0;i<100;i++){try {port=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];break;}catch {await wait(50)}}
  assert.ok(port,'Chrome did not start; set CHROME_BIN if needed');
  const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws=new WebSocket(tabs[0].webSocketDebuggerUrl); await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
  let id=0; const pending=new Map();
  ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){pending.get(m.id)?.(m);pending.delete(m.id)}};
  const call=(method,params={})=>new Promise(resolve=>{pending.set(++id,resolve);ws.send(JSON.stringify({id,method,params}))});
  const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert.ok(!r.result?.exceptionDetails,JSON.stringify(r.result?.exceptionDetails));return r.result?.result?.value};
  let checks=0;
  for(const surface of ['desktop','obs'])for(const width of [100,180,260,378,420]) {
    await call('Emulation.setDeviceMetricsOverride',{width,height:440,deviceScaleFactor:2,mobile:false});
    await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/${surface}`});
    for(let i=0;i<100&&!await evaluate('Boolean(window.testNotice)');i++)await wait(20);
    assert.ok(await evaluate('Boolean(window.testNotice)'),'fixture did not initialize');
    const check=async label=>{
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      const failures=await evaluate(`(()=>{
        const errors=[];const bubble=document.querySelector('#agent-bubble');const rect=bubble.getBoundingClientRect();
        const label=bubble.querySelector('.agent-bubble-label');
        if(label&&label.clientHeight>parseFloat(getComputedStyle(label).lineHeight)+1)errors.push('wrapped status caption');
        const timer=bubble.classList.contains('hidden')?null:bubble.querySelector('.agent-bubble-elapsed');
        if(timer){
          if(timer.textContent!==timer.textContent.trim())errors.push('extra timer whitespace');
          if(parseFloat(getComputedStyle(timer).paddingInlineStart)>5)errors.push('excessive divider padding');
          if(timer.getBoundingClientRect().left-label.getBoundingClientRect().right>5.5)errors.push('excessive caption/timer gap');
        }
        if(rect.left<0||rect.right>innerWidth)errors.push('bubble outside viewport');
        const children=(bubble.classList.contains('hidden')?[]:[...bubble.children]).filter(el=>getComputedStyle(el).display!=='none');
        for(let i=0;i<children.length;i++){
          const el=children[i],r=el.getBoundingClientRect();
          if(r.left<rect.left||r.right>rect.right)errors.push(el.className+' outside bubble');
          if(i&&children[i-1].getBoundingClientRect().right>r.left+.5)errors.push('overlapping children');
          if(el.classList.contains('agent-bubble-icon')&&(r.width>8||r.width<4||el.textContent))errors.push('unbounded status marker');
          if(el.classList.contains('agent-bubble-elapsed')&&el.scrollWidth>el.clientWidth+1)errors.push('clipped timer');
        }
        const update=document.querySelector('#update-toast');
        if(update&&!update.classList.contains('hidden')){
          const ur=update.getBoundingClientRect();if(ur.right>innerWidth||ur.left<0)errors.push('update outside viewport');
          if(!bubble.classList.contains('hidden')&&!(ur.bottom+3<=rect.top||rect.bottom+3<=ur.top))errors.push('overlapping notices');
          for(const el of update.querySelectorAll('span,button')){
            if(getComputedStyle(el).display==='none')continue;const r=el.getBoundingClientRect();
            if(r.left<ur.left||r.right>ur.right||r.bottom>ur.bottom)errors.push(el.className+' outside update');
            if(el.classList.contains('update-toast-progress')&&el.scrollWidth>el.clientWidth+1)errors.push('clipped percent');
          }
        }
        const stack=document.querySelector('.pet-notifications');
        if(stack){
          const visible=[...stack.children].filter(el=>el.getBoundingClientRect().height>0);
          const bottom=stack.getBoundingClientRect().bottom;
          const canvas=document.querySelector('#pet-canvas').getBoundingClientRect();
          const stage=document.querySelector('#cat-switch-stage').getBoundingClientRect();
          if(!window.mockHead&&(visible.length>1||stack.getBoundingClientRect().height>27)&&canvas.top<bottom+7.5)errors.push('notices overlap pet region');
          if(visible.length<=1&&stack.getBoundingClientRect().height<=27&&canvas.top!==14)errors.push('compact layout not restored');
          if(canvas.top!==stage.top||canvas.height!==stage.height)errors.push('switch stage misaligned');
        }
        return errors;
      })()`);
      assert.deepEqual(failures,[],`${surface}/${width}/${label}: ${failures.join(', ')}`);checks++;
    };
    for(const status of ['thinking','working','waiting','done','error','idle']){
      await evaluate(`testNotice.event(${JSON.stringify({status,text:status==='working'?'命令在跑，火力全开ing…':'这是一条较长的状态提示，需要避免客户端名称或图标盖住文字',textIsDefault:false})})`);
      await check(status);
    }
    await evaluate(`testNotice.event({status:'error',errorKind:'tool',text:'工具执行遇到问题，等待下一步处理'})`);
    await check('tool error');
    await evaluate(`testNotice.event({kind:'bubble',text:'来自其它客户端的自定义提示内容'})`);
    await check('custom bubble');
    await evaluate(`testNotice.event({status:'working',command:{phase:'start',id:'long',displayTitle:'命令在跑，火力全开ing'},ttlMs:300000});testNotice.advance(125000)`);
    await check('timer');
    await evaluate(`document.querySelector('.agent-bubble-label').textContent='正在处理这一步…';document.querySelector('.agent-bubble-elapsed').textContent='1分35秒'`);
    await check('compact caption + timer');
    if(width>=260) assert.ok(await evaluate(`(()=>{const label=document.querySelector('.agent-bubble-label');return label.scrollWidth<=label.clientWidth})()`),surface+': normal caption should fit without truncation');
    if(width>=378) assert.ok(await evaluate(`(()=>{const el=document.querySelector('.agent-bubble-label');return el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)+1})()`), surface+': a caption that fits should not wrap');
    if(surface==='desktop'){
      await evaluate(`testNotice.update('⏳ 正在下载名字很长的安装包以及附加资源文件',73)`);
      assert.equal(await evaluate(`document.querySelector('.update-toast-progress')?.textContent`),'73%');
      await check('download + AI');
      const petTop=await evaluate(`document.querySelector('#pet-canvas').getBoundingClientRect().top`);
      for(const progress of [7,73,100]){
        await evaluate(`testNotice.update('⏳ 正在下载名字很长的安装包以及附加资源文件',${progress})`);
        await check('download progress '+progress);
        assert.equal(await evaluate(`document.querySelector('#pet-canvas').getBoundingClientRect().top`),petTop,`progress must not move the pet (${width}px, ${progress}%)`);
      }
      await evaluate(`testNotice.update('⚠ 下载遇到网络问题，请稍后重试或打开发布页检查最新版本',null,true)`);
      await check('error + action buttons + AI');
      // Reverse arrival order must still leave a gap between notices.
      await evaluate(`document.querySelector('#agent-bubble').classList.add('hidden');testNotice.event({status:'waiting',text:'等待确认操作'})`);
      await check('reverse stack order');
      await evaluate(`document.querySelector('#agent-bubble').classList.add('hidden')`);
      await check('tall update alone');
      await evaluate(`document.querySelector('#update-toast').classList.add('hidden');testNotice.event({status:'thinking',text:'思考中…'})`);
      await check('restore compact bubble');
      await evaluate(`document.querySelector('#agent-bubble').classList.add('hidden')`);
      await check('restore no notices');
      await evaluate(`testNotice.event({status:'thinking',text:'思考中…'});testNotice.anchor({x:innerWidth*.6,y:260});window.dispatchEvent(new Event('resize'))`);
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      await wait(300);
      const anchored=await evaluate(`(()=>{const r=document.querySelector('.pet-notifications').getBoundingClientRect();return {x:r.x+r.width/2,bottom:r.bottom,width:r.width}})()`);
      assert.ok(Math.abs(anchored.bottom-250)<=1,'bubble should sit 10px above ears');
      if(anchored.width/2<width*.4)assert.ok(Math.abs(anchored.x-width*.6)<=1,'bubble should center on head, not viewport');
      checks++;
      await evaluate(`testNotice.update('正在下载',73)`);
      await check('reuse headroom for stacked notices');
      assert.equal(await evaluate(`document.querySelector('#pet-canvas').getBoundingClientRect().top`),14,'ample headroom must preserve pet size');
      await evaluate(`testNotice.anchor(null);document.querySelector('#update-toast').classList.add('hidden');window.dispatchEvent(new Event('resize'))`);
      await evaluate(`testNotice.event({status:'working',command:{phase:'start',id:'timer-width',displayTitle:'运行验证流程'},ttlMs:300000});testNotice.advance(59000)`);
      await check('59-second timer');
      const timerWidth=await evaluate(`document.querySelector('.agent-bubble-elapsed').getBoundingClientRect().width`);
      await evaluate(`testNotice.advance(1000)`);
      await check('minute boundary');
      assert.equal(await evaluate(`document.querySelector('.agent-bubble-elapsed').getBoundingClientRect().width`),timerWidth,'timer width changes at minute boundary');
      const geometry=await evaluate(`document.querySelector('#pet-canvas').getBoundingClientRect().top`);
      await evaluate('testNotice.hover()');
      assert.ok(await evaluate(`!document.querySelector('.pet-notification-details').hidden`),'hover should show details');
      assert.equal(await evaluate(`document.querySelector('#pet-canvas').getBoundingClientRect().top`),geometry,'hover must not resize pet');
      await evaluate('testNotice.leave()');
      assert.ok(await evaluate(`document.querySelector('.pet-notification-details').hidden`));
      await evaluate(`testNotice.update('正在下载',7);testNotice.event({status:'waiting',text:'等你确认操作'})`);
      await check('important notice nearest pet');
      assert.ok(await evaluate(`document.querySelector('#agent-bubble').getBoundingClientRect().top>document.querySelector('#update-toast').getBoundingClientRect().top`));
      await evaluate(`testNotice.event({status:'working',text:'命令执行中'})`);
      await check('download above low priority content');
      assert.ok(await evaluate(`document.querySelector('#agent-bubble').getBoundingClientRect().top<document.querySelector('#update-toast').getBoundingClientRect().top`));
      checks+=3;
    }
    if(width===378){const shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(path.join(tmpdir(),`kurocat-notifications-${surface}.png`),Buffer.from(shot.result.data,'base64'))}
  }
  console.log(`PASS: ${checks} notification layout checks (desktop + OBS, 100–420 px).`);
} finally {
  ws?.close();chrome.kill('SIGTERM');server.close();await new Promise(resolve=>chrome.exitCode!==null?resolve():chrome.once('exit',resolve));await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
