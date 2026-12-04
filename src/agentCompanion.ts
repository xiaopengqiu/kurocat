import { catAudio } from './audio';
import { showPetNotification } from './petNotifications';

export type AgentStatusKind = 'working' | 'thinking' | 'waiting' | 'done' | 'error' | 'idle';
export type AgentActionKind =
  | 'happy'
  | 'pet'
  | 'angry'
  | 'curious'
  | 'sleep'
  | 'wake'
  | 'tail_pat';

export interface AgentCompanionEvent {
  kind: 'status' | 'action' | 'bubble';
  status?: AgentStatusKind | string;
  action?: AgentActionKind | string;
  source?: string;
  text?: string;
  textIsDefault?: boolean;
  errorKind?: 'tool' | 'task';
  tool?: string;
  command?: { phase: 'start' | 'finish'; id?: string; displayTitle?: string };
  autoType?: boolean;
  sound?: boolean;
  ttlMs?: number;
  ts?: number;
  turn?: { sessionId?: string; turnId?: string; start?: boolean; subagent?: boolean; interrupted?: boolean };
}

export interface AgentCompanionTarget {
  onKeyDown(vk: number, repeat?: boolean): void;
  onKeyUp(vk: number): void;
  triggerCuriousDemo(duration?: number): void;
  triggerCrossDemo(): void;
  triggerSleepDemo(): void;
  triggerHappyDemo?(duration?: number): void;
  triggerWakeDemo?(): void;
  triggerTaskRecovery?(): void;
  triggerTaskCompletion?(tired: boolean, invite: boolean, style?: 'nod' | 'stretch' | 'tired'): boolean;
  clearTaskCompletion?(): void;
  setTaskWorking?(active: boolean): void;
  setTaskWaiting?(active: boolean): void;
  pauseTaskMotion?(): void;
  triggerTaskInterrupted?(): void;
  shouldPauseAutoTyping?(): boolean;
  triggerTailPatDemo?(): void;
}

// Natural coding keystroke VKs (home-row letters, symbols, space, enter, backspace)
const CODING_VKS: readonly number[] = [
  0x41, 0x43, 0x44, 0x45, 0x46, 0x47, 0x49, 0x4c, 0x4d, 0x4e,
  0x4f, 0x50, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x20,
  0x20, 0x0d, 0x08, 0xbc, 0xbe,
];

const CAPTIONS = {
  command: [
    '命令执行中', '这步在跑', '正在执行命令', '正在处理这一步',
    '本猫正在跑命令', '命令在跑，火力全开ing',
  ],
  tool: ['这步没跑通', '执行遇到点问题', '这条指令卡住了'],
  task: ['这轮卡住了', '任务在这里中断', '这次没跑完'],
  recovery: ['继续处理', '接着来', '重新开始处理'],
} as const;
const ERROR_DEDUP_MS = 2_500;
const RECOVERY_WINDOW_MS = 120_000;
const RECOVERY_BUBBLE_MS = 3_200;
const LONG_TASK_MS = 120_000;
const TIRED_TASK_MS = 600_000;
const COMMAND_ROTATE_MS = 30_000;
const COMPLETION_DEDUP_MS = 6_500;
const MAX_TURN_AGE_MS = 6 * 60 * 60 * 1000;
const COMMAND_ELAPSED_START_MS = 15_000;
const COMMAND_ELAPSED_STEP_MS = 1_000;
const TRAILING_CAPTION_PUNCTUATION = /[\s。.…．!！?？，,]+$/u;

type TurnTiming = { id?: string; stage: 'working' | 'done'; at: number };

type CaptionKind = keyof typeof CAPTIONS;
type RunningCommand = {
  key: string | null;
  scope: string;
  caption: string;
  source?: string;
  startedAt: number;
  ttl: number;
  detail: string;
  rotatedAt: number;
};
type RecentError = { kind: 'tool' | 'task'; at: number; tool?: string; text?: string };

function shortCommandCaption(text: string | undefined, limit: number): string {
  if (typeof text !== 'string') return '';
  const clean = text.replace(/\s+/g, ' ').trimStart().replace(TRAILING_CAPTION_PUNCTUATION, '');
  return Array.from(clean).slice(0, limit).join('');
}

