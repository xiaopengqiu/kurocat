import type { KuroCatEngine } from './catEngine';
import type { KuroCatEngine3D } from './catEngine3d';
import { loadFishingSnapshot, saveFishingSnapshot, type DesktopFishingCallbacks,
  type DesktopFishingLike, type FishingTreatFlavor } from './fishingTypes';
import { addCaughtFishToAquarium, calcAquariumTreatYield, loadAquariumState, saveAquariumState,
  AQUARIUM_SPECIES_MAP } from './aquariumTypes';
import { getActiveLocale, t } from './i18n';
import './sceneStyles.css';

export type Scene = { dispose(): void; typing?(): void };
type Host = {
  engine: KuroCatEngine;
  spatial: KuroCatEngine3D | null;
  close(): void;
  drag(): void;
  feed(flavor: FishingTreatFlavor): void;
  aquarium(): void;
  privacy(): boolean;
  notify(text: string): void;
};

export function mountAquarium(root: HTMLElement, close: () => void, Engine: typeof import('./aquariumEngine').IllustratedAquariumEngine): Scene {
  const state = loadAquariumState();
  const tank = document.createElement('section');
  tank.className = 'life-tank';
  tank.innerHTML = '<canvas></canvas><div><span></span><button type="button"></button><button type="button">×</button></div>';
  root.append(tank);
  const info = tank.querySelector('span')!;
  const [labels, exit] = tank.querySelectorAll('button');
  exit.onclick = close;
  exit.title = t('menu.play_stop');
  labels.textContent = t('life.labels');
  const engine = new Engine({
    canvas: tank.querySelector('canvas')!, locale: getActiveLocale,
    onFishClicked: fish => {
      const spec = AQUARIUM_SPECIES_MAP[fish.speciesId];
      info.textContent = (getActiveLocale().startsWith('zh') ? spec.nameZh : spec.nameEn) + ' · ' + fish.cm.toFixed(1) + ' cm';
      engine.pokeSpecies(fish.speciesId);
    },
  });
  labels.onclick = () => {
    state.showLabels = !state.showLabels;
    engine.setShowLabels(state.showLabels);
    saveAquariumState(state);
  };
  engine.setShowLabels(state.showLabels);
  engine.syncFishList(state.tankFish);
  engine.setVisible(true);
  info.textContent = state.tankFish.length ? '🐠 ' + state.tankFish.length + ' / ' + state.maxSlots : t('life.empty');
  return { dispose() { engine.dispose(); tank.remove(); } };
}

export async function prepareScene(mode: 'cafe' | 'fish' | 'tank', root: HTMLElement, host: Host): Promise<() => Scene> {
  const { spatial, engine, close } = host;
  if (mode === 'tank') {
    const { IllustratedAquariumEngine } = await import('./aquariumEngine');
    return () => mountAquarium(root, close, IllustratedAquariumEngine);
  }
  const hud = document.createElement('canvas');
  const bar = document.createElement('div');
  const panel = document.createElement('div');
  const prefix = mode === 'cafe' ? 'cafe' : 'fishing';
  hud.className = hud.id = prefix + '-hud-canvas';
  bar.className = bar.id = prefix + '-top-bar';
  panel.id = mode === 'cafe' ? 'cafe-latte-studio' : 'fishing-crown-choice';
  panel.className = panel.id + ' hidden';
  const common = {
    onExitRequested: close, onDragWindowRequested: host.drag, isPrivacyActive: host.privacy,
  };
  if (mode === 'cafe') {
    const { DesktopCafeController } = await import('./catCafeDesktop');
    return () => {
      root.append(hud, bar, panel);
      const cafe = new DesktopCafeController(spatial!, hud, bar, common);
      cafe.start();
      return { dispose: () => cafe.dispose(), typing: () => cafe.onTypingActivity() };
    };
  }
  const Fishing3D = spatial && (await import('./fishingDesktop')).DesktopFishingController;
  const Fishing2D = !spatial && (await import('./fishingDesktop2d')).DesktopFishingController2D;
  return () => {
    root.append(hud, bar, panel);
    let game: DesktopFishingLike;
    const callbacks: DesktopFishingCallbacks = {
      ...common,
      onStartTreatFeeding: host.feed,
      onSnapshotChange: saveFishingSnapshot,
      onToggleAquariumRequested: host.aquarium,
      getAquariumPillState() {
        const { tankFish, maxSlots } = loadAquariumState();
        return { enabled: true, count: tankFish.length, maxSlots,
          duplicateCount: tankFish.reduce((count, f) => count + f.extraCount, 0) };
      },
      onLiveFishCaught(event) {
        const result = addCaughtFishToAquarium(loadAquariumState(), event);
        if (result.wasDuplicate || result.tankFullRejected) {
          if (result.wasDuplicate && result.upgradedRecord) {
            result.entry!.extraCount--;
            saveAquariumState(result.nextState);
          }
          const snap = game.getSnapshot();
          const { flavor, count } = calcAquariumTreatYield(event.speciesId, event.quality);
          snap.treatBag[flavor] += count;
          game.applySnapshotFromStore(snap);
          saveFishingSnapshot(snap);
          host.notify(t('life.converted') + ' × ' + count);
        } else {
          saveAquariumState(result.nextState);
          game.refreshAquariumBadge?.();
          host.notify(t('life.caught'));
        }
      },
    };
    const snapshot = loadFishingSnapshot();
    if (Fishing3D && spatial) {
      const boat = new Fishing3D(spatial, hud, bar, panel, snapshot, callbacks);
      spatial.setExternalRenderHook(dt => boat.stepFrame(dt));
      game = boat;
    } else {
      const Boat = Fishing2D as typeof import('./fishingDesktop2d').DesktopFishingController2D;
      game = new Boat(engine, hud, bar, panel, snapshot, callbacks);
    }
    game.start();
    let playMode = snapshot.playMode;
    const toggle = document.createElement('button');
    toggle.className = 'life-fishing-mode';
    toggle.textContent = t('life.' + playMode);
    toggle.onclick = () => {
      playMode = playMode === 'manual' ? 'companion' : 'manual';
      game.setPlayMode(playMode);
      toggle.textContent = t('life.' + playMode);
    };
    root.append(toggle);
    return { dispose() {
      spatial?.setExternalRenderHook(null);
      game.dispose();
    }};
  };
}
