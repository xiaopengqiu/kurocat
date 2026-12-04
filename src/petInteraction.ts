export const DEFAULT_IDLE_DELAY_SECONDS = 15;
export const MIN_IDLE_DELAY_SECONDS = 5;
export const MAX_IDLE_DELAY_SECONDS = 600;

export function idleDelaySeconds(value: number | undefined, embedded = false): number {
  if (value === undefined || !Number.isFinite(value)) return embedded ? 18 : DEFAULT_IDLE_DELAY_SECONDS;
  return Math.min(MAX_IDLE_DELAY_SECONDS, Math.max(MIN_IDLE_DELAY_SECONDS, Math.round(value)));
}

export function isPetTap(durationMs: number, moved: boolean): boolean {
  return !moved && durationMs >= 0 && durationMs <= 350;
}

export type PawSide = 'left' | 'right';

type Point = { x: number; y: number };

export function pawSideAt(cursor: Point, left: Point, right: Point, radius: number): PawSide | null {
  const leftDistance = Math.hypot(cursor.x - left.x, cursor.y - left.y);
  const rightDistance = Math.hypot(cursor.x - right.x, cursor.y - right.y);
  if (Math.min(leftDistance, rightDistance) > radius) return null;
  return leftDistance <= rightDistance ? 'left' : 'right';
}

export function isWakeBurst(keyTimes: readonly number[], window: number): boolean {
  const first = keyTimes[keyTimes.length - 4];
  return first !== undefined && keyTimes[keyTimes.length - 1] - first <= window;
}

export function gentleWakeAmount(elapsedMs: number): number {
  const phase = elapsedMs / 480;
  return phase > 0 && phase < 1 ? Math.sin(Math.PI * phase) ** 2 : 0;
}

const HIGH_FIVE_MS = 800;

function smoothUnit(value: number): number {
  const u = Math.max(0, Math.min(1, value));
  return u * u * (3 - 2 * u);
}

const STRETCH_MS = 1800;

const MIN_SLEEP_TAIL_DELAY_MS = 180_000;
const SLEEP_TAIL_MS = 1000;

export class SleepTransition {
  private stretchSelected: boolean | undefined;
  private sleepTailAt: number | undefined;

  constructor(private readonly random = Math.random) {}

  update(idleMs: number, delayMs: number, animate: boolean, alreadyAsleep = false): {
    asleep: boolean;
    stretch: number;
    sleepTail: number;
  } {
    if (idleMs < delayMs && !alreadyAsleep) {
      this.stretchSelected = undefined;
      this.sleepTailAt = undefined;
      return { asleep: false, stretch: 0, sleepTail: 0 };
    }
    if (!animate) return { asleep: true, stretch: 0, sleepTail: 0 };

    if (!alreadyAsleep) {
      this.stretchSelected ??= this.random() < 0.55;
      const progress = (idleMs - delayMs) / STRETCH_MS;
      if (this.stretchSelected && progress < 1) {
        return { asleep: false, stretch: Math.sin(progress * Math.PI), sleepTail: 0 };
      }
    }

    this.sleepTailAt ??= idleMs + MIN_SLEEP_TAIL_DELAY_MS * (1 + this.random());
    const phase = (idleMs - this.sleepTailAt) / SLEEP_TAIL_MS;
    const sleepTail = phase > 0 && phase < 1 ? Math.sin(phase * 2 * Math.PI) * Math.sin(phase * Math.PI) : 0;
    return { asleep: true, stretch: 0, sleepTail };
  }
}

const TAIL_FOLLOW_THROUGH_MS = 150;

export interface TailSwing {
  elapsedMs: number;
  durationMs: number;
  strength: number;
  direction: number;
}

interface TailPoint {
  x: number;
  y: number;
  z?: number;
}

export function idleTailSwing(elapsedMs: number, totalMs: number, direction: number): TailSwing {
  return { elapsedMs, durationMs: totalMs - TAIL_FOLLOW_THROUGH_MS, strength: 0.42, direction };
}

