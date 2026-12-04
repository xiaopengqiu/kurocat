import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const notificationSource = readFileSync(new URL('../src/petNotifications.ts', import.meta.url), 'utf8');
const { outputText: notificationJs } = ts.transpileModule(notificationSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
});
const notificationModule = `data:text/javascript;base64,${Buffer.from(notificationJs).toString('base64')}`;
const { showPetNotification, setUpdateNotificationText } = await import(notificationModule);

const source = readFileSync(new URL('../src/agentCompanion.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(
  source
    .replace("import { catAudio } from './audio';", 'const catAudio = { playAgentNotice() {} };')
    .replace("'./petNotifications'", JSON.stringify(notificationModule)),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } },
);
const { AgentCompanionController } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

function companion(t, { is3d = false, width = 420 } = {}) {
  const bubble = {
    dataset: {}, textContent: '', classList: new Set(), children: [],
    ownerDocument: { createElement: () => ({ className: '', textContent: '' }) },
    replaceChildren(...children) {
      this.children = children;
      this.textContent = children.map(child => child.textContent).join('');
    },
  };
  bubble.classList.contains = bubble.classList.has;
  bubble.classList.remove = bubble.classList.delete;
  const reactions = [];
  const activities = [];
  const target = {
    onKeyDown() {}, onKeyUp() {}, triggerSleepDemo() {},
    triggerCrossDemo: () => reactions.push('angry'),
    triggerCuriousDemo: () => reactions.push('curious'),
    triggerWakeDemo: () => reactions.push('wake'),
    triggerTaskRecovery: () => reactions.push('back to keyboard'),
    triggerTaskCompletion: (tired, invite) => {
      reactions.push(tired ? 'tired' : 'happy');
      return invite;
    },
    clearTaskCompletion: () => reactions.push('clear completion'),
    setTaskWorking: active => activities.push(active ? 'working' : 'stopped'),
    pauseTaskMotion: () => activities.push('yield'),
    triggerTaskInterrupted: () => activities.push('收工'),
  };
  let currentTarget = target;
  t.mock.method(Math, 'random', () => 0);
  const before = globalThis.window;
  let now = 1_000;
  t.mock.method(performance, 'now', () => now);
  const timers = new Map();
  let seq = 0;
  globalThis.window = {
    innerWidth: width,
    setTimeout(cb, ms) { timers.set(++seq, { cb, ms }); return seq; },
    clearTimeout(id) { timers.delete(id); },
  };
  const controller = new AgentCompanionController({
    bubbleEl: bubble, getTarget: () => currentTarget, is3DTarget: () => is3d, allowSound: () => false, allowHighFive: () => true,
  });
  t.after(() => { controller.dispose(); globalThis.window = before; });
  const event = (status, props = {}) => controller.handleEvent({
    kind: 'status', status, source: 'Codex', autoType: false, ...props,
  });
  return { bubble, reactions, activities, target, setTarget: value => { currentTarget = value; }, event, timers, controller, advance: ms => { now += ms; } };
}

test('tool errors are curious and a subsequent task failure is still shown', t => {
  const { bubble, reactions, event, timers } = companion(t);
  event('error', { errorKind: 'tool', tool: 'shell' });
  const first = bubble.textContent;
  const initialTimer = timers.keys().next().value;
  assert.equal(bubble.dataset.tone, 'tool-error');
  assert.deepEqual(reactions, ['curious']);
  event('error', { errorKind: 'tool', tool: 'shell' });
  assert.equal(bubble.textContent, first);
  assert.deepEqual(reactions, ['curious']);
  assert.ok(timers.has(initialTimer));
  event('error', { errorKind: 'task' });
  assert.equal(bubble.dataset.tone, 'error');
  assert.deepEqual(reactions, ['curious', 'angry']);
});

test('separate occurrences rotate the captions for tool, task and recovery', t => {
  const { bubble, event } = companion(t);
  const captions = [];
  for (let i = 0; i < 2; i++) {
    event('error', { errorKind: 'tool' });
    const tool = bubble.textContent;
    event('error', { errorKind: 'task' });
    const task = bubble.textContent;
    event('thinking');
    assert.match(bubble.textContent, /思考中/);
    event('working', { text: '读取文件中…', textIsDefault: true });
    const working = bubble.textContent;
    assert.match(working, /继续|接着|重新/);
    event('working');
    assert.equal(bubble.textContent, working);
    captions.push({ tool, task, working });
  }
  for (const key of ['tool', 'task', 'working']) assert.notEqual(captions[0][key], captions[1][key]);
});

