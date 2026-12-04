export const CAT_SWITCH_MS = 1600;

export type CatSwitchFrame = 'rest' | 'angry' | 'reach';
export type CatSwitchRole = 'outgoing' | 'incoming';
export type CatSwitchStyle = 'polite' | 'peek' | 'grumpy';
export function chooseCatSwitchStyle(previous?: CatSwitchStyle, random = Math.random): CatSwitchStyle {
  const choices = (['polite', 'peek', 'grumpy'] as const).filter(style => style !== previous);
  return choices[Math.floor(random() * choices.length)];
}
export type CatSwitchMotion = {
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
    entering: style === 'peek' ? 0.5 * ease(0, 220, elapsed) + 0.5 * ease(380, 700, elapsed) : ease(0, 520, elapsed),
    leaving: style === 'polite' ? ease(430, 1150, elapsed) : style === 'peek' ? ease(650, 1300, elapsed) : ease(600, 1250, elapsed),
    settling: ease(style === 'polite' ? 650 : style === 'peek' ? 760 : 700, 1510, elapsed),
  };
}

export function catSwitchPose(elapsed: number, style: CatSwitchStyle = 'grumpy') {
  const { entering, leaving, settling } = switchTiming(elapsed, style);
  const shove = ease(310, 570, elapsed);
  const pausing = ease(290, 460, elapsed) * (1 - ease(530, 700, elapsed));
  const step = Math.sin(leaving * Math.PI * 6) ** 2 * Math.sin(leaving * Math.PI);
  const arrival = elapsed >= 1510 ? 0 : Math.sin(settling * Math.PI);

  return {
    oldX: 0 - (8 * shove + 82 * leaving),
    oldY: -1.2 * pausing - 1.4 * step,
    oldTilt: 1.2 * pausing - 0.7 * step,
    angry: style === 'grumpy' && elapsed >= 340,
    newX: 72 * (1 - entering) + 16 * entering * (1 - settling),
    newY: (entering >= 1 ? 0 : -1.6 * Math.sin(entering * Math.PI) ** 2) + 0.7 * arrival,
    newTilt: -0.6 * Math.sin(entering * Math.PI),
  };
}

export function catSwitchMotion(elapsed: number, role: CatSwitchRole, style: CatSwitchStyle = 'grumpy'): CatSwitchMotion {
  const { leaving, entering, settling: settle } = switchTiming(elapsed, style);
  const outgoing = role === 'outgoing';
  const travel = outgoing ? leaving : entering;
  const moving = Math.sin(travel * Math.PI);
  const phase = travel * Math.PI * 6;
  const look = ease(170, 420, elapsed) * (1 - ease(850, 1280, elapsed));
  const envelope = outgoing ? ease(150, 440, elapsed) : 1 - settle;
  const turn = outgoing ? -1.12 * ease(450, 930, elapsed) : -0.30 * (1 - settle);
  const arrival = ease(1300, 1510, elapsed);
  return {
    turn,
    // Keep looking at the replacement while turning away, then face the exit.
    headYaw: outgoing ? (0.48 - turn * 0.75) * look : -0.18 * look,
    headPitch: style === 'polite' ? 0.14 * look : 0,
    headRoll: (outgoing ? -0.07 : style === 'peek' ? 0.16 : 0.05) * look + 0.025 * Math.sin(phase) * moving,
    lean: (outgoing ? 0.09 : -0.08) * moving,
    leftPaw: Math.max(0, Math.sin(phase)) * 0.30 * moving,
    rightPaw: Math.max(0, Math.sin(phase + Math.PI)) * 0.30 * moving,
    tailMs: elapsed * (outgoing ? 1.1 : 0.75),
    tailStrength: envelope * (outgoing && style === 'grumpy' ? 0.70 : 0.40),
    anger: outgoing && style === 'grumpy' ? ease(300, 600, elapsed) : 0,
    gazeX: outgoing ? 0.85 * look : -0.6 * (1 - settle),
    liveLook: outgoing ? 1 - ease(80, 300, elapsed) : arrival,
    deskBlend: outgoing ? 1 - ease(0, 280, elapsed) : arrival,
  };
}

export function captureCatSwitchSequence(
  role: CatSwitchRole,
  capture: (frame: CatSwitchFrame, motion: CatSwitchMotion) => HTMLCanvasElement | null,
  style: CatSwitchStyle = 'grumpy',
): HTMLCanvasElement[] {
  const frames: HTMLCanvasElement[] = [];
  const duration = role === 'outgoing' ? 1400 : CAT_SWITCH_MS;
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

  play(
    oldCat: HTMLCanvasElement,
    angryCat: HTMLCanvasElement,
    newCat: HTMLCanvasElement,
    spatial: boolean,
    restore: () => void,
    frames?: { outgoing: HTMLCanvasElement[]; incoming: HTMLCanvasElement[] },
    style: CatSwitchStyle = 'grumpy',
  ): void {
    this.cancel();
    this.restore = restore;
    this.stage.append(oldCat, angryCat, newCat);
    const start = performance.now();
    let lastSample = -1;
    let lastOutgoing: HTMLCanvasElement | null = null;
    const tick = (now: number) => {
      if (this.restore !== restore) return;
      const elapsed = now - start;
      if (elapsed >= CAT_SWITCH_MS) {
        this.cancel();
        return;
      }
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
      this.frame = requestAnimationFrame(tick);
    };
    tick(start);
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