/** Rotate the segments of a tail curve, keeping their lengths and the attachment point fixed. */
export function bendTail(points: TailPoint[], swing: TailSwing, weight = 1): void {
  if (points.length < 2 || swing.elapsedMs <= 0 || swing.elapsedMs >= swing.durationMs + TAIL_FOLLOW_THROUGH_MS) {
    return;
  }
  const spatial = points[0].z !== undefined;
  let restX = points[0].x;
  let restY = points[0].y;
  let restZ = points[0].z ?? 0;
  for (let i = 1; i < points.length; i++) {
    const point = points[i];
    const previous = points[i - 1];
    let dx = point.x - restX;
    const dy = point.y - restY;
    let dz = (point.z ?? 0) - restZ;
    restX = point.x;
    restY = point.y;
    restZ = point.z ?? 0;

    const along = (i - 1) / Math.max(1, points.length - 2);
    const phase = (swing.elapsedMs - along * TAIL_FOLLOW_THROUGH_MS) / swing.durationMs;
    const fade = Math.max(0, Math.min(1, phase / 0.22, (1 - phase) / 0.24));
    const eased = fade * fade * (3 - 2 * fade);
    // The hip moves first; the outer segments reverse later and finish the return more softly.
    const angle = -Math.sin(phase * 2 * Math.PI) * eased * (1 - 0.14 * phase) *
      (0.72 + 0.28 * along) * swing.strength * swing.direction * weight;
    let lift = angle;
    if (spatial) {
      const yaw = angle * 0.85;
      const sweptX = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      dz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      dx = sweptX;
      // Pitch with the sweep so the forward/back motion is visible from the front camera.
      lift = -angle * 0.34 + Math.abs(angle) * 0.09;
    }
    point.x = previous.x + dx * Math.cos(lift) - dy * Math.sin(lift);
    point.y = previous.y + dx * Math.sin(lift) + dy * Math.cos(lift);
    if (spatial) point.z = previous.z! + dz;
  }
}

export const TASK_FATIGUE_MS = 1600;

export type TaskMotionPose = {
  lookDown: number; headRoll: number; wrist: number; side: PawSide; settle: number;
  attention: number; acknowledge: number;
};

/** Cosmetic motion only: never infers progress or emits keyboard/mouse input. */
export class TaskMotion {
  private working = false;
  private waiting = false;
  private waitingAt = -Infinity;
  private acknowledgedAt = -Infinity;
  private nextAt = Infinity;
  private actionAt = -Infinity;
  private stoppedAt = -Infinity;
  private pausedUntil = 0;
  private kind = -1;
  private side: PawSide = 'left';

  constructor(private readonly random = Math.random) {}

  setWorking(active: boolean, now: number): void {
    if (active) this.setWaiting(false, now);
    if (active === this.working) return;
    this.working = active;
    this.actionAt = this.stoppedAt = -Infinity;
    this.nextAt = active ? now + 12000 + this.random() * 6000 : Infinity;
  }

  setWaiting(active: boolean, now: number): void {
    if (active === this.waiting) return;
    if (active) this.setWorking(false, now);
    this.waiting = active;
    this.waitingAt = active ? now : -Infinity;
    this.acknowledgedAt = -Infinity;
  }

  acknowledgeWaiting(now: number): boolean {
    if (!this.waiting) return false;
    if (now - this.acknowledgedAt >= 1800) this.acknowledgedAt = now;
    this.pausedUntil = now;
    return true;
  }

  pause(now: number): void {
    this.pausedUntil = now + 1800;
    this.actionAt = this.stoppedAt = -Infinity;
    if (this.working) this.nextAt = now + 12000 + this.random() * 6000;
  }

  interrupt(now: number): void {
    this.setWaiting(false, now);
    this.setWorking(false, now);
    // The key/click that cancelled the task must not suppress its entire short exit motion.
    this.pausedUntil = now;
    this.stoppedAt = now;
  }

