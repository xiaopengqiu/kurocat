import type { LifeAction } from './catLife';
import { t } from './i18n';
import { loadKnittingPersisted, KNITTING_STORAGE_KEY } from './knittingState';

export type DeskAction = LifeAction | 'fish' | 'cafe' | 'tank' | 'visit' | 'hat' | 'scarf' | 'stop';
export function bindLifeMenu(run: (action: DeskAction) => void) {
  const groups = [
    ['treat','wand','call','chin','nose','tailPoke'],
    ['groom','knead','doze','yawn','knit','hat','scarf'],
    ['fish','cafe','tank','visit'],
  ] as const;
  const host = document.querySelector('.play-settings')!;
  groups.forEach((group, i) => {
    const title = document.createElement('span');
    title.className = 'menu-scale-label';
    title.dataset.i18n = 'life.group'+i;
    title.textContent = t(title.dataset.i18n);
    const grid = document.createElement('div');
    grid.className = 'kb-pills life-grid';
    for (const action of group) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'kb-pill';
      button.dataset.life = action;
      button.dataset.i18n = 'life.' + action;
      button.textContent = t(button.dataset.i18n);
      button.onclick = () => run(action);
      grid.append(button);
    }
    host.append(title, grid);
  });
  const hint = document.createElement('span');
  hint.className = 'holiday-hint';
  hint.dataset.i18n = 'life.hint';
  hint.textContent = t('life.hint');
  host.append(hint);
  const sync = () => {
    const k = loadKnittingPersisted();
    for (const key of ['hat','scarf']) {
      const button = host.querySelector<HTMLButtonElement>('[data-life="'+key+'"]')!;
      button.hidden = !(key === 'hat' ? k.santaHatUnlocked : k.christmasScarfUnlocked);
      button.classList.toggle('active',key === 'hat' ? k.wearSantaHat : k.wearChristmasScarf);
    }
  };
  window.addEventListener('storage', event => { if (event.key === KNITTING_STORAGE_KEY) sync(); });
  window.addEventListener('life-knit', sync);
  sync();
}