test('custom wording takes priority and the next distinct working event is ordinary', t => {
  const { bubble, event } = companion(t);
  event('error', { errorKind: 'tool', text: '构建失败，等待日志' });
  assert.match(bubble.textContent, /构建失败，等待日志$/);
  event('working', { text: '重新检查依赖' });
  assert.match(bubble.textContent, /重新检查依赖…$/);
  event('working', { text: '读取文件中…', textIsDefault: true });
  assert.match(bubble.textContent, /读取文件中…$/);
});

test('a recovery caption returns to the current working message on its own', t => {
  const { bubble, event, timers } = companion(t);
  event('error', { errorKind: 'task' });
  event('working', { text: '正在运行测试', textIsDefault: true });
  assert.match(bubble.textContent, /继续|接着|重新/);
  const recovery = [...timers.values()].find(({ ms }) => ms <= 3500);
  assert.ok(recovery);
  recovery.cb();
  assert.match(bubble.textContent, /正在运行测试…$/);
});

test('another source working and a completed task do not imply recovery', t => {
  const { bubble, event } = companion(t);
  event('error', { errorKind: 'task' });
  event('working', { source: 'Other' });
  assert.match(bubble.textContent, /Other · 正在处理中/);
  event('done');
  event('working');
  assert.match(bubble.textContent, /Codex · 正在处理中/);
});


test('recovery clears the angry pose without reopening a bubble after privacy mode', t => {
  const { bubble, reactions, event, timers, controller } = companion(t);
  event('error', { errorKind: 'task' });
  event('working');
  assert.deepEqual(reactions, ['angry', 'back to keyboard']);
  const recovery = [...timers.values()].find(({ ms }) => ms <= 3500);
  assert.ok(recovery);
  controller.setPrivacyMode(true);
  controller.setPrivacyMode(false);
  assert.equal(timers.size, 0);
  recovery.cb();
  assert.ok(bubble.classList.has('hidden'));
});

test('a newly visible notice goes above the other, and progress updates keep its place', () => {
  const notices = [];
  const parent = {
    prepend(el) {
      const index = notices.indexOf(el);
      if (index !== -1) notices.splice(index, 1);
      notices.unshift(el);
    },
  };
  function notice() {
    const classList = new Set(['hidden']);
    classList.contains = classList.has;
    classList.remove = classList.delete;
    const el = { parentElement: parent, classList };
    notices.push(el);
    return el;
  }
  const update = notice();
  const agent = notice();
  showPetNotification(update);
  showPetNotification(agent);
  showPetNotification(update);
  assert.deepEqual(notices, [agent, update]);
  assert.equal(update.classList.contains('hidden'), false);
  assert.equal(agent.classList.contains('hidden'), false);

  update.classList.add('hidden');
  showPetNotification(update);
  assert.deepEqual(notices, [update, agent]);
});

test('only the turn started in the completing session can earn a tired 3D finish', t => {
  const { bubble, event, reactions, advance } = companion(t, { is3d: true });
  event('working', { turn: { sessionId: 'long', start: true } });
  advance(600_000);
  event('working', { turn: { sessionId: 'short', start: true } });
  event('done', { turn: { sessionId: 'short' } });
  assert.equal(reactions.at(-1), 'happy');
  assert.match(bubble.textContent, /任务完成/);
  event('done', { turn: { sessionId: 'long' } });
  assert.equal(reactions.at(-1), 'tired');
  event('done', { turn: { sessionId: 'long' } });
  assert.equal(reactions.filter(r => r === 'tired').length, 1);
  assert.equal(reactions.at(-1), 'tired');
});

test('subagent completion and tool failures do not end the parent turn', t => {
  const { event, reactions, advance } = companion(t, { is3d: true });
  event('working', { turn: { sessionId: 'parent', start: true } });
  advance(300_000);
  event('done', { turn: { sessionId: 'parent', subagent: true } });
  assert.deepEqual(reactions, []);
  event('error', { errorKind: 'tool', turn: { sessionId: 'parent' } });
  event('working', { turn: { sessionId: 'parent' } });
  assert.equal(reactions.at(-1), 'back to keyboard');
  advance(300_000);
  event('done', { turn: { sessionId: 'parent' } });
  assert.equal(reactions.at(-1), 'tired');
});

