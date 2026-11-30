import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/catSwitch.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
});
const { catSwitchPose, CAT_SWITCH_MS, CatSwitchAnimation } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);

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
