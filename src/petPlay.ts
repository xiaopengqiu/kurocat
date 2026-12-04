export type PlayAction = 'toy' | 'teaser' | 'peek';
export type PlayPose = {
  mode: 'rest' | 'bat' | 'hug' | 'roll' | 'teaser' | 'peek';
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
  private lastPeekAt = -Infinity;
  private idleSeen = false;
  private aimX = .6;
  private aimY = .3;
  constructor(private readonly random = Math.random) {}

  start(action: PlayAction, now: number): void {
    if (action === 'toy') {
      this.lastToy = (this.lastToy + 1 + Math.floor(this.random() * 2)) % 3;
      this.mode = (['bat', 'hug', 'roll'] as const)[this.lastToy];
    } else this.mode = action;
    this.at = now;
    this.endPeekAt = -Infinity;
    if (action === 'peek') this.lastPeekAt = now;
  }
  stop(): void { this.mode = 'rest'; this.at = this.endPeekAt = -Infinity; }
  userActivity(now: number): void {
    if (this.mode === 'peek' && this.endPeekAt === -Infinity) this.endPeekAt = now;
  }
  pointer(x: number, y: number): void {
    // Keep the virtual target within natural paw reach inside the pet's desk.
    this.aimX = Math.max(-1.05, Math.min(1.05, (x - .5) * 2.4));
    this.aimY = Math.max(.08, Math.min(.65, (1 - y) * .7));
  }
  idle(now: number, idleMs: number, eligible: boolean): void {
    if (idleMs < 1000) this.idleSeen = false;
    if (!eligible || this.idleSeen || idleMs < 15000) return;
    this.idleSeen = true;
    if (!this.pose(now).active && now - this.lastPeekAt >= 180000 && this.random() < .2) this.start('peek', now);
  }
  pose(now: number): PlayPose {
    const age = now - this.at;
    const duration = this.mode === 'teaser' ? 8000 : this.mode === 'peek' ? 3800 : 2800;
    const active = this.mode !== 'rest' && age >= 0 && age < duration;
    const rest: PlayPose = { mode: 'rest', active: false, visible: this.enabled, x: .95, lift: 0, reach: 0, hug: 0, crouch: 0, peek: 0, turn: 0 };
    if (!active) return rest;
    const envelope = ease(age / 400) * ease((duration - age) / 600);
    const mode = this.mode;
    if (mode === 'peek') {
      const exit = this.endPeekAt === -Infinity ? 1 : 1 - ease((now - this.endPeekAt) / 240);
      const peek = envelope * exit;
      return { ...rest, mode, active: peek > 0 || age < 400, peek, crouch: peek, turn: Math.sin(age / 500) * .2 * peek };
    }
    if (mode === 'teaser') {
      const reach = Math.max(0, Math.sin(age / 260)) * envelope;
      return { ...rest, mode, active, visible: true, x: this.aimX, lift: this.aimY,
        reach: reach * .8, crouch: envelope * .15, turn: this.aimX * .2 };
    }
    const hug = mode === 'hug' ? envelope : 0;
    const reach = mode === 'hug' ? hug : ease(age / 350) * (1 - ease((age - 950) / 600));
    const travel = Math.sin(Math.PI * Math.min(1, age / duration));
    return { ...rest, mode, active, visible: true, x: .95 * (1 - hug) + (mode === 'roll' ? -.8 : .24) * travel,
      lift: hug * .60 + (mode === 'bat' ? Math.max(0, Math.sin(age / 180)) * travel * .12 : 0),
      reach, hug, crouch: reach * .1, turn: .18 * reach };
  }
}

export function drawPlayToy(ctx: CanvasRenderingContext2D, pose: PlayPose, x: number, y: number): void {
  if (!pose.visible) return;
  ctx.save();ctx.translate(x, y);
  if (pose.mode === 'teaser') {
    ctx.fillStyle = '#e8a7ba';ctx.beginPath();ctx.arc(0, 0, 4, 0, Math.PI * 2);ctx.fill();
    ctx.strokeStyle = '#f4d9df';ctx.lineWidth = 1;ctx.beginPath();ctx.arc(0, 0, 6, 0, Math.PI * 2);ctx.stroke();
  } else {
    const gradient = ctx.createRadialGradient(-3, -4, 1, 0, 0, 10);
    gradient.addColorStop(0, '#eacb88');gradient.addColorStop(1, '#b07848');ctx.fillStyle = gradient;
    ctx.beginPath();ctx.arc(0, 0, 10, 0, Math.PI * 2);ctx.fill();
    ctx.strokeStyle = '#a46a40';ctx.lineWidth = 1.2;
    for (const offset of [-4, 1, 6]) {ctx.beginPath();ctx.ellipse(offset, 0, 4, 9, -.45, 0, Math.PI * 2);ctx.stroke();}
    ctx.fillStyle = '#ffe4ac';ctx.beginPath();ctx.arc(-3, -4, 2, 0, Math.PI * 2);ctx.fill();
  }
  ctx.restore();
}

export interface PetPlayTarget {
  setDeskToy(enabled: boolean): void;
  startPetPlay(action: PlayAction): void;
  stopPetPlay(): void;
  petPlayPointer(x: number, y: number): void;
  getPetPlayState(): { active: boolean; toy: { x: number; y: number; radius: number } | null };
}