test('a long 2D turn gets the regular high-five instead of the fatigue pose', t => {
  const { bubble, event, reactions, advance } = companion(t);
  event('working', { turn: { start: true } });
  advance(120_000);
  event('done');
  assert.deepEqual(reactions, ['happy']);
  assert.match(bubble.textContent, /击掌/);
  event('working', { turn: { start: true } });
  assert.equal(reactions.at(-1), 'clear completion');
});

test('an arbitrary command holds one short caption and adds its real elapsed time', t => {
  const { bubble, event, timers, advance } = companion(t);
  const command = { id: 'internal-1', phase: 'start' };
  event('working', { command, text: '运行命令中…', textIsDefault: true });
  const caption = bubble.textContent;
  assert.match(caption, /命令执行中…$/);
  const elapsed = [...timers.values()].find(timer => timer.ms === 15_000);
  assert.ok(elapsed);
  advance(15_000);
  elapsed.cb();
  assert.equal(bubble.textContent, caption + '15秒');
  event('working', { command, text: '运行命令中…', textIsDefault: true });
  assert.equal(bubble.textContent, caption + '15秒');
});

test('only the matching command completion can clear the current command', t => {
  const { bubble, event } = companion(t);
  event('working', { source: 'Qwen', command: { id: 'build', phase: 'start' } });
  const caption = bubble.textContent;
  event('working', { source: 'Qwen', command: { id: 'old', phase: 'finish' } });
  assert.equal(bubble.textContent, caption);
  event('working', { source: 'Claude', command: { id: 'build', phase: 'finish' } });
  assert.equal(bubble.textContent, caption);
  event('working', { source: 'Qwen', command: { id: 'build', phase: 'finish' } });
  assert.match(bubble.textContent, /思考中$/);
});

test('an unrecognized client payload keeps its plain working caption and normal timeout', t => {
  const { bubble, event, timers } = companion(t);
  event('working', { source: 'Other', text: '运行命令中…', textIsDefault: true });
  assert.match(bubble.textContent, /运行命令中…$/);
  assert.deepEqual([...timers.values()].map(timer => timer.ms), [45_000]);
});

test('a thinking prompt still counts as the start of a long turn', t => {
  const { bubble, event, reactions, advance } = companion(t, { is3d: true });
  event('thinking', { turn: { sessionId: 'thread', start: true } });
  assert.match(bubble.textContent, /思考中…$/);
  advance(600_000);
  event('done', { turn: { sessionId: 'thread' } });
  assert.equal(reactions.at(-1), 'tired');
});

test('a very small pet window leaves room for the action and elapsed time', t => {
  const { bubble, event, timers, advance } = companion(t, { width: 100 });
  event('working', { command: { id: 'opaque', phase: 'start' } });
  advance(25_000);
  [...timers.values()].find(timer => timer.ms === 15_000).cb();
  assert.equal(bubble.textContent, '命令执行…25秒');
});

test('a client display title takes priority and still gets a timer', t => {
  const { bubble, event, timers, advance } = companion(t);
  event('working', { command: { id: 'preview-job', phase: 'start', displayTitle: '生成预览' } });
  assert.match(bubble.textContent, /生成预览…$/);
  advance(15_000);
  [...timers.values()].find(timer => timer.ms === 15_000).cb();
  assert.match(bubble.textContent, /生成预览…15秒$/);
});

test('elapsed time keeps its own layout element while command copy rotates slowly', t => {
  const { bubble, event, timers, advance } = companion(t, { width: 260 });
  event('working', { command: { phase: 'start', id: 'long', displayTitle: '正在处理一个很长的命令展示标题' }, ttlMs: 300_000 });
  const caption = bubble.children.find(child => child.className === 'agent-bubble-label').textContent;
  advance(125_000);
  [...timers.values()].find(timer => timer.ms === 15_000).cb();
  assert.notEqual(bubble.children.find(child => child.className === 'agent-bubble-label').textContent, caption);
  assert.equal(bubble.children.find(child => child.className === 'agent-bubble-elapsed').textContent, '2分05秒');
  event('thinking');
  assert.ok(!bubble.children.some(child => child.className === 'agent-bubble-elapsed'));
});

test('new commands can pick different playful captions without changing on repeated events', t => {
  const { bubble, event } = companion(t);
  event('working', { command: { id: 'first', phase: 'start' } });
  assert.match(bubble.textContent, /命令执行中…$/);
  event('working', { command: { id: 'second', phase: 'start' } });
  assert.match(bubble.textContent, /这步在跑…$/);
  event('working', { command: { id: 'second', phase: 'start' } });
  assert.match(bubble.textContent, /这步在跑…$/);
});

