export const CAT_SWITCH_MS = 3800;

export type CatSwitchFrame = 'rest' | 'angry' | 'reach';
export type CatSwitchRole = 'outgoing' | 'incoming';
export type CatSwitchStyle = 'polite' | 'peek' | 'grumpy';
export function chooseCatSwitchStyle(previous?: CatSwitchStyle, random = Math.random): CatSwitchStyle {
  const choices = (['polite', 'peek', 'grumpy'] as const).filter(style => style !== previous);
  return choices[Math.floor(random() * choices.length)];
}
export type CatSwitchMotion = {
  walk: number;
  feet: { lift: number; stride: number }[];
  turn: number;
  headYaw: number;
  headPitch: number;
  headRoll: number;
  lean: number;
  leftPaw: number;
  rightPaw: number;
  tailMs: number;
  tailStrength: number;
  anger: number;
  gazeX: number;
  liveLook: number;
  deskBlend: number;
};
export const CAT_SWITCH_SAMPLE_MS = 1000 / 30;

function ease(from: number, to: number, elapsed: number): number {
  const t = Math.max(0, Math.min(1, (elapsed - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function switchTiming(elapsed: number, style: CatSwitchStyle) {
  return {
    entering: style === 'peek' ? .35 * ease(0, 450, elapsed) + .65 * ease(550, 1100, elapsed) : ease(0, 1100, elapsed),
    leaving: ease(1900, 3250, elapsed),
    settling: ease(1900, 3100, elapsed),
  };
}

export function catSwitchPose(elapsed: number, style: CatSwitchStyle = 'grumpy') {
  const { entering, leaving, settling } = switchTiming(elapsed, style);
  return {
    oldX: -90 * leaving,
    oldY: 0,
    oldTilt: 0,
    angry: elapsed >= 850,
    newX: 92 * (1 - entering) + 40 * entering * (1 - settling),
    newY: 0,
    newTilt: 0,
  };
}

export function catSwitchMotion(elapsed: number, role: CatSwitchRole, style: CatSwitchStyle = 'grumpy'): CatSwitchMotion {
  const { leaving, entering, settling } = switchTiming(elapsed, style);
  const outgoing = role === 'outgoing';
  const sit = ease(3100, 3700, elapsed);
  const walk = outgoing ? ease(1500, 1900, elapsed) : 1 - sit;
  // Distance drives the gait, so slowing down and pausing never produce running in place.
  const distance = outgoing ? leaving * 4 : entering * 2.2 + settling * 1.3;
  const moving = outgoing ? Math.sin(leaving * Math.PI) : Math.max(Math.sin(entering * Math.PI), Math.sin(settling * Math.PI));
  // A four-beat walk: only one foot swings at once; the other three support the body.
  const feet = [0, .5, .75, .25].map(offset => {
    const phase = (distance + offset) % 1;
    const swing = phase < .25;
    return {
      lift: swing ? Math.sin(phase * 4 * Math.PI) ** 2 * .085 * moving : 0,
      stride: (swing ? -Math.cos(phase * 4 * Math.PI) : 1 - (phase - .25) / .75 * 2) * .22 * moving,
    };
  });
  const look = ease(500, 900, elapsed) * (1 - ease(1750, 2400, elapsed));
  const turn = outgoing ? -.82 * ease(1500, 1900, elapsed) : -.78 * (1 - sit);
  const arrival = ease(3500, 3800, elapsed);
  return {
    walk, feet, turn,
    headYaw: outgoing ? (.48 - turn * .75) * look : .22 * (1 - sit),
    headPitch: style === 'polite' ? .10 * look : 0,
    headRoll: (outgoing ? -.08 : style === 'peek' ? .10 : .03) * look,
    lean: Math.sin(distance * Math.PI * 2) * .025 * moving,
    leftPaw: feet[0].lift,
    rightPaw: feet[1].lift,
    tailMs: elapsed * (outgoing ? 1.1 : .75),
    tailStrength: outgoing ? .65 * ease(700, 1100, elapsed) : .35 * (1 - sit),
    anger: outgoing ? ease(800, 1100, elapsed) * (style === 'grumpy' ? 1 : .85) : 0,
    gazeX: outgoing ? .85 * look : -.35 * (1 - sit),
    liveLook: outgoing ? 1 - ease(0, 450, elapsed) : arrival,
    deskBlend: outgoing ? 1 - ease(0, 500, elapsed) : arrival,
  };
}

export function captureCatSwitchSequence(
  role: CatSwitchRole,
  capture: (frame: CatSwitchFrame, motion: CatSwitchMotion) => HTMLCanvasElement | null,
  style: CatSwitchStyle = 'grumpy',
): HTMLCanvasElement[] {
  const frames: HTMLCanvasElement[] = [];
  const duration = role === 'outgoing' ? 3300 : CAT_SWITCH_MS;
  for (let elapsed = 0; elapsed <= duration + CAT_SWITCH_SAMPLE_MS; elapsed += CAT_SWITCH_SAMPLE_MS) {
    const frame = capture(role === 'outgoing' && catSwitchPose(elapsed, style).angry ? 'angry' : 'rest',
      catSwitchMotion(Math.min(elapsed, duration), role, style));
    if (!frame) throw new Error('Could not render a cat switch pose');
    frames.push(frame);
  }
  return frames;
}

export class CatSwitchAnimation {
  private lastStyle?: CatSwitchStyle;
  private frame: number | null = null;
  private restore: (() => void) | null = null;

  constructor(private readonly stage: HTMLElement) {}

  get active(): boolean {
    return this.restore !== null;
  }

  chooseStyle(): CatSwitchStyle {
    return this.lastStyle = chooseCatSwitchStyle(this.lastStyle);
  }

  beginOverlay(canvases: HTMLCanvasElement[], restore: () => void) {
    this.cancel();
    this.restore = restore;
    this.stage.append(...canvases);
    const active = () => this.restore === restore;
    return {
      active,
      run: (duration: number, paint: (elapsed: number) => void) => {
        const start = performance.now();
        const tick = (now: number) => {
          if (!active()) return;
          const elapsed = now - start;
          if (elapsed >= duration) {
            this.cancel();
            return;
          }
          paint(elapsed);
          this.frame = requestAnimationFrame(tick);
        };
        tick(start);
      },
    };
  }

  play(
    oldCat: HTMLCanvasElement,
    angryCat: HTMLCanvasElement,
    newCat: HTMLCanvasElement,
    spatial: boolean,
    restore: () => void,
    frames?: { outgoing: HTMLCanvasElement[]; incoming: HTMLCanvasElement[] },
    style: CatSwitchStyle = 'grumpy',
  ): void {
    const playback = this.beginOverlay([oldCat, angryCat, newCat], restore);
    let lastSample = -1;
    let lastOutgoing: HTMLCanvasElement | null = null;
    playback.run(CAT_SWITCH_MS, elapsed => {
      const pose = catSwitchPose(elapsed, style);
      oldCat.hidden = pose.angry;
      angryCat.hidden = !pose.angry;
      const outgoing = pose.angry ? angryCat : oldCat;
      const index = Math.floor(elapsed / CAT_SWITCH_SAMPLE_MS);
      if (frames && (index !== lastSample || outgoing !== lastOutgoing)) {
        for (const [canvas, sequence] of [[outgoing, frames.outgoing], [newCat, frames.incoming]] as const) {
          const image = sequence[Math.min(index, sequence.length - 1)];
          const ctx = canvas.getContext('2d');
          if (ctx && image) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          }
        }
        lastSample = index;
        lastOutgoing = outgoing;
      }
      outgoing.style.transform = `translate(${pose.oldX}%, ${pose.oldY}%) rotate(${spatial ? 0 : pose.oldTilt}deg)`;
      newCat.style.transform = `translate(${pose.newX}%, ${pose.newY}%) rotate(${pose.newTilt}deg)`;
    });
  }

  cancel(): void {
    if (!this.restore) return;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    const restore = this.restore;
    this.restore = null;
    this.frame = null;
    this.stage.textContent = '';
    restore();
  }
}
