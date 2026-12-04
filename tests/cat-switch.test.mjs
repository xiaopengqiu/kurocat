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

test('body turn, alternating paws and anger develop continuously before settling into the normal pose', () => {
  const left = catSwitchMotion(130, 'incoming');
  const right = catSwitchMotion(180, 'incoming');
  assert.ok(left.leftPaw > left.rightPaw);
  assert.ok(right.rightPaw > right.leftPaw);
  assert.ok(catSwitchMotion(1000, 'outgoing').turn < -0.5);
  assert.ok(catSwitchMotion(450, 'outgoing').anger > 0);
  assert.ok(catSwitchMotion(450, 'outgoing').anger < 1);
  const rest = catSwitchMotion(CAT_SWITCH_MS, 'incoming');
  for (const key of ['turn', 'headYaw', 'headRoll', 'lean', 'leftPaw', 'rightPaw', 'tailStrength', 'anger']) {
    assert.ok(Math.abs(rest[key]) < 1e-9, key);
  }
  for (let elapsed = 0; elapsed < CAT_SWITCH_MS; elapsed += 1) {
    const before = catSwitchMotion(elapsed, 'outgoing');
    const after = catSwitchMotion(elapsed + 1, 'outgoing');
    assert.ok(Math.abs(after.turn - before.turn) < 0.01);
    assert.ok(Math.abs(after.headRoll - before.headRoll) < 0.01);
  }
});

test('pose sequences contain articulated frames and abort when rendering becomes unavailable', () => {
  const frames = captureCatSwitchSequence('outgoing', (face, motion) => ({ face, motion }));
  assert.ok(frames.length > 30);
  assert.equal(frames[0].face, 'rest');
  assert.equal(frames.at(-1).face, 'angry');
  assert.ok(frames.at(-1).motion.turn < -1);
  assert.throws(() => captureCatSwitchSequence('incoming', () => null), /Could not render/);
});

test('handoff owns gaze and paws until the incoming cat reaches the desk', () => {
  for (let ms = 340; ms <= 700; ms += 20) {
    const old = catSwitchMotion(ms, 'outgoing');
    assert.equal(old.liveLook, 0, 'angry cat must ignore cursor gaze');
    assert.ok(old.gazeX > 0, 'replacement approaches from the right');
    assert.ok(old.headYaw + old.turn > 0, 'head should face the replacement before departure');
    assert.equal(old.deskBlend, 0, 'departing cat releases desk');
  }
  for (let ms = 0; ms <= 1250; ms += 10) {
    const next = catSwitchMotion(ms, 'incoming');
    assert.equal(next.deskBlend, 0, 'walking paws must not reach the mouse');
    assert.equal(next.liveLook, 0);
    assert.ok(next.leftPaw <= 0.3 && next.rightPaw <= 0.3, 'short alternating steps');
  }
  const end = catSwitchMotion(CAT_SWITCH_MS, 'incoming');
  assert.equal(end.deskBlend, 1);
  assert.equal(end.liveLook, 1);
  assert.ok(Math.abs(end.gazeX) < 1e-9);
});

test('the cats briefly share the frame before the upset cat leaves and the new cat sits down', () => {
  const start = catSwitchPose(0);
  assert.equal(start.oldX, 0);
  assert.ok(start.newX >= 65);
  assert.equal(start.angry, false);

  const encounter = catSwitchPose(360);
  assert.ok(encounter.oldX < 0 && encounter.oldX > -25);
  assert.ok(encounter.newX > 0 && encounter.newX < 40);
  assert.equal(encounter.angry, true);

  const exit = catSwitchPose(690);
  assert.ok(exit.oldX < encounter.oldX);
  assert.ok(exit.newX < encounter.newX);

  const end = catSwitchPose(CAT_SWITCH_MS);
  assert.ok(end.oldX <= -75);
  assert.equal(end.newX, 0);
  assert.equal(end.newY, 0);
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
    assert.equal(sequence.some(frame=>frame.face==='angry'),style==='grumpy');
  }
  assert.notEqual(catSwitchPose(300,'peek').newX,catSwitchPose(300,'polite').newX);
  assert.ok(catSwitchMotion(400,'outgoing','polite').headPitch>0);
});
