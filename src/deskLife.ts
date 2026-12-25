import { getDefaultCatTagName } from './catNameTag';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { KuroCatEngine } from './catEngine';
import type { KuroCatEngine3D } from './catEngine3d';
import { touchAt, type Touch, type Point } from './catLife';
import type { DeskAction } from './lifeMenu';
import type { Scene } from './deskScenes';
import { saveKnittingPersisted } from './knittingState';
import { TREAT_FLAVOR_LIST, TREAT_FLAVORS, type TreatFlavor } from './treatTypes';
import { consumeFishingTreatOnSnapshot, getFishingTreatStock, loadFishingSnapshot, saveFishingSnapshot } from './fishingTypes';
import { t, getActiveLocale } from './i18n';
import type { CatSkinConfig } from './catSkins';
import './deskLife.css';

interface Options {
  flat: KuroCatEngine;
  spatial(): KuroCatEngine3D | null;
  cats(): CatSkinConfig[];
  breed(): string;
  privacy(): boolean;
  allowed(): boolean;
  prepare(): void;
}
const free = (flavor: TreatFlavor) => flavor === 'tuna' || flavor === 'bonito';
const gifts = ['🍂','🐟','🍬','⭐','🍀'];

export class DeskLife {
  private scene?: Scene;
  private mode?: DeskAction;
  private revision = 0;
  private lastTarget?: KuroCatEngine | KuroCatEngine3D;
  private lastBreed = '';
  private readonly root = document.createElement('div');
  private readonly hud = document.createElement('div');
  private readonly exit = document.createElement('button');
  private readonly gift = document.createElement('button');
  private readonly effect = document.createElement('div');
  private readonly message = document.createElement('div');
  private readonly tag = document.createElement('div');
  private readonly tube = document.createElement('div');
  private readonly flavors = document.createElement('div');
  private readonly feather = document.createElement('div');
  private point?: Point;
  private pressed = false;
  private timer = 0;
  private focusedSince = 0;
  private lastKey = 0;
  private daily = '';
  private frame = 0;

  constructor(private readonly opts: Options) {
    this.root.id = 'life-stage';
    this.hud.id = 'life-controls';
    this.exit.className = 'life-exit';
    this.exit.onclick = () => this.stop();
    this.effect.className = 'life-fx';
    this.message.className = 'life-toast';
    this.gift.className = 'life-gift';
    this.gift.title = t('life.take');
    this.gift.onclick = () => {
      const history: string[] = JSON.parse(localStorage.getItem('kuro-gifts') || '[]');
      history.push(this.gift.textContent!);
      localStorage.setItem('kuro-gifts', JSON.stringify(history));
      localStorage.removeItem('kuro-gift-pending');
      this.gift.hidden = true;
      void this.start('call');
      this.notify(t('life.gifts') + ' ' + history.length);
    };
    this.tag.className = 'life-tag';
    this.tube.className = 'life-tube';
    this.tube.innerHTML = '<i></i><b>🐟</b><span></span>';
    this.flavors.className = 'life-flavors';
    this.feather.className = 'life-feather';
    this.feather.textContent = '🪶';
    for (const el of [this.exit,this.gift,this.message,this.effect,this.tag,this.tube,this.flavors,this.feather]) {
      el.hidden = true;
      this.hud.append(el);
    }
    document.body.append(this.root, this.hud);
    window.addEventListener('pointermove', e => {
      if (this.mode === 'treat') this.move(e);
    });
    window.addEventListener('pointerdown', e => {
      if (this.mode !== 'treat' || e.button !== 0 || (e.target as Element).closest('button, .context-menu')) return;
      this.pressed = true;
      this.move(e);
    }, true);
    const release = () => { this.pressed = false; };
    window.addEventListener('pointerup',release);
    window.addEventListener('pointercancel',release);
    window.addEventListener('blur', release);
    window.addEventListener('pagehide', () => this.stop());
    window.addEventListener('keydown', e => { if (e.key === 'Escape') this.stop(); });
  }

  get target() { return this.opts.spatial() ?? this.opts.flat; }
  get occupied() { return !!this.mode; }
  // The native body hit ellipse omits the tail. Only capture its actual path.
  tailBounds(): number[][] {
    if (!this.opts.allowed() || this.occupied || this.opts.breed() === 'dafeiyu') return [];
    const { tail, radius } = this.target.features();
    const r = radius*.2;
    return tail.map(({x,y}) => [
      Math.floor((x-r)/5)*5/innerWidth, Math.floor((y-r)/5)*5/innerHeight,
      Math.ceil((x+r)/5)*5/innerWidth, Math.ceil((y+r)/5)*5/innerHeight,
    ]);
  }
  get fullWindow() { return this.occupied && this.mode !== 'wand' && this.mode !== 'knit'; }