  pose(now: number, suppressed = false): TaskMotionPose {
    const rest: TaskMotionPose = { lookDown: 0, headRoll: 0, wrist: 0, side: this.side, settle: 0, attention: 0, acknowledge: 0 };
    if (suppressed) this.pause(now);
    if (suppressed || now < this.pausedUntil) return rest;
    if (this.waiting) {
      const age = now - this.acknowledgedAt;
      return { ...rest, attention: smoothUnit((now - this.waitingAt) / 500),
        acknowledge: smoothUnit(age / 220) * smoothUnit((950 - age) / 420) };
    }
    if (this.working && now >= this.nextAt) {
      this.kind = (this.kind + 1 + Math.floor(this.random() * 2)) % 3;
      this.side = this.side === 'left' ? 'right' : 'left';
      this.actionAt = now;
      this.nextAt = now + 18000 + this.random() * 10000;
    }
    const age = now - this.actionAt;
    const amount = smoothUnit(age / 450) * smoothUnit((2100 - age) / 600);
    const stopAge = now - this.stoppedAt;
    const settle = smoothUnit(stopAge / 300) * smoothUnit((1300 - stopAge) / 650);
    return {
      lookDown: (this.kind === 0 ? amount : amount * 0.3) + settle * 0.6,
      headRoll: this.kind === 1 ? amount * (this.side === 'left' ? -0.075 : 0.075) : 0,
      wrist: this.kind === 2 ? amount * (0.8 + Math.sin(age / 120) * 0.2) : 0,
      side: this.side, settle,
      attention: 0, acknowledge: 0,
    };
  }
}

export type TaskFinishStyle = 'nod' | 'stretch' | 'tired';

/** One-shot completion gesture; real interaction can cancel the complete envelope. */
export class TaskFinish {
  private at = -Infinity;
  private style: TaskFinishStyle = 'nod';
  start(style: TaskFinishStyle, now: number): void { this.style = style; this.at = now; }
  clear(): void { this.at = -Infinity; }
  pose(now: number) {
    const age = now - this.at;
    const duration = this.style === 'nod' ? 1000 : this.style === 'stretch' ? 2800 : TASK_FATIGUE_MS;
    const amount = smoothUnit(age / (this.style === 'nod' ? 200 : 600)) * smoothUnit((duration - age) / 650);
    return {
      active: age >= 0 && age < duration,
      nod: this.style === 'nod' ? amount : 0,
      stretch: this.style === 'stretch' ? amount : 0,
      slump: this.style === 'tired' ? amount : 0,
    };
  }
}

export function taskFatiguePose(elapsedMs: number): { slump: number; breath: number; eyelids: number } {
  return {
    slump: smoothUnit(elapsedMs / 560) * smoothUnit((TASK_FATIGUE_MS - elapsedMs) / 540),
    breath: smoothUnit(elapsedMs / 350) * smoothUnit((840 - elapsedMs) / 460),
    eyelids: smoothUnit(elapsedMs / 650) * smoothUnit((TASK_FATIGUE_MS - elapsedMs) / 580),
  };
}

const HIGH_FIVE_OFFER_MS = 4200;
const HIGH_FIVE_OFFER_HEIGHT = 0.62;
const TASK_RECOVERY_MS = 900;
const TAP_MS = 800;
const STROKE_GAP_MS = 450;
const ACCENT_MS = 750;
const ACCENTS = ['tail', 'rub', 'ear'] as const;
type Accent = typeof ACCENTS[number];

export class PetGesture {
  private tapAt = -Infinity;
  private tapDirection = 0;
  private tapStrength = 1;
  private tapCount = 0;
  private strokeAt = -Infinity;
  private strokeStart = -Infinity;
  private strokeDirection = 0;
  private accentAt = -Infinity;
  private accented = false;
  private tailAt = -Infinity;
  private tailSweep: Omit<TailSwing, 'elapsedMs'> | null = null;
  private accent: Accent | undefined;
  private highFiveAt = -Infinity;
  private highFiveSide: PawSide = 'left';
  private highFiveStart = 0;
  private offerAt = -Infinity;
  private offerSide: PawSide = 'right';
  private recoveryAt = -Infinity;

  constructor(private readonly random = Math.random) {}

  tap(now: number, direction: number, delayMs = 0): void {
    if (now - this.tapAt < TAP_MS) return;
    this.tapCount = now - this.tapAt > 3000 ? 0 : this.tapCount + 1;
    this.tapStrength = 1 / (1 + this.tapCount * 0.35);
    this.clearHighFiveInvitation();
    this.tapAt = now + delayMs;
    this.tapDirection = direction;
    this.startTailSwing(this.tapAt, 1150, 0.70 * this.tapStrength, direction);
  }

  highFive(now: number, side: PawSide): void {
    if (now - this.highFiveAt < HIGH_FIVE_MS) return;
    this.highFiveStart = this.offerSide === side ? this.offeredPawHeight(now) : 0;
    this.highFiveAt = now;
    this.highFiveSide = side;
    this.clearHighFiveInvitation();
  }

