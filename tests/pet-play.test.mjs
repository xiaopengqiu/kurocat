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
test('teasing expires even if the mouse keeps moving; Escape and privacy can stop it',()=>{
 const p=new PetPlay();p.start('teaser',1000);p.pointer(1,0);assert.equal(p.pose(4000).mode,'teaser');
 p.pointer(.8,.2);assert.equal(p.pose(9001).active,false);
 p.start('teaser',10000);p.stop();assert.equal(p.pose(10001).active,false);
});
test('idle peek happens once per idle episode and respects cooldown and suppression',()=>{
 const p=new PetPlay(()=>0);p.idle(15000,15000,true);assert.equal(p.pose(15800).mode,'peek');
 p.userActivity(16000);assert.equal(p.pose(16300).peek,0);
 p.idle(17000,0,true);p.idle(33000,16000,true);assert.equal(p.pose(33800).active,false);
 p.idle(220000,0,true);p.idle(236000,16000,false);assert.equal(p.pose(236100).active,false);
 p.idle(240000,0,true);p.idle(256000,16000,true);assert.equal(p.pose(256800).mode,'peek');
});
