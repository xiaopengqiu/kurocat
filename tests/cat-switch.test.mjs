import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/catSwitch.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
});
const { catSwitchPose, catSwitchMotion, chooseCatSwitchStyle, captureCatSwitchSequence, CAT_SWITCH_MS, CatSwitchAnimation } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);

test('handoff gives the reaction time to read and uses four planted walking feet', () => {
  assert.ok(CAT_SWITCH_MS >= 3500);
  for (const style of ['polite', 'peek', 'grumpy']) {
    for (const ms of [1100, 1300, 1500]) {
      const old = catSwitchMotion(ms, 'outgoing', style);
      assert.ok(old.anger >= .8);
      assert.ok(old.gazeX > 0);
      assert.equal(old.liveLook, 0);
      assert.ok(catSwitchPose(ms, style).angry);
      assert.ok(catSwitchPose(ms, style).oldX > -15, 'reaction remains on screen');
    }
    for (const [role, ms] of [['incoming', 500], ['outgoing', 2400]]) {
      const motion = catSwitchMotion(ms, role, style);
      assert.ok(motion.walk > .9, 'walk uses a low four-foot stance');
      assert.equal(motion.deskBlend, 0);
      assert.equal(motion.liveLook, 0);
      assert.equal(motion.feet.length, 4);
      assert.ok(motion.feet.filter(f => f.lift === 0).length >= 3, 'three feet support each walking step');
    }
    const rest = catSwitchMotion(CAT_SWITCH_MS, 'incoming', style);
    assert.equal(rest.walk, 0); assert.equal(rest.deskBlend, 1); assert.equal(rest.liveLook, 1);
    assert.equal(catSwitchPose(CAT_SWITCH_MS, style).newX, 0);
  }
});

test('four-foot gait, body and stage motion are continuous at phase boundaries', () => {
  for (const style of ['polite', 'peek', 'grumpy']) for (const role of ['incoming', 'outgoing']) {
    for (let ms = 0; ms < CAT_SWITCH_MS; ms += 5) {
      const a = catSwitchMotion(ms, role, style), b = catSwitchMotion(ms + 1, role, style);
      for (const key of ['turn', 'walk', 'headYaw', 'anger', 'deskBlend']) assert.ok(Math.abs(a[key]-b[key])<.02, key);
      for (let i=0;i<4;i++) assert.ok(Math.abs(a.feet[i].lift-b.feet[i].lift)<.02);
    }
  }
});

test('pose sequences capture anger in every story and fail cleanly if rendering is unavailable', () => {
  for (const style of ['polite', 'peek', 'grumpy']) {
    const frames = captureCatSwitchSequence('outgoing', (face, motion) => ({ face, motion }), style);
    assert.equal(frames[0].face, 'rest');
    assert.ok(frames.some(f => f.face === 'angry' && f.motion.anger > .8));
  }
  assert.throws(() => captureCatSwitchSequence('incoming', () => null), /Could not render/);
});

test('interrupting a switch releases the stage and restores its engine exactly once', t => {
  const requests = new Map();
  let id = 0;
  const calls = [];
  const makeFrame = () => ({ style: {}, hidden: false });
  const frames = [makeFrame(), makeFrame(), makeFrame()];
  const stage = {
    append(...nodes) { calls.push(nodes.length); },
    set textContent(text) { calls.push(text); },
  };
  t.mock.method(performance, 'now', () => 0);
  const oldRequest = globalThis.requestAnimationFrame;
  const oldCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = cb => { requests.set(++id, cb); return id; };
  globalThis.cancelAnimationFrame = frame => requests.delete(frame);
  t.after(() => {
    globalThis.requestAnimationFrame = oldRequest;
    globalThis.cancelAnimationFrame = oldCancel;
  });

  const animation = new CatSwitchAnimation(stage);
  animation.play(...frames, true, () => calls.push('restore'));
  assert.equal(animation.active, true);
  const queued = requests.values().next().value;
  animation.cancel();
  animation.cancel();
  queued(690);
  assert.equal(animation.active, false);
  assert.equal(requests.size, 0);
  assert.deepEqual(calls, [3, '', 'restore']);
});

test('handoff stories do not repeat and all finish seated with normal input restored', () => {
  let previous;
  for (let i=0;i<9;i++) {
    const next=chooseCatSwitchStyle(previous,()=>0);
    assert.notEqual(next,previous);previous=next;
  }
  for (const style of ['polite','peek','grumpy']) {
    const end=catSwitchPose(CAT_SWITCH_MS,style);
    assert.equal(end.newX,0);assert.ok(end.oldX<=-75);
    const motion=catSwitchMotion(CAT_SWITCH_MS,'incoming',style);
    assert.equal(motion.deskBlend,1);assert.equal(motion.liveLook,1);
    assert.equal(motion.headPitch,0);
    const sequence=captureCatSwitchSequence('outgoing',(face,motion)=>({face,motion}),style);
    assert.equal(sequence.some(frame=>frame.face==='angry'),true);
  }
  assert.notEqual(catSwitchPose(300,'peek').newX,catSwitchPose(300,'polite').newX);
  assert.ok(catSwitchMotion(1200,'outgoing','polite').headPitch>0);
});

test('cat stands and turns before moving, then stops before sitting', () => {
  assert.ok(Math.abs(catSwitchPose(1900).oldX)<1e-9);
  assert.ok(catSwitchMotion(1900, 'outgoing').walk >= .99);
  assert.ok(Math.abs(catSwitchMotion(1900, 'outgoing').turn) > .7);
  const arrival = catSwitchMotion(3100, 'incoming');
  assert.equal(catSwitchPose(3100).newX, 0);
  assert.equal(arrival.walk, 1);
  assert.ok(arrival.feet.every(f=>Math.abs(f.lift)<1e-9 && Math.abs(f.stride)<1e-9));
  assert.ok(Math.abs(catSwitchMotion(500, 'incoming').turn)<.9,'show face in three-quarter view');
});