test('completion copy avoids sentence punctuation ahead of narrow-window truncation', t => {
  const { bubble, event, advance } = companion(t, { is3d: true });
  event('done');
  assert.match(bubble.textContent, /任务完成$/);
  assert.doesNotMatch(bubble.textContent, /[。.…]/);
  event('thinking', { turn: { start: true } });
  advance(600_000);
  event('done');
  assert.match(bubble.textContent, /歇口气再击掌$/);
  assert.doesNotMatch(bubble.textContent, /[。.…]/);
});

test('a silent angry action clears the last activity bubble and stops typing', t => {
  const { bubble, reactions, event, timers, controller } = companion(t);
  event('working', { autoType: true });
  assert.equal(bubble.classList.contains('hidden'), false);
  assert.ok(timers.size > 0);

  controller.handleEvent({ kind: 'action', action: 'angry', sound: false });

  assert.equal(bubble.classList.contains('hidden'), true);
  assert.equal(timers.size, 0);
  assert.deepEqual(reactions, ['angry']);
});

test('working captions receive exactly one ellipsis before any elapsed time', t => {
  const { event, bubble } = companion(t);
  event('working', { text: '正在检查。...' });
  assert.match(bubble.textContent, /正在检查…$/);
  event('working', { text: '运行命令中…', textIsDefault: true });
  assert.match(bubble.textContent, /运行命令中…$/);
});

test('all AI status captions keep the client name separate from the message and use a bounded status marker', t => {
  const { event, bubble } = companion(t);
  for (const status of ['working', 'thinking', 'waiting', 'done', 'error', 'idle']) {
    event(status, { source: 'A very long third-party client name', text: '这是一条需要完整阅读的状态提示', textIsDefault: false });
    assert.equal(bubble.children.find(child => child.className === 'agent-bubble-source')?.textContent, 'A very long third-party client name · ');
    const label = bubble.children.find(child => child.className === 'agent-bubble-label');
    assert.ok(label.textContent.startsWith('这是一条'));
    assert.equal(bubble.children.find(child => child.className === 'agent-bubble-icon')?.textContent, '');
  }
});

test('small windows reserve space for the message in thinking, waiting, completion, and error states', t => {
  const { event, bubble } = companion(t, { width: 180 });
  for (const status of ['thinking', 'waiting', 'done', 'error']) {
    event(status, { source: 'VeryLongClientName', text: '当前状态提示', textIsDefault: false });
    assert.ok(!bubble.children.some(child => child.className === 'agent-bubble-source'));
    assert.equal(bubble.children.find(child => child.className === 'agent-bubble-label').textContent, '当前状态提示');
  }
});

test('download progress has a separate slot and stale percentages disappear on later notices', t => {
  const { bubble } = companion(t);
  setUpdateNotificationText(bubble, '⏳ 正在下载一个名字非常长的客户端安装包', 73);
  assert.equal(bubble.children.find(child => child.className === 'update-toast-progress').textContent, '73%');
  assert.equal(bubble.children.find(child => child.className === 'update-toast-message').textContent, '正在下载一个名字非常长的客户端安装包');
  setUpdateNotificationText(bubble, '正在验证安装包');
  assert.ok(!bubble.children.some(child => child.className === 'update-toast-progress'));
  assert.equal(bubble.textContent, '正在验证安装包');
});

test('interrupting a turn clears its running timer and ignores late events until the next turn', t => {
  const { event, bubble, timers, advance, controller, reactions } = companion(t, { is3d: true });
  const turn = { sessionId: 'session', turnId: 'original' };
  const command = { id: 'slow', phase: 'start' };
  event('thinking', { turn: { ...turn, start: true } });
  event('working', { turn, command, autoType: true });
  const tick = [...timers.entries()].find(([, timer]) => timer.ms === 15_000);
  assert.ok(tick);
  advance(15_000);
  timers.delete(tick[0]);
  tick[1].cb();
  const scheduled = [...timers.values()].find(timer => timer.ms === 1_000);
  assert.ok(scheduled);
  assert.match(bubble.textContent, /15秒$/);
  event('idle', { turn: { ...turn, interrupted: true } });
  assert.equal(controller.getStatus(), 'idle');
  assert.equal(timers.size, 0);
  assert.ok(bubble.classList.has('hidden'));
  advance(5_000);
  scheduled.cb();
  event('working', { turn, command: { phase: 'finish', id: 'slow' } });
  event('done', { turn: { sessionId: 'session' } });
  event('working', { turn, command });
  assert.ok(bubble.classList.has('hidden'));
  assert.ok(!reactions.includes('happy'));
  const nextTurn = { sessionId: 'session', turnId: 'new' };
  event('thinking', { turn: { ...nextTurn, start: true } });
  event('working', { turn: nextTurn, command: { phase: 'start', id: 'new-command' } });
  event('idle', { turn: { ...turn, interrupted: true } });
  assert.equal(controller.getStatus(), 'working');
  assert.ok(!bubble.classList.has('hidden'));
});

