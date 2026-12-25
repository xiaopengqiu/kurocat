export const HOLIDAY_THEMES = ['christmas', 'lunar-new-year', 'lantern-festival', 'dragon-boat', 'mid-autumn', 'halloween'] as const;
export type HolidayTheme = 'none' | typeof HOLIDAY_THEMES[number];
export const isHolidayTheme = (value: string | undefined): value is typeof HOLIDAY_THEMES[number] =>
  HOLIDAY_THEMES.some(theme => theme === value);
export type HolidayMode = 'auto' | 'off' | Exclude<HolidayTheme, 'none'>;
export type HolidayEffects = 'off' | 'light' | 'full';
export interface HolidayPreferences {
  holidayMode?: HolidayMode;
  holidayEffects?: HolidayEffects;
}
export interface HolidayFrame {
  hat?: boolean;
  scarf?: boolean;
  theme: HolidayTheme;
  effects: HolidayEffects;
  reveal: number;
  burst: number;
  age: number;
  sway: number;
  gesture: number;
}

const newYears = new Map<number, number | null>();
const dayNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;

/** Calendar days, not elapsed milliseconds: DST must not move the holiday window. */
function lunarNewYear(year: number): number | null {
  if (newYears.has(year)) return newYears.get(year)!;
  let found: number | null = null;
  try {
    const calendar = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric' });
    if (calendar.resolvedOptions().calendar === 'chinese') {
      for (let offset = 0; offset < 50; offset++) {
        const d = new Date(year, 0, 15 + offset, 12);
        const parts = calendar.formatToParts(d);
        if (parts.find(p => p.type === 'month')?.value === '1' && parts.find(p => p.type === 'day')?.value === '1') {
          found = dayNumber(d);
          break;
        }
      }
    }
  } catch { /* Older WebViews can still use manual outfits. */ }
  newYears.set(year, found);
  return found;
}

export function resolveHoliday(mode: string | undefined, date = new Date()): HolidayTheme {
  if (mode === 'off') return 'none';
  if (isHolidayTheme(mode)) return mode;
  if (date.getMonth() === 11 && date.getDate() >= 18 && date.getDate() <= 26) return 'christmas';
  if (date.getMonth() === 9 && date.getDate() >= 29) return 'halloween';
  if (date.getMonth() <= 1) {
    const start = lunarNewYear(date.getFullYear());
    const day = dayNumber(date);
    if (start !== null && day >= start - 1 && day <= start + 6) return 'lunar-new-year';
  }
  try {
    const calendar = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric' });
    if (calendar.resolvedOptions().calendar === 'chinese') {
      const parts = calendar.formatToParts(date);
      // Match the exact month text: e.g. "5bis" is a leap month, not the festival month.
      const month = parts.find(p => p.type === 'month')?.value;
      const day = Number(parts.find(p => p.type === 'day')?.value);
      if (month === '1' && day >= 14 && day <= 16) return 'lantern-festival';
      if (month === '5' && day >= 4 && day <= 6) return 'dragon-boat';
      if (month === '8' && day >= 14 && day <= 16) return 'mid-autumn';
    }
  } catch { /* Keep manual outfits available on older WebViews, as with Lunar New Year. */ }
  return 'none';
}

/** Head-local clearance includes the accessory, so speech pills never sit on the hat. */
export function holidayHeadClearance(theme: HolidayTheme, headphones: boolean): number {
  if (headphones) return 0;
  return theme === 'halloween' ? 96 : theme === 'christmas' ? 100 : theme === 'mid-autumn' ? 74 : 0;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
export class HolidayRuntime {
  private preferences: HolidayPreferences = {};
  private previewTheme: HolidayTheme = 'none';
  private previewUntil = -Infinity;
  private revealAt = -Infinity;
  private burstAt = -Infinity;
  private interacted = false;
  private lastInteraction = -Infinity;
  private gestureAt = -Infinity;
  private seen = new Map<HolidayTheme, number>();
  private calendarDay = NaN;
  private currentTheme: HolidayTheme = 'none';
  private cacheMode: string | undefined = '';
  constructor(private storage?: StorageLike) {}

  configure(preferences: HolidayPreferences): void {
    if (preferences.holidayMode !== this.preferences.holidayMode) { this.previewUntil = this.gestureAt = -Infinity; }
    this.preferences = { holidayMode: preferences.holidayMode, holidayEffects: preferences.holidayEffects };
  }

  preview(theme: HolidayTheme, now = performance.now()): void {
    if (theme === 'none') return;
    this.previewTheme = theme;
    this.previewUntil = now + 10000;
    this.revealAt = this.burstAt = this.gestureAt = now;
  }

  interact(now = performance.now()): void {
    if (this.preferences.holidayEffects === 'off' || now - this.lastInteraction < 20000) return;
    if (now >= this.previewUntil && this.currentTheme === 'none') return;
    this.lastInteraction = this.burstAt = this.gestureAt = now;
  }

  frame(now: number, date = new Date(), context: { interacting?: boolean; quiet?: boolean; reducedMotion?: boolean } = {}): HolidayFrame {
    const day = dayNumber(date);
    if (day !== this.calendarDay || this.cacheMode !== this.preferences.holidayMode) {
      this.currentTheme = resolveHoliday(this.preferences.holidayMode, date);
      this.calendarDay = day;
      this.cacheMode = this.preferences.holidayMode;
    }
    const preview = now < this.previewUntil;
    const theme = preview ? this.previewTheme : this.currentTheme;
    const effects = this.preferences.holidayEffects === 'off' || this.preferences.holidayEffects === 'full'
      ? this.preferences.holidayEffects : 'light';
    const quiet = context.quiet || context.reducedMotion || effects === 'off';
    if (theme !== 'none' && !preview) {
      const key = `kurocat-holiday-${theme}`;
      if (this.seen.get(theme) !== day) {
        let alreadyShown = false;
        try { alreadyShown = this.storage?.getItem(key) === String(day); } catch { /* optional persistence */ }
        this.seen.set(theme, day);
        if (!alreadyShown) {
          this.revealAt = this.burstAt = now;
          try { this.storage?.setItem(key, String(day)); } catch { /* retain in-memory guard */ }
        }
      }
    }
    if (context.interacting && !this.interacted && now - this.lastInteraction >= 20000 && theme !== 'none' && !quiet) {
      this.interact(now);
    }
    this.interacted = Boolean(context.interacting);
    const age = Math.min(60, Math.max(0, now - this.burstAt) / 1000);
    const duration = effects === 'full' ? 6 : 3.5;
    const burst = theme === 'none' || quiet || age >= duration ? 0 : Math.min(1, age * 3) * Math.min(1, (duration - age) * 1.5);
    const u = Math.min(1, Math.max(0, (now - this.revealAt) / 900));
    const gestureAge = now - this.gestureAt;
    const gesture = quiet || theme === 'none' || gestureAge < 0 || gestureAge >= 2200 ? 0 : Math.sin(Math.PI * gestureAge / 2200);
    return { theme, effects, gesture, reveal: quiet ? 1 : 1 - (1 - u) ** 3, burst, age,
      sway: quiet ? 0 : Math.sin(age * 5) * Math.exp(-age * 0.9) * 0.2 };
  }
}

function localStorageOrUndefined(): Storage | undefined {
  try { return globalThis.localStorage; } catch { return undefined; }
}
// Shared by 2D and 3D, so changing renderer never replays the daily introduction.
export const holidayRuntime = new HolidayRuntime(localStorageOrUndefined());
export const holidayReducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