  sync() {
    const breed = this.opts.breed(), target = this.target;
    if (target !== this.lastTarget || breed !== this.lastBreed) {
      if (this.mode) this.stop();
      this.lastTarget?.life.stop();
      this.lastBreed = breed;
      this.lastTarget = target;
      target.life.select(breed);
      target.life.onAnnoyed = () => target.triggerCrossDemo();
      target.life.onUnlock = item => {
        if (this.mode === 'knit') this.mode = undefined;
        this.notify('✨ ' + t('life.' + item));
        window.dispatchEvent(new Event('life-knit'));
      };
      target.life.onFed = flavor => {
        if (!free(flavor)) {
          const snap = loadFishingSnapshot();
          consumeFishingTreatOnSnapshot(snap, flavor);
          snap.luckyCastsLeft = 3;
          saveFishingSnapshot(snap);
          this.notify(t('fishing.toast_lucky_buff', { count: 3 }));
        }
      };
    }
    const pending = localStorage.getItem('kuro-gift-pending');
    this.gift.hidden = !pending || !this.opts.allowed() || this.occupied;
    this.gift.textContent = pending;
    if (!this.opts.allowed()) return;
    if (this.mode && !target.life.active && ['knit','treat'].includes(this.mode)) this.stop();
    if (target.life.action === 'knit') {
      this.exit.hidden = false;
      this.exit.textContent = t(target.life.scarf ? 'life.scarf' : 'life.hat') + ' ' + Math.floor(target.life.progress*100) + '% ×';
    } else if (!this.mode) this.exit.hidden = true;
    if (!this.frame && target.life.active) this.draw();
  }

