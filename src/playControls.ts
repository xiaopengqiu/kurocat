import type {PetPlayTarget,PlayAction} from './petPlay';
import {t} from './i18n';

export class PlayControls {
  private readonly hit = document.createElement('button');
  private readonly stop = document.createElement('button');
  private manual = false;
  private key = '';
  constructor(private readonly target:()=>PetPlayTarget, private readonly interactive:()=>boolean,
    private readonly bounds:(rects:number[][])=>void, private readonly started:()=>void,
    private readonly beforePlay:()=>void, private readonly syncLife:()=>number[][]) {
    this.hit.className='pet-play-hit';this.stop.className='pet-play-stop';
    this.hit.type=this.stop.type='button';this.hit.hidden=this.stop.hidden=true;
    this.hit.addEventListener('click',event=>{event.stopPropagation();this.start('toy')});
    this.stop.addEventListener('click',event=>{event.stopPropagation();this.target().stopPetPlay();this.manual=false;this.sync()});
    document.body.append(this.hit,this.stop);
    document.querySelectorAll<HTMLButtonElement>('[data-play-action]').forEach(button=>button.addEventListener('click',()=>this.start(button.dataset.playAction as PlayAction)));
    window.setInterval(()=>this.sync(),100);
  }
  start(action:PlayAction):void { this.beforePlay();this.manual=true;this.target().startPetPlay(action);this.sync();this.started(); }
  sync():void {
    const regions=this.syncLife();
    const state=this.target().getPetPlayState();
    if(!state.active)this.manual=false;
    this.hit.hidden=!state.toy||!this.interactive();
    this.hit.setAttribute('aria-label',t('menu.play_ball_action'));
    this.stop.textContent=t('menu.play_stop');this.stop.hidden=!(state.active&&this.manual);
    if(state.toy){
      const size=Math.max(24,Math.round(state.toy.radius*2));
      Object.assign(this.hit.style,{left:Math.round(state.toy.x-size/2)+'px',top:Math.round(state.toy.y-size/2)+'px',width:size+'px',height:size+'px'});
    }
    const rects=[this.hit,this.stop,...document.querySelectorAll<HTMLElement>('.life-exit,.life-gift')].filter(el=>!el.hidden).map(el=>{
      const r=el.getBoundingClientRect();return [Math.round(r.left)/innerWidth,Math.round(r.top)/innerHeight,Math.round(r.right)/innerWidth,Math.round(r.bottom)/innerHeight];
    });
    rects.push(...regions);
    const key=JSON.stringify(rects);if(key!==this.key){this.key=key;this.bounds(rects)}
  }
}