test('interrupting another session or tool does not clear the foreground command', t => {
  const { event, bubble, controller } = companion(t);
  event('working', { turn: { sessionId: 'foreground', turnId: 'new' }, command: { phase: 'start', id: 'current' } });
  const caption = bubble.textContent;
  event('idle', { turn: { sessionId: 'background', turnId: 'old', interrupted: true } });
  event('idle', { turn: { sessionId: 'foreground', turnId: 'new', interrupted: true }, command: { phase: 'finish', id: 'other' } });
  assert.equal(controller.getStatus(), 'working');
  assert.equal(bubble.textContent, caption);
  event('idle', { turn: { sessionId: 'foreground', turnId: 'new', interrupted: true }, command: { phase: 'finish', id: 'current' } });
  assert.equal(controller.getStatus(), 'idle');
  assert.ok(bubble.classList.has('hidden'));
  event('working', { turn: { sessionId: 'foreground', turnId: 'new' }, command: { phase: 'start', id: 'retry' } });
  assert.equal(controller.getStatus(), 'working');
});

test('task motions follow generic states, yield to real input, and stop at timeout or privacy', t => {
  const { event, activities, controller, timers } = companion(t);
  event('working', { source: 'Other Client' });
  assert.equal(activities.at(-1), 'working');
  controller.notifyRealUserInput();
  assert.equal(activities.at(-1), 'yield');
  [...timers.values()].find(timer => timer.ms === 45000).cb();
  assert.equal(activities.at(-1), 'stopped');
  event('working');
  event('waiting');
  assert.equal(activities.at(-1), 'stopped');
  event('working');
  controller.setPrivacyMode(true);
  assert.equal(activities.at(-1), 'stopped');
});

test('only a foreground explicit interruption plays the收工 motion', t => {
  const { event, activities, controller } = companion(t);
  event('working', { turn: { sessionId: 'a', turnId: '1', start: true } });
  event('idle', { turn: { sessionId: 'b', interrupted: true } });
  assert.deepEqual(activities, ['working']);
  event('idle', { turn: { sessionId: 'a', turnId: '1', interrupted: true } });
  assert.deepEqual(activities, ['working', 'stopped', '收工']);
  assert.equal(controller.getStatus(), 'idle');
  event('working', { turn: { sessionId: 'a', turnId: '2', start: true } });
  assert.equal(activities.at(-1), 'working');
});

test('invitations need a known long task and have a five-minute cooldown', t => {
  const { event, advance, bubble } = companion(t);
  event('done');
  assert.doesNotMatch(bubble.textContent, /击掌/);
  for (let i = 0; i < 3; i++) {
    event('working', { turn: { start: true, turnId: String(i) } });
    advance(i === 2 ? 180000 : 120000);
    event('done', { turn: { turnId: String(i) } });
    if (i === 1) assert.doesNotMatch(bubble.textContent, /击掌/);
    else assert.match(bubble.textContent, /击掌/);
  }
});

test('clients or render targets without task-motion support keep the ordinary status fallback', t => {
  const { target, event, bubble } = companion(t);
  delete target.setTaskWorking;
  delete target.pauseTaskMotion;
  delete target.triggerTaskInterrupted;
  event('working', { source: 'Unknown client' });
  assert.match(bubble.textContent, /正在处理中/);
  assert.doesNotThrow(() => event('idle', { source: 'Unknown client', turn: { interrupted: true } }));
});

test('synthetic typing yields throughout a pet gesture and resumes afterward', t => {
  const { target, event, timers } = companion(t);
  let gestures = true, presses = 0;
  target.shouldPauseAutoTyping = () => gestures;
  target.onKeyDown = () => presses++;
  event('working', { autoType: true });
  [...timers.values()].find(timer => timer.ms === 40).cb();
  assert.equal(presses, 0);
  gestures = false;
  [...timers.values()].find(timer => timer.ms === 260).cb();
  assert.ok(presses > 0);
});