  inviteHighFive(now: number, side: PawSide, delayMs = 0): void {
    this.offerAt = now + delayMs;
    this.offerSide = side;
  }

  clearHighFiveInvitation(): void {
    this.offerAt = -Infinity;
  }

  recoverTask(now: number): void {
    this.recoveryAt = now;
  }

  private offeredPawHeight(now: number): number {
    const age = now - this.offerAt;
    return HIGH_FIVE_OFFER_HEIGHT * smoothUnit(age / 300) * smoothUnit((HIGH_FIVE_OFFER_MS - age) / 450);
  }

  stroke(now: number, direction: number): void {
    this.clearHighFiveInvitation();
    if (now - this.strokeAt > STROKE_GAP_MS) {
      this.strokeStart = now;
      this.accented = false;
    }
    this.strokeDirection = Math.max(-1, Math.min(1, direction));
    this.strokeAt = now;
    if ((!this.accented && now - this.strokeStart >= 900) ||
        (this.accented && now - this.accentAt >= 3000)) {
      const choices = ACCENTS.filter((kind) => kind !== this.accent);
      this.accent = choices[Math.floor(this.random() * choices.length)];
      this.accented = true;
      this.accentAt = now;
      if (this.accent === 'tail') this.startTailSwing(now, 1550, 0.95, direction);
    }
  }

  private startTailSwing(now: number, durationMs: number, strength: number, direction: number): void {
    if (this.tailSweep && now - this.tailAt < this.tailSweep.durationMs + TAIL_FOLLOW_THROUGH_MS) return;
    this.tailAt = now;
    this.tailSweep = { durationMs, strength, direction: Math.sign(direction) || 1 };
  }

  pose(now: number): {
    tap: number; lean: number; tail: TailSwing | null; ear: number; recovery: number;
    contentment: number; look: number;
    highFive: { side: PawSide; amount: number } | null;
  } {
    const tapPhase = (now - this.tapAt) / TAP_MS;
    const tap = tapPhase > 0 && tapPhase < 1 ? Math.sin(tapPhase * Math.PI) * this.tapStrength : 0;
    const stroke = 1 - smoothUnit(Math.max(0, now - this.strokeAt) / 1200);
    const contentment = Number.isFinite(this.strokeStart)
      ? stroke * smoothUnit((this.strokeAt - this.strokeStart) / 1200) : 0;
    const accentPhase = (now - this.accentAt) / ACCENT_MS;
    const accent = accentPhase > 0 && accentPhase < 1 ? Math.sin(accentPhase * Math.PI) : 0;
    const elapsedMs = now - this.tailAt;
    const tail = this.tailSweep && elapsedMs >= 0 && elapsedMs < this.tailSweep.durationMs + TAIL_FOLLOW_THROUGH_MS
      ? { ...this.tailSweep, elapsedMs }
      : null;
    const fiveAge = now - this.highFiveAt;
    const fiveAmount = (this.highFiveStart + (1 - this.highFiveStart) * smoothUnit(fiveAge / 240)) *
      smoothUnit((HIGH_FIVE_MS - fiveAge) / 420);
    const offerHeight = this.offeredPawHeight(now);
    const recoveryAge = now - this.recoveryAt;
    const recovery = smoothUnit(recoveryAge / 260) * smoothUnit((TASK_RECOVERY_MS - recoveryAge) / 330);
    return {
      highFive: fiveAmount > 0
        ? { side: this.highFiveSide, amount: fiveAmount }
        : offerHeight > 0 ? { side: this.offerSide, amount: offerHeight } : null,
      recovery,
      tap,
      contentment,
      look: this.tapDirection * tap * 0.65 + this.strokeDirection * contentment * 0.35,
      lean: this.tapDirection * tap + this.strokeDirection * stroke * (this.accent === 'rub' ? 1 + 0.5 * accent : 1),
      tail,
      ear: this.accent === 'ear' && accent > 0 ? Math.sin(accentPhase * 2 * Math.PI) * accent : 0,
    };
  }

  clear(): void {
    this.tapAt = this.strokeAt = this.accentAt = this.tailAt = this.highFiveAt = -Infinity;
    this.tailSweep = null;
    this.clearHighFiveInvitation();
    this.recoveryAt = -Infinity;
    this.strokeStart = -Infinity;
    this.tapCount = 0;
  }
}