export interface AgentCompanionOptions {
  bubbleEl: HTMLDivElement | null;
  getTarget: () => AgentCompanionTarget | null;
  is3DTarget: () => boolean;
  allowSound: () => boolean;
  allowHighFive?: () => boolean;
}

export class AgentCompanionController {
  private readonly bubbleEl: HTMLDivElement | null;
  private readonly getTarget: () => AgentCompanionTarget | null;
  private readonly is3DTarget: () => boolean;
  private readonly allowSound: () => boolean;
  private readonly allowHighFive: () => boolean;

  private bubbleHovered = false;
  private bubbleDetails = '';

  public setBubbleHovered(active: boolean): void {
    this.bubbleHovered = active;
    if (this.bubbleEl) this.bubbleEl.dataset.expanded = String(active);
  }

  private activeStatus: AgentStatusKind = 'idle';
  private privacyPaused = false;
  private autoTyping = false;
  private realUserInputUntil = 0;
  private typeTimer: number | null = null;
  private releaseTimers = new Set<number>();
  private heldVirtualVks = new Set<number>();
  private ttlTimer: number | null = null;
  private burstRemaining = 0;
  private lastSoundAt = 0;
  private readonly recentErrors = new Map<string, RecentError>();
  private readonly lastCaption: Partial<Record<CaptionKind, string>> = {};
  private readonly turnTimings = new Map<string, TurnTiming>();
  private readonly interruptedTurns = new Map<string, number>();
  private visibleTurn: { scope: string; id?: string } | null = null;
  private completionTarget: AgentCompanionTarget | null = null;
  private activityTarget: AgentCompanionTarget | null = null;
  private lastInvitationAt = -Infinity;
  private runningCommand: RunningCommand | null = null;
  private recoveryBubble: { source: string; text: string; until: number } | null = null;

  constructor(opts: AgentCompanionOptions) {
    this.bubbleEl = opts.bubbleEl;
    this.getTarget = opts.getTarget;
    this.is3DTarget = opts.is3DTarget;
    this.allowSound = opts.allowSound;
    this.allowHighFive = opts.allowHighFive ?? (() => false);
  }

  public setPrivacyMode(active: boolean): void {
    this.privacyPaused = Boolean(active);
    if (this.privacyPaused) {
      this.activeStatus = 'idle';
      this.setTaskWorking(false);
      this.turnTimings.clear();
      this.runningCommand = null;
      this.clearTtlTimer();
      this.stopAutoTyping();
      this.clearCompletion();
      this.recoveryBubble = null;
      this.hideBubble();
    }
  }

  /** Pause synthetic coding keystrokes briefly so the user's real keyboard/mouse always wins. */
  public notifyRealUserInput(): void {
    this.activityTarget?.pauseTaskMotion?.();
    if (!this.autoTyping) return;
    this.realUserInputUntil = performance.now() + 1800;
    this.releaseAllVirtualKeys();
  }

