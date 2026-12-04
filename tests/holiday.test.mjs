import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const { outputText } = ts.transpileModule(readFileSync(new URL('../src/holiday.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { resolveHoliday, HolidayRuntime } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
const date = (s) => new Date(`${s}T12:00:00`);

test('automatic decorations use local Christmas dates and lunar new year, including New Year eve', () => {
  for (const s of ['2026-12-18', '2026-12-25', '2026-12-26']) assert.equal(resolveHoliday('auto', date(s)), 'christmas');
  for (const s of ['2026-12-17', '2026-12-27', '2027-01-01', '2026-02-15', '2026-02-24']) assert.equal(resolveHoliday('auto', date(s)), 'none');
  for (const s of ['2026-02-16', '2026-02-17', '2026-02-23', '2027-02-06', '2028-01-26']) assert.equal(resolveHoliday('auto', date(s)), 'lunar-new-year');
  assert.equal(resolveHoliday('christmas', date('2026-06-01')), 'christmas');
  assert.equal(resolveHoliday('off', date('2026-12-25')), 'none');
  assert.equal(resolveHoliday('garbage', date('2026-06-01')), 'none');
});

test('appearance burst runs once per local day, stops, and petting has a cooldown', () => {
  const saved = new Map();
  const storage = { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v) };
  const r = new HolidayRuntime(storage);
  r.configure({ holidayMode: 'christmas', holidayEffects: 'full' });
  const d = date('2026-12-25');
  assert.ok(r.frame(0, d).burst >= 0);
  assert.ok(r.frame(1000, d).burst > 0);
  assert.equal(r.frame(7000, d).burst, 0);
  const restarted = new HolidayRuntime(storage);
  restarted.configure({ holidayMode: 'christmas' });
  assert.equal(restarted.frame(8000, d).burst, 0);
  assert.ok(Number.isFinite(restarted.frame(8000, d).sway), 'a previously seen outfit still has a finite pose');
  r.frame(10000, d, { interacting: true });
  assert.ok(r.frame(11000, d, { interacting: true }).burst > 0);
  r.frame(12000, d);
  r.frame(13000, d, { interacting: true });
  assert.equal(r.frame(17000, d).burst, 0);
  assert.ok(restarted.frame(20000, date('2026-12-26')).reveal < 1);
});

test('preview expires without changing saved preference; reduced motion, privacy and effects off suppress animation', () => {
  const r = new HolidayRuntime();
  const d = date('2026-06-01');
  r.configure({ holidayMode: 'off' });
  r.preview('christmas', 0);
  assert.equal(r.frame(500, d).theme, 'christmas');
  assert.equal(r.frame(11000, d).theme, 'none');
  r.configure({ holidayMode: 'lunar-new-year', holidayEffects: 'full' });
  r.frame(12000, d);
  const quiet = r.frame(12500, d, { quiet: true });
  assert.equal(quiet.burst, 0);
  assert.equal(quiet.sway, 0);
  const reduced = r.frame(13000, d, { reducedMotion: true });
  assert.equal(reduced.burst, 0);
  assert.equal(reduced.reveal, 1);
  r.configure({ holidayMode: 'christmas', holidayEffects: 'off' });
  const off = r.frame(14000, d);
  assert.equal(off.theme, 'christmas');
  assert.equal(off.burst, 0);
  assert.equal(off.effects, 'off');
});

test('blocked storage does not break rendering or repeatedly start the introduction', () => {
  const r = new HolidayRuntime({ getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } });
  r.configure({ holidayMode: 'christmas' });
  r.frame(0, date('2026-12-25'));
  assert.equal(r.frame(9000, date('2026-12-25')).burst, 0);
  r.configure({ holidayMode: 'off' });
  r.frame(10000, date('2026-12-25'));
  r.configure({ holidayMode: 'christmas' });
  assert.equal(r.frame(11000, date('2026-12-25')).reveal, 1);
  r.configure({ holidayMode: 'lunar-new-year' });
  r.frame(12000, date('2026-12-25'));
  r.configure({ holidayMode: 'christmas' });
  assert.equal(r.frame(19000, date('2026-12-25')).reveal, 1);
});

test('an app left running across midnight changes outfits automatically', () => {
  const r = new HolidayRuntime();
  r.configure({ holidayMode: 'auto' });
  assert.equal(r.frame(0, new Date('2026-12-17T23:59:59')).theme, 'none');
  assert.equal(r.frame(1000, new Date('2026-12-18T00:00:00')).theme, 'christmas');
  assert.equal(r.frame(2000, new Date('2026-12-27T00:00:00')).theme, 'none');
});

test('unsupported lunar calendar degrades to everyday outfit while manual mode still works', t => {
  t.mock.method(Intl, 'DateTimeFormat', () => { throw new RangeError('Unsupported calendar'); });
  assert.equal(resolveHoliday('auto', date('2041-02-01')), 'none');
  assert.equal(resolveHoliday('lunar-new-year', date('2041-02-01')), 'lunar-new-year');
  assert.equal(resolveHoliday('auto', date('2041-12-25')), 'christmas');
});

test('direct head taps trigger a brief effect without extending it on repeated clicks', () => {
  const r = new HolidayRuntime();
  const d = date('2026-06-01');
  r.configure({ holidayMode: 'christmas' });
  r.frame(0, d);
  r.interact(10000);
  assert.ok(r.frame(11000, d).burst > 0);
  r.interact(12000);
  assert.equal(r.frame(14000, d).burst, 0);
  r.interact(31000);
  assert.ok(r.frame(32000, d).burst > 0);
});

test('four new themes support manual mode and a ten-second preview', () => {
  for(const theme of ['lantern-festival','dragon-boat','mid-autumn','halloween']){
    assert.equal(resolveHoliday(theme,date('2026-04-01')),theme);
    const runtime=new HolidayRuntime();runtime.configure({holidayMode:'off'});runtime.preview(theme,0);
    assert.equal(runtime.frame(1000,date('2026-04-01')).theme,theme);
    assert.equal(runtime.frame(10001,date('2026-04-01')).theme,'none');
  }
});

test('new lunar windows follow the calendar across years and do not extend outside the window', () => {
  for(const [day,theme] of [['2026-03-03','lantern-festival'],['2026-06-19','dragon-boat'],['2026-09-25','mid-autumn'],['2027-02-21','lantern-festival'],['2027-06-09','dragon-boat'],['2027-09-15','mid-autumn']]){
    const center=date(day);
    for(const delta of [-1,0,1]){const d=new Date(center);d.setDate(d.getDate()+delta);assert.equal(resolveHoliday('auto',d),theme);}
    for(const delta of [-2,2]){const d=new Date(center);d.setDate(d.getDate()+delta);assert.equal(resolveHoliday('auto',d),'none');}
  }
  for(const day of ['2026-10-29','2026-10-30','2026-10-31'])assert.equal(resolveHoliday('auto',date(day)),'halloween');
  assert.equal(resolveHoliday('auto',date('2026-11-01')),'none');
});

test('festival responses are short, repeat only after cooldown, and obey quiet settings', () => {
  for(const theme of ['lantern-festival','dragon-boat','mid-autumn','halloween']){
    const runtime=new HolidayRuntime();runtime.configure({holidayMode:theme});runtime.frame(0,date('2026-04-01'));
    runtime.interact(10000);assert.ok(runtime.frame(10700,date('2026-04-01')).gesture>0);
    runtime.interact(11000);assert.equal(runtime.frame(13000,date('2026-04-01')).gesture,0);
    runtime.interact(31000);assert.ok(runtime.frame(31700,date('2026-04-01')).gesture>0);
    assert.equal(runtime.frame(31800,date('2026-04-01'),{quiet:true}).gesture,0);
    runtime.configure({holidayMode:theme,holidayEffects:'off'});
    assert.equal(runtime.frame(31900,date('2026-04-01')).gesture,0);
  }
});


test('a leap fifth month does not repeat Dragon Boat Festival', () => {
  assert.equal(resolveHoliday('auto',date('2028-06-27')),'none');
});
