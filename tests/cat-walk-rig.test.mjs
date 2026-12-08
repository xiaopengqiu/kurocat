import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import ts from 'typescript';
const source=readFileSync(new URL('../src/catWalkRig.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext}});
const {walkSurface,legJoints}=await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
test('walking torso extends between hips and chest with a raised head',()=>{
 const hip=walkSurface(0,.2,0), chest=walkSurface(0,.9,0), head=walkSurface(0,1.56,0);
 assert.ok(chest[2]-hip[2]>.9);
 assert.ok(Math.abs(chest[1]-hip[1])<.1);
 assert.ok(head[1]>chest[1]+.35);
 assert.ok(walkSurface(0,.6,.5)[1]>.4,'belly clears ground');
});
test('forelegs and hindlegs have distinct elbow and knee-hock chains',()=>{
 const front=legJoints(false,1,.085,0),rear=legJoints(true,1,0,0);
 assert.ok(front[1][2]<front[0][2],'elbow behind shoulder');
 assert.ok(rear[1][2]>rear[0][2],'knee ahead of hip');
 assert.ok(rear[2][2]<rear[1][2],'hock behind knee');
 assert.ok(rear[3][2]>rear[2][2],'toes ahead of hock');
 for(const rear of [false,true])for(const side of [-1,1]) {
  const p=legJoints(rear,side,.08,.12);
  assert.ok(Math.abs(p[3][1]-.17)<1e-9);
  assert.ok(p.every(v=>v.every(Number.isFinite)));
 }
});

test('planted forelegs form a support line while lifted legs fold at the joints',()=>{
 for(const stride of [-.22,0,.22]) {
  const planted=legJoints(false,1,0,stride);
  for(const joint of planted.slice(1,-1)) {
   const t=(planted[0][1]-joint[1])/(planted[0][1]-planted[3][1]);
   const lineZ=planted[0][2]+t*(planted[3][2]-planted[0][2]);
   assert.ok(Math.abs(joint[2]-lineZ)<.001,'planted foreleg remains bowed');
  }
  const rear=legJoints(true,1,0,stride);
  for(const joint of rear.slice(1,-1)) {
   const t=(rear[0][1]-joint[1])/(rear[0][1]-rear[3][1]);
   const lineZ=rear[0][2]+t*(rear[3][2]-rear[0][2]);
   assert.ok(Math.abs(joint[2]-lineZ)<.09,'rear leg crouches while bearing weight');
  }
 }
 const raised=legJoints(false,1,.085,0);
 assert.ok(raised[1][2]<raised[0][2]-.05,'raised elbow should flex');
 const almostLanded=legJoints(false,1,.00001,0),landed=legJoints(false,1,0,0);
 assert.ok(Math.abs(almostLanded[1][2]-landed[1][2])<.0001,'landing snaps the elbow');
});