  public handleEvent(ev: AgentCompanionEvent): void {
    if (!ev || typeof ev !== 'object') return;
    if (this.privacyPaused) return;

    const now = performance.now();
    let status = (ev.status || 'idle').toLowerCase() as AgentStatusKind;
    const source = ev.source?.trim().toLowerCase() || 'ai';
    const sourceKey = JSON.stringify([source, ev.turn?.sessionId]);
    const turnId = ev.turn?.turnId;
    const commandKey = ev.command?.id ? JSON.stringify([sourceKey, ev.command.id]) : null;
    if (ev.kind === 'status') {
      for (const [key, at] of this.interruptedTurns) {
        if (now - at > RECOVERY_WINDOW_MS) this.interruptedTurns.delete(key);
      }
      const anonymousTurnKey = JSON.stringify([sourceKey]);
      const turnKey = turnId ? JSON.stringify([sourceKey, turnId]) : anonymousTurnKey;
      if (ev.turn?.interrupted) {
        if (ev.turn.subagent) return;
        const timing = this.turnTimings.get(sourceKey);
        const visible = this.visibleTurn?.scope === sourceKey ? this.visibleTurn : null;
        const currentTurnId = visible?.id ?? timing?.id;
        const differentTurn = turnId && currentTurnId && turnId !== currentTurnId;
        if (ev.command?.phase === 'finish') {
          if (this.runningCommand?.scope !== sourceKey || this.runningCommand.key !== commandKey) return;
        } else {
          if (turnId) this.interruptedTurns.set(turnKey, now);
          if (!differentTurn) {
            if (ev.turn.sessionId || turnId) this.interruptedTurns.set(anonymousTurnKey, now);
            this.turnTimings.delete(sourceKey);
            this.recentErrors.delete(sourceKey);
          }
        }
        if (!visible || differentTurn) return;
        this.clearTtlTimer();
        this.runningCommand = null;
        this.recoveryBubble = null;
        this.activeStatus = 'idle';
        this.stopAutoTyping();
        const interruptedTarget = this.activityTarget ?? this.getTarget();
        this.setTaskWorking(false);
        this.clearCompletion();
        interruptedTarget?.triggerTaskInterrupted?.();
        this.hideBubble();
        return;
      }
      if (turnId && this.interruptedTurns.has(turnKey)) return;
      // Some completion notifications identify the session but omit the turn ID.
      if (ev.turn?.start || turnId) this.interruptedTurns.delete(anonymousTurnKey);
      if (this.interruptedTurns.has(anonymousTurnKey)) return;
    }
    const finishingCommand = ev.kind === 'status' && status === 'working' && ev.command?.phase === 'finish';
    if (finishingCommand) {
      if (commandKey === null || this.runningCommand?.key !== commandKey) return;
      status = 'thinking';
      ev = { ...ev, text: '思考中', autoType: false, ttlMs: undefined };
    } else if (status === 'working' && ev.command?.phase === 'start' && commandKey !== null &&
        this.activeStatus === 'working' && this.runningCommand?.key === commandKey) {
      return;
    }

    if (ev.kind === 'status' && status === 'done' && ev.turn?.subagent) return;
    const turn = this.turnTimings.get(sourceKey);
    if (ev.kind === 'status' && status === 'done' &&
        turn?.stage === 'done' && now - turn.at < COMPLETION_DEDUP_MS) return;
    for (const [key, timing] of this.turnTimings) {
      if (now - timing.at > (timing.stage === 'done' ? COMPLETION_DEDUP_MS : MAX_TURN_AGE_MS)) {
        this.turnTimings.delete(key);
      }
    }
    const errorKind = ev.errorKind === 'tool' ? 'tool' : 'task';
    const customText = ev.textIsDefault ? undefined : ev.text;
    this.bubbleDetails = [ev.source, customText || ev.command?.displayTitle || ev.text].filter(Boolean).join(' · ');
    for (const [source, error] of this.recentErrors) {
      if (now - error.at > RECOVERY_WINDOW_MS) this.recentErrors.delete(source);
    }
    const previousError = this.recentErrors.get(sourceKey);
    if (ev.kind === 'status' && status === 'error' && this.activeStatus === 'error' &&
        previousError?.kind === errorKind && previousError.tool === ev.tool && previousError.text === customText &&
        now - previousError.at < ERROR_DEDUP_MS) return;

    this.clearTtlTimer();
    this.visibleTurn = ev.kind === 'status' ? { scope: sourceKey, id: turnId ?? turn?.id } : null;
    if (status !== 'waiting' || this.runningCommand?.scope !== sourceKey) this.runningCommand = null;
    if (ev.kind !== 'bubble') this.clearCompletion();
    if (ev.kind !== 'status' || status !== 'working' || this.recoveryBubble?.source !== sourceKey) {
      this.recoveryBubble = null;
    }
    const target = this.getTarget();
    if (ev.kind === 'status' && status === 'thinking') target?.pauseTaskMotion?.();
    if (ev.kind !== 'bubble') this.setTaskWorking(ev.kind === 'status' && status === 'working',
      ev.kind === 'status' && status === 'waiting');
    const is3d = this.is3DTarget();
    const ttl = Math.max(1200, Math.min(300_000, ev.ttlMs ?? 6500));

    if (ev.kind === 'action' && ev.action) {
      this.stopAutoTyping();
      this.activeStatus = 'idle';
      this.dispatchAction(ev.action, target, is3d);
      if (ev.text) {
        this.showBubble(ev.source, ev.text, 'info');
        this.scheduleTtlClear(ttl);
      } else {
        this.hideBubble();
      }
      if (ev.sound && this.allowSound()) {
        this.playNoticeThrottled(ev.action === 'angry' ? 'error' : 'done');
      }
      return;
    }

    if (ev.kind === 'bubble') {
      if (ev.text) {
        this.showBubble(ev.source, ev.text, 'info');
        this.scheduleTtlClear(ttl);
      } else {
        this.hideBubble();
      }
      return;
    }

    const previousStatus = this.activeStatus;
    this.activeStatus = status;
    if (ev.turn?.start && (status === 'working' || status === 'thinking')) {
      this.turnTimings.set(sourceKey, { id: turnId, stage: 'working', at: now });
    }

    switch (status) {
      case 'working': {
        if (!ev.turn && turn?.stage === 'done') this.turnTimings.delete(sourceKey);
        if (ev.autoType !== false) {
          this.startAutoTyping();
        } else {
          this.stopAutoTyping();
        }
        const recovered = this.recentErrors.delete(sourceKey);
        if (recovered) {
          if (target?.triggerTaskRecovery) target.triggerTaskRecovery();
          else target?.triggerWakeDemo?.();
        }
        const workingTtl = ev.ttlMs ?? 45_000;
        const startedCommand = ev.command?.phase === 'start';
        const workingText = startedCommand
          ? shortCommandCaption(customText || ev.command?.displayTitle, 18) || this.pickCaption('command')
          : ev.text || '正在处理中…';
        if (startedCommand) {
          this.runningCommand = {
            key: commandKey, scope: sourceKey, source: ev.source, caption: workingText,
            startedAt: now, ttl: workingTtl,
            detail: customText || ev.command?.displayTitle || workingText, rotatedAt: now,
          };
        }
        const showWorking = (remaining: number) => {
          if (this.runningCommand) this.showRunningCommand(this.runningCommand);
          else {
            this.showBubble(ev.source, workingText, 'working');
            this.scheduleTtlClear(remaining);
          }
        };
        if (customText) {
          this.recoveryBubble = null;
        } else if (recovered) {
          this.recoveryBubble = { source: sourceKey, text: this.pickCaption('recovery'), until: now + RECOVERY_BUBBLE_MS };
        }
        const recovery = this.recoveryBubble;
        if (recovery && recovery.until > now) {
          const remaining = recovery.until - now;
          this.showBubble(ev.source, recovery.text, 'working');
          if (remaining < workingTtl) {
            this.scheduleTtlClear(remaining, () => {
              if (this.recoveryBubble === recovery && !this.privacyPaused) {
                this.recoveryBubble = null;
                showWorking(workingTtl - remaining);
              }
            });
          } else {
            this.scheduleTtlClear(workingTtl);
          }
        } else {
          this.recoveryBubble = null;
          showWorking(workingTtl);
        }
        break;
      }
      case 'thinking': {
        if (ev.autoType) {
          this.startAutoTyping();
        } else {
          this.stopAutoTyping();
        }
        if (!finishingCommand && previousStatus !== 'thinking') target?.triggerCuriousDemo(is3d ? 2.6 : 2600);
        const source = finishingCommand && window.innerWidth <= 180 ? undefined : ev.source;
        this.showBubble(source, ev.text || '思考中…', 'thinking');
        this.scheduleTtlClear(ev.ttlMs ?? 35_000);
        break;
      }
      case 'waiting': {
        this.stopAutoTyping();
        if (!target?.setTaskWaiting) target?.triggerCuriousDemo(is3d ? 4.2 : 4200);
        this.showBubble(ev.source, ev.text || '等你确认操作', 'waiting');
        this.scheduleTtlClear(ev.ttlMs ?? 90_000);
        if (ev.sound !== false && this.allowSound()) {
          this.playNoticeThrottled('waiting');
        }
        break;
      }
      case 'done': {
        const elapsed = turn?.stage === 'working' ? now - turn.at : 0;
        const longTask = elapsed >= LONG_TASK_MS && elapsed <= MAX_TURN_AGE_MS;
        const tired = elapsed >= TIRED_TASK_MS && elapsed <= MAX_TURN_AGE_MS;
        const finishStyle = tired ? 'tired' : longTask ? 'stretch' : 'nod';
        this.turnTimings.set(sourceKey, { id: turnId ?? turn?.id, stage: 'done', at: now });
        this.recentErrors.delete(sourceKey);
        this.stopAutoTyping();
        let invited = false;
        if (target?.triggerTaskCompletion) {
          invited = target.triggerTaskCompletion(tired,
            longTask && now - this.lastInvitationAt >= 5 * 60_000 && this.allowHighFive(), finishStyle);
          if (invited) this.lastInvitationAt = now;
          this.completionTarget = target;
        } else if (target?.triggerHappyDemo) {
          target.triggerHappyDemo(is3d ? 2.8 : 2800);
        } else {
          target?.triggerCuriousDemo(is3d ? 2.2 : 2200);
        }
        const caption = invited ? (tired ? '歇口气再击掌' : '伸个懒腰再击掌') : tired ? '任务完成，歇口气' : '任务完成';
        this.showBubble(window.innerWidth <= 180 ? undefined : ev.source, customText || caption, 'done');
        this.scheduleTtlClear(ev.ttlMs ?? (invited ? (tired ? 5800 : 7000) : tired ? 3600 : longTask ? 3200 : 2600));
        if (ev.sound !== false && this.allowSound()) {
          this.playNoticeThrottled('done');
        }
        break;
      }
      case 'error': {
        if (errorKind === 'task' && !ev.turn?.subagent) this.turnTimings.delete(sourceKey);
        this.stopAutoTyping();
        this.recentErrors.set(sourceKey, { at: now, kind: errorKind, tool: ev.tool, text: customText });
        if (errorKind === 'tool') target?.triggerCuriousDemo(is3d ? 1.5 : 1500);
        else target?.triggerCrossDemo();
        this.showBubble(ev.source, customText || this.pickCaption(errorKind), errorKind === 'tool' ? 'tool-error' : 'error');
        this.scheduleTtlClear(ev.ttlMs ?? 8_500);
        if ((errorKind === 'tool' ? ev.sound === true : ev.sound !== false) && this.allowSound()) {
          this.playNoticeThrottled('error');
        }
        break;
      }
      default: {
        if (status === 'idle') {
          this.recentErrors.delete(sourceKey);
          this.turnTimings.delete(sourceKey);
        }
        this.stopAutoTyping();
        if (ev.text) {
          this.showBubble(ev.source, ev.text, 'info');
          this.scheduleTtlClear(ev.ttlMs ?? 3_200);
        } else {
          this.hideBubble();
        }
        break;
      }
    }
  }

