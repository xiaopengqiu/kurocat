import { resolveHoliday, type HolidayPreferences, type HolidayTheme } from './holiday';
import { t } from './i18n';

export function syncHolidayControls(settings: HolidayPreferences & { catBreed?: string }): void {
  const mode = document.querySelector<HTMLSelectElement>('#holiday-mode');
  const effects = document.querySelector<HTMLSelectElement>('#holiday-effects');
  if (mode) mode.value = settings.holidayMode || 'auto';
  if (effects) effects.value = settings.holidayEffects || 'light';
  const status = document.querySelector<HTMLElement>('#holiday-status');
  if (status) status.textContent = settings.catBreed === 'dafeiyu'
    ? t('menu.holiday_cats_only')
    : t('menu.holiday_current', { theme: t(`menu.holiday_${resolveHoliday(settings.holidayMode)}`) });
  document.querySelectorAll<HTMLButtonElement>('[data-holiday-preview]').forEach(button => {
    button.disabled = settings.catBreed === 'dafeiyu';
  });
}

export function bindHolidayControls(update: (patch: HolidayPreferences) => Promise<void>, preview: (theme: HolidayTheme) => void): void {
  document.querySelector<HTMLSelectElement>('#holiday-mode')?.addEventListener('change', event => {
    const mode = (event.target as HTMLSelectElement).value;
    if (mode === 'auto' || mode === 'off' || mode === 'christmas' || mode === 'lunar-new-year') void update({ holidayMode: mode });
  });
  document.querySelector<HTMLSelectElement>('#holiday-effects')?.addEventListener('change', event => {
    const effects = (event.target as HTMLSelectElement).value;
    if (effects === 'off' || effects === 'light' || effects === 'full') void update({ holidayEffects: effects });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-holiday-preview]').forEach(button => {
    button.addEventListener('click', () => {
      const theme = button.dataset.holidayPreview;
      if (theme === 'christmas' || theme === 'lunar-new-year') preview(theme);
    });
  });
}
