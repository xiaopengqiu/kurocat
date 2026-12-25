import type { TreatFlavor } from './treatTypes';
import type { TeaserWandVisualState } from './teaserWandTypes';
import { TeaserWandPoseDriver } from './teaserWandPose';
import { KNITTING_TARGET_SECONDS, KNITTING_SCARF_TARGET_SECONDS, loadKnittingPersisted,
  resolveActiveKnittingProject, saveKnittingPersisted, DEFAULT_KNITTING_PERSISTED } from './knittingState';

export type Touch = 'chin' | 'nose' | 'tailPoke';
export type LifeAction = Touch | 'call' | 'knead' | 'groom' | 'yawn' | 'doze' | 'knit' | 'treat' | 'wand';
export type Point = { x: number; y: number };
export type Features = { mouth: Point; radius: number; tail: Point[] };
const duration: Record<LifeAction, number> = {
  chin: 2600, nose: 1250, tailPoke: 2150, call: 2700, groom: 3400,
  knead: 3800, doze: 3500, yawn: 2500, knit: Infinity, treat: Infinity, wand: Infinity,
};
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, u: number) => {
  const v = clamp((u - a) / (b - a));
  return v * v * (3 - 2 * v);
};
export function touchAt(f: Features, x: number, y: number): Touch | null {
  const dx = (x - f.mouth.x) / f.radius, dy = (y - f.mouth.y) / f.radius;
  if (Math.hypot(dx, dy + .1) < .21) return 'nose';
  if (Math.abs(dx) < .49 && dy >= .1 && dy < .52) return 'chin';
  if (f.tail.some(p => Math.hypot(x - p.x, y - p.y) < f.radius * .2)) return 'tailPoke';
  return null;
}

function newBond() {
  return { head: 0, chin: 0, tailPoke: 0, nose: 0, treats: { tuna: 0, chicken: 0, salmon: 0, bonito: 0, lobster: 0 } };
}