  private showRunningCommand(command: RunningCommand): void {
    const elapsed = Math.max(0, performance.now() - command.startedAt);
    const remaining = Math.max(0, command.ttl - elapsed);
    const seconds = Math.floor(elapsed / 1000);
    const width = window.innerWidth;
    const compact = width <= 180;
    const minutes = Math.floor(seconds / 60);
    const remainder = String(seconds % 60).padStart(2, '0');
    const time = seconds < 60 ? `${seconds}秒` : compact ? `${minutes}:${remainder}` : `${minutes}分${remainder}秒`;
    const suffix = elapsed >= COMMAND_ELAPSED_START_MS ? ` ${time}` : '';
    const source = width >= 420 && Array.from(command.source ?? '').length < 12 ? command.source : undefined;
    if (performance.now() - command.rotatedAt >= COMMAND_ROTATE_MS) {
      if (!this.bubbleHovered) {
        this.lastCaption.command = command.caption;
        command.caption = this.pickCaption('command');
      }
      command.rotatedAt = performance.now();
    }
    this.bubbleDetails = [command.source, command.detail, `耗时 ${time}`].filter(Boolean).join(' · ');
    const caption = shortCommandCaption(command.caption, compact ? 4 : 18);
    this.showBubble(source, caption, 'working', compact, suffix, true);
    const next = elapsed < COMMAND_ELAPSED_START_MS ? COMMAND_ELAPSED_START_MS - elapsed
      : COMMAND_ELAPSED_STEP_MS - elapsed % COMMAND_ELAPSED_STEP_MS;
    if (next < remaining) {
      this.scheduleTtlClear(next, () => {
        if (!this.privacyPaused && this.runningCommand === command) this.showRunningCommand(command);
      });
    } else {
      this.scheduleTtlClear(remaining);
    }
  }

