export const CAT_SWITCH_MS = 1080;

export type CatSwitchFrame = 'rest' | 'angry' | 'reach';

function ease(from: number, to: number, elapsed: number): number {
  const t = Math.max(0, Math.min(1, (elapsed - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

export function catSwitchPose(elapsed: number) {
  const entering = ease(0, 390, elapsed);
  const shove = ease(260, 435, elapsed);
  const leaving = ease(432, 910, elapsed);
  const settling = ease(435, 930, elapsed);
  const pausing = ease(278, 470, elapsed) * (1 - ease(470, 555, elapsed));
  const step = Math.abs(Math.sin((elapsed - 432) * Math.PI / 118)) * leaving * (1 - leaving);
  const arrival = ease(775, 930, elapsed) * (1 - ease(930, CAT_SWITCH_MS, elapsed));

  return {
    oldX: 0 - (14 * shove + 73 * leaving),
    oldY: -3.8 * pausing - 13 * step,
    oldTilt: 9 * pausing - 10 * leaving,
    oldTurn: -38 * leaving,
    angry: elapsed >= 310,
    newX: 72 * (1 - entering) + 17 * entering * (1 - settling),
    newY: -8 * entering * (1 - entering) + 1.5 * arrival,
    newTilt: -6 * entering * (1 - settling) + 2 * arrival,
  };
}

export class CatSwitchAnimation {
  private frame: number | null = null;
  private restore: (() => void) | null = null;

  constructor(private readonly stage: HTMLElement) {}

  get active(): boolean {
    return this.restore !== null;
  }

  play(
    oldCat: HTMLCanvasElement,
    angryCat: HTMLCanvasElement,
    newCat: HTMLCanvasElement,
    spatial: boolean,
    restore: () => void,
  ): void {
    this.cancel();
    this.restore = restore;
    this.stage.append(oldCat, angryCat, newCat);
    const start = performance.now();
    const tick = (now: number) => {
      if (this.restore !== restore) return;
      const elapsed = now - start;
      if (elapsed >= CAT_SWITCH_MS) {
        this.cancel();
        return;
      }
      const pose = catSwitchPose(elapsed);
      oldCat.hidden = pose.angry;
      angryCat.hidden = !pose.angry;
      const outgoing = pose.angry ? angryCat : oldCat;
      const turn = spatial ? ` perspective(700px) rotateY(${pose.oldTurn}deg)` : '';
      outgoing.style.transform = `translate(${pose.oldX}%, ${pose.oldY}%) rotate(${pose.oldTilt}deg)${turn}`;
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