test('explicit waiting holds attention until continuation, timeout or privacy, without finishing the task', t => {
  const { target, controller, event, timers } = companion(t);
  const waiting=[];target.setTaskWaiting=active=>waiting.push(active);
  event('working');event('waiting');
  assert.equal(waiting.at(-1),true);assert.equal(controller.getStatus(),'waiting');
  [...timers.values()].find(timer=>timer.ms===90000).cb();
  assert.equal(waiting.at(-1),false);
  event('waiting');event('thinking');assert.equal(waiting.at(-1),false);
  event('waiting');controller.setPrivacyMode(true);assert.equal(waiting.at(-1),false);
});

test('changing the render target transfers the active task and releases the old virtual keys without restarting the timer', t => {
  const { target, setTarget, controller, event, timers, bubble } = companion(t);
  const released=[],states=[];target.onKeyUp=vk=>released.push(vk);
  event('working',{autoType:true,command:{phase:'start',id:'same'}});
  [...timers.values()].find(timer=>timer.ms===40).cb();
  const before=bubble.textContent;
  const next={...target,setTaskWorking: active=>states.push(active),onKeyUp:()=>assert.fail('old key released on new target')};
  setTarget(next);controller.refreshTarget();
  assert.ok(released.length>0);assert.equal(states.at(-1),true);
  assert.equal(controller.getStatus(),'working');assert.equal(bubble.textContent,before);
  event('waiting');next.setTaskWaiting=active=>states.push(active?'waiting':'not waiting');
  controller.refreshTarget();assert.equal(states.at(-1),'waiting');
});

test('changing cats after privacy does not revive a stale task or waiting state', t => {
  const { event, controller, activities } = companion(t);
  event('working');controller.setPrivacyMode(true);controller.setPrivacyMode(false);
  controller.refreshTarget();
  assert.equal(activities.at(-1),'stopped');
  assert.equal(controller.getStatus(),'idle');
});

test('long commands rotate slowly, freeze on hover, and keep their explicit description', t => {
  const { controller, event, bubble, advance, timers } = companion(t);
  event('working', { command: { id:'rotate', phase:'start', displayTitle:'运行项目的完整验证流程并生成结果' }, ttlMs:300000 });
  const initial = bubble.textContent;
  advance(15000); [...timers.values()].find(x=>x.ms===15000).cb();
  assert.ok(bubble.textContent.startsWith(initial));
  advance(15000); [...timers.values()].find(x=>x.ms===1000).cb();
  assert.ok(!bubble.textContent.startsWith(initial));
  controller.setBubbleHovered(true);
  const paused = bubble.children.find(x=>x.className==='agent-bubble-label').textContent;
  advance(30000); [...timers.values()].find(x=>x.ms===1000).cb();
  assert.equal(bubble.children.find(x=>x.className==='agent-bubble-label').textContent,paused);
  assert.match(bubble.title,/运行项目的完整验证流程并生成结果/);
});

test('completion duration selects nod, stretch or tired and short completion expires sooner', t => {
  for(const [ms,expected] of [[10000,'nod'],[120000,'stretch'],[600000,'tired']]) {
    const c=companion(t,{is3d:true}); let style;
    c.target.triggerTaskCompletion=(_tired,_invite,kind)=>{style=kind;return false};
    c.event('working',{turn:{start:true}});c.advance(ms);c.event('done');
    assert.equal(style,expected);
    if(ms===10000)assert.ok([...c.timers.values()].some(x=>x.ms===2600));
    c.controller.dispose();
  }
});

test('elapsed display refreshes each second and stays aligned after a delayed callback', t => {
  const { bubble, event, timers, advance } = companion(t);
  event('working', { command: { id:'seconds', phase:'start', displayTitle:'正在运行测试' }, ttlMs:300000 });
  const tick = ms => {
    const timer=[...timers.values()].find(timer=>timer.ms===ms);
    assert.ok(timer,`missing ${ms}ms timer`);
    return timer;
  };
  advance(15000);tick(15000).cb();
  assert.match(bubble.textContent,/15秒$/);
  advance(1000);tick(1000).cb();
  assert.match(bubble.textContent,/16秒$/);
  advance(1450);tick(1000).cb();
  assert.match(bubble.textContent,/17秒$/);
  advance(550);tick(550).cb();
  assert.match(bubble.textContent,/18秒$/);
  assert.match(bubble.textContent,/正在运行测试…/);
});