  private clearCompletion(): void {
    this.completionTarget?.clearTaskCompletion?.();
    this.completionTarget = null;
  }

  private setTaskWorking(active: boolean, waiting = false): void {
    const target = active || waiting ? this.getTarget() : null;
    if (this.activityTarget !== target) {
      this.activityTarget?.setTaskWorking?.(false);
      this.activityTarget?.setTaskWaiting?.(false);
    }
    this.activityTarget = target;
    target?.setTaskWorking?.(active);
    target?.setTaskWaiting?.(waiting);
  }

  /** Transfer the current state without replaying events, resetting clocks or completing the task. */
  public refreshTarget(): void {
    if (this.privacyPaused) return;
    if (this.activityTarget && this.activityTarget !== this.getTarget()) {
      this.releaseAllVirtualKeys(this.activityTarget);
    }
    this.setTaskWorking(this.activeStatus === 'working', this.activeStatus === 'waiting');
  }

  private pickCaption(kind: CaptionKind): string {
    const choices = CAPTIONS[kind].filter(text => text !== this.lastCaption[kind]);
    const text = choices[Math.floor(Math.random() * choices.length)];
    this.lastCaption[kind] = text;
    return text;
  }

  private dispatchAction(
    action: string,
    target: AgentCompanionTarget | null,
    is3d: boolean,
  ): void {
    if (!target) return;
    switch (action.toLowerCase()) {
      case 'happy':
      case 'pet':
        if (target.triggerHappyDemo) {
          target.triggerHappyDemo(is3d ? 2.8 : 2800);
        } else {
          target.triggerCuriousDemo(is3d ? 2.4 : 2400);
        }
        break;
      case 'angry':
        target.triggerCrossDemo();
        break;
      case 'curious':
        target.triggerCuriousDemo(is3d ? 3.5 : 3500);
        break;
      case 'sleep':
        target.triggerSleepDemo();
        break;
      case 'wake':
        if (target.triggerWakeDemo) {
          target.triggerWakeDemo();
        } else {
          target.triggerCuriousDemo(is3d ? 1.5 : 1500);
        }
        break;
      case 'tail_pat':
        if (target.triggerTailPatDemo) {
          target.triggerTailPatDemo();
        } else {
          target.onKeyDown(0x0d, false);
          window.setTimeout(() => target.onKeyUp(0x0d), 140);
        }
        break;
    }
  }

