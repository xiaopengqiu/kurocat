import { currentMonitor, cursorPosition, getCurrentWindow, PhysicalPosition } from '@tauri-apps/api/window';
import { TeaserWandBT } from './teaserWandBT';
import { TeaserWandComicVfx } from './teaserWandVfx';
import {
  createDefaultTeaserWandSnapshot,
  type TeaserWandScreenState,
  type TeaserWandSnapshot,
  type TeaserWandVisualState,
} from './teaserWandTypes';

export type { TeaserWandVisualState };

export interface TeaserWandControllerCallbacks {
  onSnapshotChanged?: (snapshot: TeaserWandSnapshot) => void;
  onAutoExit?: (reason: TeaserWandSnapshot['exitReason'], snapshot: TeaserWandSnapshot) => void;
  onFeather?: (x: number, y: number) => void;
  onWallBonk?: () => void;
  onVisualsUpdate?: (visuals: TeaserWandVisualState) => void;
}

/**
 * Low-memory full-screen Teaser Wand controller.
 * - Never resizes the WebGL/2D pet window to fullscreen (keeps compact memory footprint).
 * - Polls OS cursor & monitor work area via the native desktop cursor hook (~0 extra RAM).
 * - Moves the compact pet window toward snapshotted pounceTarget during Pounce.
 */
export class TeaserWandController {
  private active = false;
  private bt: TeaserWandBT | null = null;
  private snapshot: TeaserWandSnapshot = createDefaultTeaserWandSnapshot();
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private pollInFlight = false;
  private moveInFlight = false;
  private pendingMovePos: { x: number; y: number } | null = null;
  private lastScreenState: TeaserWandScreenState | null = null;
  private savedWindowPos: { x: number; y: number } | null = null;
  private lastSyncMs = 0;
  private readonly vfx = new TeaserWandComicVfx();
  private prevCatCenter: { x: number; y: number } | null = null;
  private lastFacing: -1 | 1 = 1;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;
  private contextMenuHandler: ((ev: MouseEvent) => void) | null = null;
  private readonly callbacks: TeaserWandControllerCallbacks;


  constructor(callbacks: TeaserWandControllerCallbacks = {}) {

    this.callbacks = callbacks;
  }

  public isActive(): boolean {
    return this.active;
  }

  public getSnapshot(): TeaserWandSnapshot {
    return { ...this.snapshot, hideHud: true };
  }

  public setHideHud(_hide: boolean): void {
    this.snapshot.hideHud = true;
  }

  public async start(): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.snapshot = createDefaultTeaserWandSnapshot();
    this.snapshot.active = true;
    this.savedWindowPos = null;
    this.lastScreenState = null;

    const win = getCurrentWindow();
    const [pos, size, monitor, cursor] = await Promise.all([
      win.outerPosition(), win.outerSize(), currentMonitor(), cursorPosition(),
    ]);
    if (!this.active) return;
    const { position, size: work } = monitor!.workArea;
    this.savedWindowPos = pos;
    this.lastScreenState = {
      winX: pos.x, winY: pos.y, winW: size.width, winH: size.height,
      monitorLeft: position.x, monitorTop: position.y, monitorRight: position.x+work.width,
      monitorBottom: position.y+work.height, scaleFactor: monitor!.scaleFactor,
      cursorX: cursor.x, cursorY: cursor.y,
    };

    const initCenter = this.lastScreenState
      ? {
          x: this.lastScreenState.winX + this.lastScreenState.winW * 0.5,
          y: this.lastScreenState.winY + this.lastScreenState.winH * 0.5,
        }
      : { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 };

    this.bt = new TeaserWandBT(initCenter, {
      onStateChange: (_prev, next) => {
        if (next !== 'rage_quit') {
          this.syncSnapshotFromBT(true);
        }
      },
      onWatchModeChange: () => {
        this.syncSnapshotFromBT(true);
      },
      onCatch: () => {
        this.syncSnapshotFromBT(true);
      },
      onMiss: (_target, _delta, _dist, bb) => {
        if (bb.state !== 'rage_quit') {
          this.syncSnapshotFromBT(true);
        }
      },
      onWallBonk: () => {
        this.callbacks.onWallBonk?.();
        this.syncSnapshotFromBT(true);
      },
    });

    this.vfx.mount();
    this.prevCatCenter = { ...initCenter };
    this.lastFacing = 1;
    this.bindExitHotkeys();
    this.syncSnapshotFromBT(true);

