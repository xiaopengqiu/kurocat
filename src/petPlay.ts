export type PlayAction = 'toy' | 'teaser' | 'fly' | 'peek' | 'tail';
export type PlayPose = {
  mode: 'rest' | 'bat' | 'hug' | 'roll' | 'fly' | 'peek' | 'tail';
  active: boolean; visible: boolean; x: number; lift: number; reach: number; hug: number;
  crouch: number; peek: number; turn: number;
};
const ease = (value: number) => { const x = Math.max(0, Math.min(1, value)); return x * x * (3 - 2 * x); };

/** Cosmetic games only. No synthetic input or desktop objects are involved. */
export class PetPlay {
  enabled = false;
  private mode: PlayPose['mode'] = 'rest';
  private at = -Infinity;
  private endPeekAt = -Infinity;
  private lastToy = -1;
  private idlePeek = false;
  private lastIdlePlayAt = -Infinity;
  private idleSeen = false;
  constructor(private readonly random = Math.random) {}

  start(action: PlayAction, now: number): void {
    // Keep the old teaser event as a compatibility alias for the visible ball chase.
    if (action === 'toy' || action === 'teaser') {
      this.lastToy = (this.lastToy + 1 + Math.floor(this.random() * 2)) % 3;
      this.mode = (['bat', 'hug', 'roll'] as const)[this.lastToy];
    } else this.mode = action;
    this.at = now;
    this.endPeekAt = -Infinity;
    this.idlePeek = false;
    if (action === 'peek' || action === 'tail') this.lastIdlePlayAt = now;
  }
  stop(): void { this.mode = 'rest'; this.at = this.endPeekAt = -Infinity; }
  userActivity(now: number): void {
    if (this.idlePeek && this.endPeekAt === -Infinity) this.endPeekAt = now;
  }
  idle(now: number, idleMs: number, eligible: boolean): void {
    if (idleMs < 1000) this.idleSeen = false;
    if (!eligible || this.idleSeen || idleMs < 15000) return;
    this.idleSeen = true;
    if (!this.pose(now).active && now - this.lastIdlePlayAt >= 180000 && this.random() < .2) {
      this.start(this.random() < .5 ? 'peek' : 'tail', now);
      this.idlePeek = this.mode === 'peek';
    }
  }
  pose(now: number): PlayPose {
    const age = now - this.at;
    const duration = this.mode === 'peek' ? 3800 : this.mode === 'fly' ? 5000 : this.mode === 'tail' ? 3600 : 2800;
    const active = this.mode !== 'rest' && age >= 0 && age < duration;
    const rest: PlayPose = { mode: 'rest', active: false, visible: this.enabled, x: .95, lift: 0, reach: 0, hug: 0, crouch: 0, peek: 0, turn: 0 };
    if (!active) return rest;
    const envelope = ease(age / 400) * ease((duration - age) / 600);
    const mode = this.mode;
    if (mode === 'peek') {
      const exit = this.endPeekAt === -Infinity ? 1 : 1 - ease((now - this.endPeekAt) / 240);
      const peek = envelope * exit;
      return { ...rest, mode, visible: false, active: peek > 0 || age < 400, peek, crouch: peek, turn: Math.sin(age / 500) * .2 * peek };
    }
    if (mode === 'fly') {
      // Two misses on opposite sides, then cup the firefly between both paws.
      const swat = (at: number) => ease((age - at) / 200) * ease((at + 530 - age) / 270);
      const caught = ease((age - 3050) / 420);
      const hug = caught * ease((duration - age) / 700);
      const x = Math.sin(age / 480) * 1.06 * (1 - caught);
      const lift = (.92 + Math.cos(age / 240) * .28) * (1 - caught) + .65 * caught;
      return { ...rest, mode, active, visible: age < 4300, x, lift, hug,
        reach: Math.max(swat(620), swat(2020), hug), crouch: .52 * swat(2740),
        turn: x * .38 };
    }
    if (mode === 'tail') {
      const wave = Math.sin(age / 205);
      return { ...rest, mode, active, visible: false, x: (1 + .24 * wave) * envelope,
        reach: envelope, crouch: envelope * .18, turn: (.38 + .10 * wave) * envelope };
    }
    const hug = mode === 'hug' ? envelope : 0;
    const reach = mode === 'hug' ? hug : ease(age / 350) * (1 - ease((age - 950) / 600));
    const travel = Math.sin(Math.PI * Math.min(1, age / duration));
    const x = .95 * (1 - hug) + (mode === 'roll' ? -.8 : .24) * travel;
    return { ...rest, mode, active, visible: true, x,
      lift: hug * .60 + (mode === 'bat' ? Math.max(0, Math.sin(age / 180)) * travel * .12 : 0),
      reach, hug, crouch: reach * .1, turn: x * .25 };
  }
}

export function drawPlayToy(ctx: CanvasRenderingContext2D, pose: PlayPose, x: number, y: number): void {
  if (!pose.visible) return;
  ctx.save();ctx.translate(x, y);
  if (pose.mode === 'fly') {
    ctx.fillStyle = '#ffdb56';ctx.shadowColor = '#ffe56e';ctx.shadowBlur = 10;
    ctx.beginPath();ctx.arc(0, 0, 6, 0, Math.PI * 2);ctx.fill();
    ctx.shadowBlur = 0;ctx.strokeStyle = '#3399aa';ctx.fillStyle = '#bbf4ff';ctx.lineWidth = 1.2;
    for (const side of [-1, 1]) {
      ctx.beginPath();ctx.ellipse(side * 8, -5, 7, 3.5, -side * .55, 0, Math.PI * 2);ctx.fill();ctx.stroke();
    }
    ctx.restore();return;
  }
  const gradient = ctx.createRadialGradient(-3, -4, 1, 0, 0, 10);
  gradient.addColorStop(0, '#eacb88');gradient.addColorStop(1, '#b07848');ctx.fillStyle = gradient;
  ctx.beginPath();ctx.arc(0, 0, 10, 0, Math.PI * 2);ctx.fill();
  ctx.strokeStyle = '#a46a40';ctx.lineWidth = 1.2;
  for (const offset of [-4, 1, 6]) {ctx.beginPath();ctx.ellipse(offset, 0, 4, 9, -.45, 0, Math.PI * 2);ctx.stroke();}
  ctx.fillStyle = '#ffe4ac';ctx.beginPath();ctx.arc(-3, -4, 2, 0, Math.PI * 2);ctx.fill();
  ctx.restore();
}

export interface PetPlayTarget {
  setDeskToy(enabled: boolean): void;
  startPetPlay(action: PlayAction): void;
  stopPetPlay(): void;
  getPetPlayState(): { active: boolean; toy: { x: number; y: number; radius: number } | null };
}
