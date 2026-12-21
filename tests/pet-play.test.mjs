import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const {outputText}=ts.transpileModule(readFileSync(new URL('../src/petPlay.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {PetPlay}=await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
test('ball reactions vary without repeating and return to rest',()=>{
 const p=new PetPlay(()=>0);p.enabled=true;const modes=[];
 for(let n=0;n<3;n++){p.start('toy',n*5000);modes.push(p.pose(n*5000+600).mode);assert.ok(p.pose(n*5000+600).active);assert.ok(!p.pose(n*5000+4500).active);}
 assert.notEqual(modes[0],modes[1]);
});
test('legacy teaser starts a visible ball action and returns to rest', () => {
  const p = new PetPlay(() => 0);
  p.start('teaser', 1000);
  assert.equal(p.pose(1400).mode, 'bat');
  assert.equal(p.pose(1400).visible, true);
  assert.equal(p.pose(3800).active, false);
});

test('passive activity leaves a manual peek running until its deadline', () => {
  const p = new PetPlay();
  p.start('peek', 1000);
  p.userActivity(1100);
  p.userActivity(1800);
  assert.equal(p.pose(2200).peek, 1);
  assert.equal(p.pose(4800).active, false);
});

test('firefly crosses both paws before capture and settles after five seconds', () => {
  const p = new PetPlay();
  p.start('fly', 0);
  p.userActivity(500);
  assert.ok(p.pose(850).x > .9 && p.pose(850).reach > .9);
  assert.ok(p.pose(2250).x < -.9 && p.pose(2250).reach > .9);
  assert.equal(p.pose(3700).hug, 1);
  assert.equal(p.pose(3700).x, 0);
  assert.equal(p.pose(5000).active, false);
});

test('idle tail play shares the peek cooldown and does not repeat while idle', () => {
  const draws = [.1, .7, 0, 0];
  const p = new PetPlay(() => draws.shift());
  p.idle(15000, 15000, true);
  assert.equal(p.pose(15800).mode, 'tail');
  assert.ok(p.pose(15800).turn > 0);
  p.idle(20000, 0, true);
  p.idle(35000, 15000, true);
  assert.equal(p.pose(35100).active, false);
  p.idle(210000, 190000, true);
  assert.equal(p.pose(210100).active, false);
  p.idle(220000, 0, true);
  p.idle(235000, 15000, true);
  assert.equal(p.pose(235800).mode, 'peek');
});
test('idle peek happens once per idle episode and respects cooldown and suppression',()=>{
 const p=new PetPlay(()=>0);p.idle(15000,15000,true);assert.equal(p.pose(15800).mode,'peek');
 p.userActivity(16000);assert.equal(p.pose(16300).peek,0);
 p.idle(17000,0,true);p.idle(33000,16000,true);assert.equal(p.pose(33800).active,false);
 p.idle(220000,0,true);p.idle(236000,16000,false);assert.equal(p.pose(236100).active,false);
 p.idle(240000,0,true);p.idle(256000,16000,true);assert.equal(p.pose(256800).mode,'peek');
});