  private notify(text: string) {
    this.message.hidden = false;
    this.message.textContent = text;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.message.hidden = true; }, 2800);
  }

  typing(now: number) {
    this.target.life.interruptIdle();
    this.scene?.typing?.();
    if (!this.opts.allowed() || this.occupied) return;
    if (!this.lastKey || now-this.lastKey > 300000) this.focusedSince = now;
    this.lastKey = now;
    if (now-this.focusedSince < 3000000) return;
    const today = new Date().toDateString();
    if (this.daily === today || localStorage.getItem('kuro-gift-day') === today || !this.gift.hidden) return;
    this.daily = today;
    localStorage.setItem('kuro-gift-day',today);
    localStorage.setItem('kuro-gift-pending', gifts[Math.floor(Math.random()*gifts.length)]);
    this.sync();
  }

  zone(x: number, y: number): Touch | null {
    if (!this.opts.allowed() || this.occupied || this.opts.breed() === 'dafeiyu') return null;
    return touchAt(this.target.features(),x,y);
  }

  stop() {
    ++this.revision;
    this.mode = undefined;
    const scene = this.scene;
    this.scene = undefined;
    scene?.dispose();
    this.root.replaceChildren();
    this.target.life.stop();
    this.exit.hidden = this.tube.hidden = this.flavors.hidden = this.feather.hidden = this.effect.hidden = this.tag.hidden = true;
    this.pressed = false;
    this.point = undefined;
    this.hud.classList.remove('feeding');
    this.message.hidden = true;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  async start(action: DeskAction, flavor?: TreatFlavor) {
    this.stop();
    if (action === 'stop' || !this.opts.allowed()) return;
    if (this.opts.breed() === 'dafeiyu') { this.notify(t('menu.holiday_cats_only')); return; }
    this.opts.prepare();
    this.sync();
    const rev = this.revision;
    const target = this.target, life = target.life;
    const spatial = this.opts.spatial();
    target.stopPetPlay();
    target.triggerWakeDemo();
    if (action === 'hat' || action === 'scarf') {
      const k = life.knitting;
      if (action === 'hat') k.wearSantaHat = !k.wearSantaHat;
      else k.wearChristmasScarf = !k.wearChristmasScarf;
      saveKnittingPersisted(k);
      window.dispatchEvent(new Event('life-knit'));
      return;
    }
    if (action === 'cafe' && !spatial) { this.notify(t('life.only3d')); return; }
    const close = () => this.stop();
    if (action === 'fish' || action === 'cafe' || action === 'tank') {
      this.mode = action;
      const { prepareScene } = await import('./deskScenes');
      const mount = await prepareScene(action, this.root, {
        engine: this.opts.flat, spatial, close, privacy: this.opts.privacy,
        drag: () => void getCurrentWindow().startDragging(),
        feed: f => void this.start('treat', f), aquarium: () => void this.start('tank'),
        notify: text => this.notify(text),
      });
      if (rev === this.revision) this.scene = mount();
      return;
    }
    if (action === 'visit') {
      this.mode = action;
      const { visit } = await import('./visit/friendDesk');
      if (rev === this.revision) this.scene = visit(this.root, target, this.opts.breed(), this.opts.cats(), close);
      return;
    }
    if (action === 'call') {
      const cat = this.opts.cats().find(c => c.id === this.opts.breed());
      const name = getDefaultCatTagName(this.opts.breed(), cat?.name, cat?.builtin, getActiveLocale());
      this.tag.textContent = name;
      this.notify('♡  ' + name + '！');
      target.triggerCuriousDemo();
    }
    life.start(action,performance.now());
    if (action === 'knit' || action === 'wand' || action === 'treat') {
      this.mode = action;
      this.exit.hidden = false;
      this.exit.textContent = t('menu.play_stop') + ' ×';
    }
    if (action === 'treat') {
      this.hud.classList.add('feeding');
      this.flavors.hidden = this.tube.hidden = false;
      this.chooseFlavor(flavor ?? life.favorite ?? 'tuna');
      this.notify(t('life.squeeze'));
    }
    if (action === 'wand') {
      const { TeaserWandController } = await import('./teaserWandController');
      if (rev !== this.revision) return;
      const wand = new TeaserWandController({
        onVisualsUpdate: pose => { life.wand = pose; },
        onFeather: (x,y) => {
          this.feather.hidden = false;
          this.feather.style.transform = 'translate('+x+'px,'+y+'px)';
        },
        onAutoExit: reason => {
          if (rev !== this.revision) return;
          this.stop();
          if (reason === 'rage_quit') target.triggerCrossDemo();
        },
      });
      this.scene = { dispose: () => wand.stop() };
      this.notify(t('life.wiggle'));
      await wand.start();
    }
    this.sync();
  }

  private chooseFlavor(flavor: TreatFlavor) {
    const life = this.target.life;
    const stock = loadFishingSnapshot();
    const available = (id: TreatFlavor) => free(id) || getFishingTreatStock(stock, id)>0;
    life.flavor = available(flavor) ? flavor : 'tuna';
    life.remaining = 1;
    const selected = TREAT_FLAVORS[life.flavor];
    this.tube.style.setProperty('--pouch', selected.tubePrimary);
    this.tube.querySelector('b')!.textContent = selected.icon;
    this.flavors.replaceChildren();
    for (const item of TREAT_FLAVOR_LIST) {
      const button = document.createElement('button');
      button.disabled = !available(item.id);
      button.classList.toggle('selected',item.id === life.flavor);
      button.textContent = (item.id === life.favorite ? '♥' : item.icon) +
        (getActiveLocale().startsWith('zh') ? item.shortName : item.labelEn) +
        (free(item.id) ? '' : ' '+getFishingTreatStock(stock,item.id));
      button.onclick = () => this.chooseFlavor(item.id);
      this.flavors.append(button);
    }
  }

  private move(e: PointerEvent) {
    this.point = {x:e.clientX,y:e.clientY};
  }

  private draw = () => {
    const target = this.target, life = target.life;
    this.frame = 0;
    if (!life.active) { this.effect.hidden = this.tag.hidden = true; return; }
    const pose = life.pose(performance.now());
    this.tag.hidden = !pose.call;
    const glyph = pose.heart ? '♥' : pose.sneeze ? '💦' : pose.tail > 0 ? '💢' : pose.a === 'doze' ? 'Z' : '';
    this.effect.hidden = !glyph;
    if (this.mode !== 'treat' && !glyph) return;
    const { mouth, radius } = target.features();
    if (pose.call) {
      this.tag.style.transform = 'translate('+mouth.x+'px,'+(mouth.y + radius*.42)+'px) translateX(-50%) scale('+radius/71+')';
      this.tag.style.opacity = String(pose.call);
    }
    if (this.mode === 'treat') {
      const point = this.point ?? {x:mouth.x+radius,y:mouth.y+radius*.55};
      life.feed((point.x-mouth.x)/radius,(point.y-mouth.y)/radius,this.pressed);
      this.tube.hidden = this.flavors.hidden = !life.remaining;
      const p = pose.lick ? mouth : point;
      this.tube.style.transform = 'translate('+p.x+'px,'+(p.y+6)+'px) rotate(-32deg) scale('+radius/70+')';
      this.tube.style.setProperty('--amount',life.remaining.toString());
    }
    if (glyph) {
      this.effect.textContent = glyph;
      const u = pose.phase % 1;
      this.effect.style.transform = 'translate('+(mouth.x+radius*.7)+'px,'+(mouth.y-radius*(.5+u))+ 'px)';
      this.effect.style.opacity = String(Math.sin(u*Math.PI));
    }
    this.frame = requestAnimationFrame(this.draw);
  };
}