  private playNoticeThrottled(kind: 'done' | 'waiting' | 'error'): void {
    const now = performance.now();
    if (now - this.lastSoundAt < 1200) return;
    this.lastSoundAt = now;
    catAudio.playAgentNotice(kind);
  }

  private startAutoTyping(): void {
    if (this.autoTyping) return;
    this.autoTyping = true;
    this.burstRemaining = 5 + Math.floor(Math.random() * 7);
    this.scheduleNextVirtualKey(40);
  }

  private stopAutoTyping(): void {
    this.autoTyping = false;
    if (this.typeTimer !== null) {
      window.clearTimeout(this.typeTimer);
      this.typeTimer = null;
    }
    this.releaseAllVirtualKeys();
  }

  private releaseAllVirtualKeys(previousTarget?: AgentCompanionTarget): void {
    for (const id of this.releaseTimers) {
      window.clearTimeout(id);
    }
    this.releaseTimers.clear();
    const target = previousTarget ?? this.getTarget();
    for (const vk of this.heldVirtualVks) {
      target?.onKeyUp(vk);
    }
    this.heldVirtualVks.clear();
  }

  private scheduleNextVirtualKey(delayMs: number): void {
    if (!this.autoTyping) return;
    if (this.typeTimer !== null) {
      window.clearTimeout(this.typeTimer);
    }
    this.typeTimer = window.setTimeout(() => {
      this.typeTimer = null;
      if (!this.autoTyping) return;

      const now = performance.now();
      const target = this.getTarget();
      if (this.privacyPaused || now < this.realUserInputUntil || target?.shouldPauseAutoTyping?.()) {
        this.releaseAllVirtualKeys();
        this.scheduleNextVirtualKey(260);
        return;
      }

      if (target) {
        const vk = CODING_VKS[Math.floor(Math.random() * CODING_VKS.length)];
        target.onKeyDown(vk, false);
        this.heldVirtualVks.add(vk);
        const holdMs = 55 + Math.floor(Math.random() * 55);
        const rid = window.setTimeout(() => {
          this.releaseTimers.delete(rid);
          if (this.heldVirtualVks.delete(vk)) {
            this.getTarget()?.onKeyUp(vk);
          }
        }, holdMs);
        this.releaseTimers.add(rid);
      }

      this.burstRemaining -= 1;
      if (this.burstRemaining <= 0) {
        this.burstRemaining = 5 + Math.floor(Math.random() * 8);
        this.scheduleNextVirtualKey(260 + Math.floor(Math.random() * 340));
      } else {
        this.scheduleNextVirtualKey(75 + Math.floor(Math.random() * 105));
      }
    }, delayMs);
  }