export class CatLife {
  action: LifeAction | null = null;
  private startAt = 0;
  private until = 0;
  private lastFrame = 0;
  private nextIdle = 0;
  private auto = false;
  private kneadAt = 0;
  private hover: Touch | null = null;
  private hoverSince = 0;
  private lastSave = 0;
  private pokes: number[] = [];
  onAnnoyed?: () => void;
  private key = '';
  private bond = newBond();
  knitting = { ...DEFAULT_KNITTING_PERSISTED };
  wand?: TeaserWandVisualState;
  readonly driver = new TeaserWandPoseDriver();
  flavor: TreatFlavor = 'tuna';
  remaining = 1;
  private nearSince = 0;
  private swatAt = -Infinity;
  private squeezing = false;
  private near = false;
  private aim = { x: 0, y: 0 };
  private side = 1;
  onUnlock?: (item: 'hat' | 'scarf') => void;
  onFed?: (flavor: TreatFlavor) => void;
  select(id: string) {
    this.stop();
    this.nextIdle = 0;
    this.pokes = [];
    this.key = 'kurocat-bond-' + id;
    const raw = localStorage.getItem(this.key);
    this.bond = raw ? JSON.parse(raw) : newBond();
    this.knitting = loadKnittingPersisted();
  }
  private save() {
    if (this.key) localStorage.setItem(this.key, JSON.stringify(this.bond));
  }
  get favorite() {
    const counts = this.bond.treats;
    return (Object.keys(counts) as TreatFlavor[]).sort((a,b) => counts[b] - counts[a]).find(f => counts[f] >= 2);
  }
  get scarf() { return resolveActiveKnittingProject(this.knitting) === 'scarf'; }
  get progress() {
    return clamp(this.scarf ? this.knitting.scarfSeconds / KNITTING_SCARF_TARGET_SECONDS
      : this.knitting.totalSeconds / KNITTING_TARGET_SECONDS);
  }
  get active() { return this.action !== null; }
  pat(now: number) {
    if (!this.kneadAt) { this.bond.head++; this.save(); }
    this.kneadAt = now + 1450;
  }
  point(zone: Touch | null, now: number) {
    if (zone !== this.hover) { this.hover = zone; this.hoverSince = now; }
  }
  feed(dx: number, dy: number, squeeze: boolean) {
    this.aim = { x: dx, y: dy };
    this.near = Math.hypot(dx, dy) < .6;
    this.squeezing = squeeze;
  }
  start(action: LifeAction, now: number, auto = false) {
    this.stop();
    this.action = action;
    this.startAt = this.lastFrame = this.lastSave = now;
    this.auto = auto;
    this.until = now + (auto && action === 'knit' ? 13000 : duration[action]);
    this.side = Math.random() < .5 ? -1 : 1;
    if (action === 'chin' || action === 'nose' || action === 'tailPoke') {
      this.bond[action]++;
      this.save();
    }
    if (action === 'treat') {
      this.remaining = 1;
      this.nearSince = 0;
      this.swatAt = -Infinity;
      this.feed(1, 0, false);
    }
    if (action === 'tailPoke') {
      this.pokes = this.pokes.filter(time => now - time < 6000);
      this.pokes.push(now);
      if (this.pokes.length === 3) {
        this.pokes = [];
        this.onAnnoyed?.();
      }
    }
    if (action === 'knit') this.knitting.sessionsCount++;
  }
  pointerMoved() {
    if (this.auto && this.action !== 'knead') this.stop();
  }
  interruptIdle() {
    this.kneadAt = 0;
    if (this.auto) this.stop();
  }
  stop() {
    if (this.action === 'knit' && this.key) saveKnittingPersisted(this.knitting);
    this.action = null;
    this.auto = false;
    this.hover = null;
    this.kneadAt = 0;
    this.wand = undefined;
    this.driver.reset();
  }
  private stitch(now: number, dt: number) {
    const k = this.knitting;
    const scarf = this.scarf;
    if (scarf) k.scarfSeconds += dt;
    else k.totalSeconds += dt;
    if (this.progress >= 1 && !k.christmasScarfUnlocked) {
      if (scarf) k.christmasScarfUnlocked = k.wearChristmasScarf = true;
      else k.santaHatUnlocked = k.wearSantaHat = true;
      this.onUnlock?.(scarf ? 'scarf' : 'hat');
      this.stop();
    } else if (now - this.lastSave > 10000 && this.key) {
      saveKnittingPersisted(k);
      this.lastSave = now;
    }
  }
  step(now: number, idleMs: number, eligible: boolean) {
    if (this.active && (now >= this.until || (this.auto && !eligible))) {
      this.stop();
      this.nextIdle = now + 5200 + Math.random() * 4800;
    }
    if (this.kneadAt && now >= this.kneadAt + 3600) this.kneadAt = 0;
    if (!this.active && eligible) {
      if (this.kneadAt && now >= this.kneadAt) this.start('knead', now, true);
      else if (idleMs > 7500 && now >= this.nextIdle) {
        const pool: LifeAction[] = ['groom', 'knead', 'yawn', 'doze'];
        if (this.knitting.enabled) pool.push('knit');
        this.start(pool[Math.floor(Math.random() * pool.length)], now, true);
      }
    }
    const dt = clamp((now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.action === 'knit') this.stitch(now, dt);
    if (this.wand) this.driver.step(this.wand, dt);
    if (this.action === 'treat' && this.remaining > 0) {
      if (!this.near || this.squeezing) this.nearSince = 0;
      else if (!this.nearSince) this.nearSince = now;
      else if (now - this.nearSince > 3000) {
        this.swatAt = this.nearSince = now;
      }
      if (this.near && this.squeezing) {
        this.remaining = Math.max(0, this.remaining - dt / 4);
        if (!this.remaining) {
          this.until = now + 2150;
          this.bond.treats[this.flavor]++;
          this.save();
          this.onFed?.(this.flavor);
        }
      }
    }
    return this.pose(now);
  }
  pose(now: number) {
    const a = this.action;
    const age = now - this.startAt, phase = age / 1000;
    const u = a ? clamp(age / duration[a]) : 0;
    const weight = smooth(0, 260, age) * clamp((this.until - now) / 310);
    const groom = a === 'groom' ? weight : 0;
    const wipe = groom * Math.sin(clamp((u - .44) / .4) * Math.PI * 2) ** 2;
    const licking = a === 'treat' && this.remaining > 0 && this.near && this.squeezing;
    const lick = licking ? .6 + Math.sin(phase * 19) * .4 : groom * Math.sin(clamp((u - .12) / .32) * Math.PI * 2) ** 2;
    const knead = a === 'knead' ? weight : 0;
    const knit = a === 'knit' ? weight : 0;
    const doze = a === 'doze' ? smooth(.02,.50,u) * (1 - smooth(.54,.61,u)) : 0;
    const jolt = a === 'doze' ? Math.sin(clamp((u-.54)/.22) * Math.PI) : 0;
    const yawn = a === 'yawn' ? smooth(.05,.34,u) * (1 - smooth(.65,.92,u)) : 0;
    const sneeze = a === 'nose' ? Math.sin(clamp((u-.24)/.32) * Math.PI) : 0;
    const b = this.bond;
    const anticipate = !a && this.hover === 'chin' && b.chin >= Math.max(12,b.head,b.tailPoke);
    const chin = a === 'chin' ? weight : anticipate ? .58 * smooth(320,590,now-this.hoverSince) : 0;
    const guard = !a && this.hover === 'tailPoke' && b.tailPoke >= 8;
    const tail = a === 'tailPoke' ? weight : guard ? .6 * smooth(0,230,now-this.hoverSince) : 0;
    const call = a === 'call' ? weight : 0;
    const fed = a === 'treat' && !this.remaining;
    const asking = a === 'treat' && !fed;
    const swat = asking ? Math.sin(clamp((now-this.swatAt)/880)*Math.PI) : 0;
    const tw = this.driver.pose, wand = this.wand;
    const gaze = wand ? wand.gazeX : asking ? Math.tanh(this.aim.x) : tail;
    return { a, phase, weight, groom, wipe, lick, knit, knead, doze, yawn, sneeze, tail, call, chin, swat, fed, asking,
      side: asking ? (this.aim.x < 0 ? -1 : 1) : this.side, tw,
      look: !!wand || asking || tail > 0 || call > 0 || groom > 0 || knit > 0,
      gaze, gazeY: wand ? wand.gazeYUp : asking ? -Math.tanh(this.aim.y) : -.48 * (knit + groom),
      pitch: doze*.43 - jolt*.27 - yawn*.32 + sneeze*.49 - chin*.36 + lick*.12 + knit*.18,
      roll: this.side*(.22*call+.13*doze+.12*groom) + .09*knead*Math.sin(phase*5) + .06*sneeze*Math.sin(phase*32),
      closed: Math.max(doze, yawn, sneeze, groom*.78, chin, licking || fed ? weight : 0, tw.catchHappy),
      purr: Math.max(knead,chin,licking || fed ? weight : 0),
      perk: call + jolt + tw.earPerk, squash: .12*doze-.085*jolt+.12*sneeze+.05*knead*Math.cos(phase*10)+tw.squash,
      heart: call > 0 || a === 'chin' || fed || licking,
    };
  }
}
export type LifePose = ReturnType<CatLife['pose']>;

// In head space for grooming and begging, in desk space for the other actions.
export function pawTarget(p: LifePose, side: number) {
  const f = p.phase;
  if (p.groom && side === p.side) return { face: true, x:side*(.09+.37*p.wipe), y:-.17+.46*p.wipe+.04*p.lick, z:.59-.38*p.wipe, w:p.groom };
  if (p.swat && side === p.side) return { face:true, x:side*.22, y:-.12, z:.75, w:p.swat };
  if (p.knead) return { face:false, x:side*.3, y:.14+.23*Math.max(0,side*Math.sin(f*5)), z:.89, w:p.knead };
  if (p.knit) return { face:false, x:side*(.29+.055*Math.cos(f*3.15)), y:.49+side*.083*Math.sin(f*3.15), z:.92, w:p.knit };
  if (p.tw.pawActive) return { face:false, x:side<0?p.tw.pawLX:p.tw.pawRX, y:side<0?p.tw.pawLY:p.tw.pawRY, z:side<0?p.tw.pawLZ:p.tw.pawRZ, w:p.tw.weight };
  return null;
}