    this.lastFrameMs = performance.now();
    this.scheduleNextFrame();
  }

  public stop(reason: TeaserWandSnapshot['exitReason'] = 'manual'): void {
    if (!this.active) return;
    this.active = false;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unbindExitHotkeys();
    this.vfx.unmount();
    this.prevCatCenter = null;

    const restorePos = this.savedWindowPos;
    this.savedWindowPos = null;
    this.pendingMovePos = null;
    this.moveInFlight = false;
    this.bt = null;
    this.lastScreenState = null;

    this.snapshot = {
      ...this.snapshot,
      active: false,
      state: reason === 'rage_quit' ? 'rage_quit' : 'watch',
      exitReason: reason,
    };

    if (restorePos) {
      void this.move?.then(() => getCurrentWindow().setPosition(new PhysicalPosition(restorePos.x, restorePos.y)));
    }

    this.callbacks.onVisualsUpdate?.({
      active: false,
      btState: 'watch',
      moodTier: 'calm',
      aloof: false,
      stalkMode: 'crouch_wiggle',
      stalkProgress: 0,
      creepStep: 0,
      maxCreepSteps: 0,
      trajectory: 'parabola',
      pounceProgress: 0,
      facing: 1,
      velX: 0,
      velY: 0,
      isDrifting: false,
      isSkidding: false,
      gazeX: 0,
      gazeYUp: 0,
    });
    this.callbacks.onSnapshotChanged?.(this.getSnapshot());
    this.callbacks.onAutoExit?.(reason, this.getSnapshot());
  }

  public dispose(): void {
    this.stop('manual');
  }

  private scheduleNextFrame(): void {
    if (!this.active) return;
    this.rafId = requestAnimationFrame((now) => {
      this.rafId = null;
      this.tickFrame(now);
    });
  }

  private move?: Promise<void>;
  private queueWindowMove(x: number, y: number): void {
    this.pendingMovePos = { x, y };
    if (this.moveInFlight) return;
    this.moveInFlight = true;
    const flush = async () => {
      while (this.pendingMovePos && this.active) {
        const next = this.pendingMovePos;
        this.pendingMovePos = null;
        await getCurrentWindow().setPosition(new PhysicalPosition(next.x, next.y));
      }
      this.moveInFlight = false;
    };
    this.move = flush();
  }

  private tickFrame(now: number): void {
    if (!this.active || !this.bt) return;
    const dt = Math.max(0.001, Math.min(0.1, (now - this.lastFrameMs) / 1000));
    this.lastFrameMs = now;

    if (!this.pollInFlight) {
      this.pollInFlight = true;
      void cursorPosition().then(cursor => {
        if (this.lastScreenState) {
          this.lastScreenState.cursorX = cursor.x;
          this.lastScreenState.cursorY = cursor.y;
        }
        this.pollInFlight = false;
      });
    }

    const st = this.lastScreenState;
    if (st) {
      const catCenter = {
        x: st.winX + st.winW * 0.5,
        y: st.winY + st.winH * 0.5,
      };
      const bounds = {
        minX: st.monitorLeft + st.winW * 0.5,
        maxX: Math.max(st.monitorLeft + st.winW * 0.5, st.monitorRight - st.winW * 0.5),
        minY: st.monitorTop + st.winH * 0.5,
        maxY: Math.max(st.monitorTop + st.winH * 0.5, st.monitorBottom - st.winH * 0.5),
      };
      const out = this.bt.tick({ x: st.cursorX, y: st.cursorY }, catCenter, dt, bounds);

      if (out.desiredCatCenter) {
        const maxWinX = Math.max(st.monitorLeft, st.monitorRight - st.winW);
        const maxWinY = Math.max(st.monitorTop, st.monitorBottom - st.winH);
        const targetWinX = Math.max(
          st.monitorLeft,
          Math.min(maxWinX, Math.round(out.desiredCatCenter.x - st.winW * 0.5)),
        );
        const targetWinY = Math.max(
          st.monitorTop,
          Math.min(maxWinY, Math.round(out.desiredCatCenter.y - st.winH * 0.5)),
        );
        if (targetWinX !== st.winX || targetWinY !== st.winY) {
          st.winX = targetWinX;
          st.winY = targetWinY;
          this.queueWindowMove(targetWinX, targetWinY);
        }
      }

      if (out.shouldExitRageQuit) {
        this.stop('rage_quit');
        return;
      }

      // Update cat eye gaze, symmetric 3D body pose & 2D comic VFX
      const bb = this.bt.bb;
      const isAloof = bb.state === 'watch' && bb.watchMode === 'aloof';
      const rawGx = Math.max(-1, Math.min(1, (st.cursorX - catCenter.x) / 280));
      const rawGyUp = Math.max(-1, Math.min(1, (catCenter.y - st.cursorY) / 240));
      let gazeX = rawGx;
      let gazeYUp = rawGyUp;
      if (isAloof) {
        // Deliberately avert eyes in the OPPOSITE direction of the cursor (ignoring the player!)
        gazeX =
          Math.abs(rawGx) < 0.22
            ? rawGx >= 0
              ? -0.92
              : 0.92
            : Math.max(-1, Math.min(1, -rawGx * 1.15));
        gazeYUp = Math.max(-0.75, Math.min(0.75, -rawGyUp * 0.75));
      }

      // Compute instantaneous cat velocity & symmetric left/right facing
      const curCenter = out.desiredCatCenter ?? catCenter;
      const prevC = this.prevCatCenter ?? curCenter;
      const instVx = (curCenter.x - prevC.x) / dt;
      const instVy = (curCenter.y - prevC.y) / dt;
      this.prevCatCenter = { x: curCenter.x, y: curCenter.y };

      const screenRefSpeed = Math.max(
        900,
        Math.hypot(st.monitorRight - st.monitorLeft, st.monitorBottom - st.monitorTop) * 0.65,
      );
      const velX = Math.max(-1, Math.min(1, instVx / screenRefSpeed));
      const velY = Math.max(-1, Math.min(1, instVy / screenRefSpeed));

      if (bb.state === 'pounce' || bb.state === 'chase') {
        if (Math.abs(instVx) > 65) {
          this.lastFacing = instVx >= 0 ? 1 : -1;
        }
      } else if (Math.abs(st.cursorX - catCenter.x) > 24) {
        this.lastFacing = st.cursorX >= catCenter.x ? 1 : -1;
      }

      const pounceProgress =
        bb.state === 'pounce'
          ? Math.max(0, Math.min(1, bb.pounceElapsed / Math.max(0.05, bb.pounceDuration)))
          : 0;
      const isSkidding =
        bb.state === 'pounce' && bb.trajectory === 'overshoot' && pounceProgress > 0.58;

      // Detect chase drift U-turn when velocity direction diverges sharply from cursor direction!
      let isDrifting = false;
      if (bb.state === 'chase') {
        const spd = Math.hypot(instVx, instVy);
        const toCx = st.cursorX - curCenter.x;
        const toCy = st.cursorY - curCenter.y;
        const toD = Math.hypot(toCx, toCy);
        if (spd > 280 && toD > 30) {
          const cosAng = (instVx * toCx + instVy * toCy) / (spd * toD);
          isDrifting = cosAng < 0.35;
        }
      }

      const visuals: TeaserWandVisualState = {
        active: true,
        btState: bb.state,
        moodTier: bb.moodTier,
        aloof: isAloof,
        stalkMode: bb.stalkMode,
        stalkProgress: bb.stalkProgress,
        creepStep: bb.creepStep,
        maxCreepSteps: bb.maxCreepSteps,
        trajectory: bb.trajectory,
        pounceProgress,
        facing: this.lastFacing,
        velX,
        velY,
        isDrifting,
        isSkidding,
        gazeX,
        gazeYUp,
      };
      this.callbacks.onFeather?.((st.cursorX-st.winX)/st.scaleFactor, (st.cursorY-st.winY)/st.scaleFactor);
      this.vfx.step(visuals, dt);
      this.callbacks.onVisualsUpdate?.(visuals);

      if (now - this.lastSyncMs >= 100) {
        this.lastSyncMs = now;
        this.syncSnapshotFromBT(false);
      }
    }

    this.scheduleNextFrame();
  }

  private syncSnapshotFromBT(emitBackend: boolean): void {
    if (!this.bt) return;
    const bb = this.bt.bb;
    this.snapshot = {
      active: this.active && bb.state !== 'rage_quit',
      moodTier: bb.moodTier,
      state: bb.state,
      watchMode: bb.watchMode,
      stalkMode: bb.stalkMode,
      creepStep: bb.creepStep,
      maxCreepSteps: bb.maxCreepSteps,
      trajectory: bb.trajectory,
      comboStep: bb.comboStep,
      maxCombo: bb.maxCombo,
      anger: bb.anger,
      caution: bb.caution,
      stalkProgress: Math.round(bb.stalkProgress * 100) / 100,
      aloofBreakProgress: Math.round(bb.aloofBreakProgress * 100) / 100,
      chaseProgress: Math.round(bb.chaseProgress * 100) / 100,
      missStreak: bb.missStreak,
      catchCount: bb.catchCount,
      missCount: bb.missCount,
      wiggleScore: Math.round(bb.wiggleScore * 100) / 100,
      lastAngerDelta: bb.lastAngerDelta,
      lastJumpDist: bb.lastJumpDist,
      hideHud: true,
    };
    if (emitBackend) {
      this.callbacks.onSnapshotChanged?.(this.getSnapshot());
    }
  }

  private bindExitHotkeys(): void {
    this.keydownHandler = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && this.active) {
        ev.preventDefault();
        this.stop('escape');
      }
    };
    this.contextMenuHandler = (ev: MouseEvent) => {
      if (this.active) {
        ev.preventDefault();
        this.stop('manual');
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);
    window.addEventListener('contextmenu', this.contextMenuHandler, true);
  }

  private unbindExitHotkeys(): void {
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    if (this.contextMenuHandler) {
      window.removeEventListener('contextmenu', this.contextMenuHandler, true);
      this.contextMenuHandler = null;
    }
  }
}