  private showBubble(
    source: string | undefined,
    text: string,
    tone: 'working' | 'thinking' | 'waiting' | 'done' | 'error' | 'tool-error' | 'info',
    omitIcon = false,
    suffix = '',
    reserveTimer = false,
  ): void {
    const el = this.bubbleEl;
    if (!el) return;
    const prefix = source && source !== 'AI' && source !== 'MCP' ? `${source} · ` : '';
    el.dataset.tone = tone;
    const caption = tone === 'working' ? text.replace(TRAILING_CAPTION_PUNCTUATION, '') + '…' : text;
    const label = el.ownerDocument.createElement('span');
    label.className = 'agent-bubble-label';
    label.textContent = caption;
    const children = [];
    if (!omitIcon) {
      const symbol = el.ownerDocument.createElement('span');
      symbol.className = 'agent-bubble-icon';
      // A CSS-sized status dot avoids platform emoji glyphs overhanging the message.
      symbol.textContent = '';
      children.push(symbol);
    }
    if (prefix && window.innerWidth >= 420) {
      const client = el.ownerDocument.createElement('span');
      client.className = 'agent-bubble-source';
      client.textContent = prefix;
      children.push(client);
    }
    children.push(label);
    if (suffix) {
      const elapsed = el.ownerDocument.createElement('span');
      elapsed.className = 'agent-bubble-elapsed';
      elapsed.textContent = suffix.trim();
      children.push(elapsed);
    }
    el.replaceChildren(...children);
    el.dataset.command = String(reserveTimer);
    el.dataset.details = this.bubbleDetails || `${prefix}${caption}${suffix}`;
    el.title = el.dataset.details;
    showPetNotification(el);
  }

  private hideBubble(): void {
    this.visibleTurn = null;
    if (!this.bubbleEl) return;
    this.bubbleEl.classList.add('hidden');
  }

  private clearTtlTimer(): void {
    if (this.ttlTimer !== null) {
      window.clearTimeout(this.ttlTimer);
      this.ttlTimer = null;
    }
  }

  private scheduleTtlClear(ms: number, next?: () => void): void {
    this.clearTtlTimer();
    this.ttlTimer = window.setTimeout(() => {
      this.ttlTimer = null;
      if (next) {
        next();
        return;
      }
      this.recoveryBubble = null;
      this.runningCommand = null;
      this.activeStatus = 'idle';
      this.setTaskWorking(false);
      this.stopAutoTyping();
      this.hideBubble();
    }, ms);
  }

  public getStatus(): AgentStatusKind {
    return this.activeStatus;
  }

  public dispose(): void {
    this.setTaskWorking(false);
    this.recentErrors.clear();
    this.turnTimings.clear();
    this.interruptedTurns.clear();
    this.runningCommand = null;
    this.clearCompletion();
    this.recoveryBubble = null;
    this.clearTtlTimer();
    this.stopAutoTyping();
    this.hideBubble();
  }
}
