import { KuroVisitClient } from './visitClient';
import { getOrCreateVisitToken, getOrCreateVisitUid, normalizeUidInput, saveVisitUid, UID_PATTERN } from './visitTypes';
import { KuroCatEngine } from '../catEngine';
import type { CatSkinConfig } from '../catSkins';
import { KuroCatEngine3D } from '../catEngine3d';
import { t } from '../i18n';

export function visit(root: HTMLElement, host: KuroCatEngine | KuroCatEngine3D, breed: string,
  cats: CatSkinConfig[], close: () => void) {
  const pane = document.createElement('section');
  pane.className = 'life-visit';
  pane.innerHTML = `<header><strong></strong><button data-exit>×</button></header>
    <div class="life-invite"><input readonly aria-label="UID"><form><input required maxlength="20" placeholder="KC-…" aria-label="Friend UID">
    <button type="submit"></button></form><div hidden><button data-accept></button><button data-decline></button></div></div>
    <div class="life-guest" hidden></div>
    <footer hidden><button data-pat></button><button data-yarn></button><button data-leave></button></footer>
    <span class="life-yarn" hidden>🧶</span>`;
  root.append(pane);
  const q = <T extends HTMLElement = HTMLElement>(selector: string) => pane.querySelector<T>(selector)!;
  const status = q('strong'), form = q<HTMLFormElement>('form'), invite = q('.life-invite');
  const own = q<HTMLInputElement>('input[readonly]'), target = q<HTMLInputElement>('form input');
  const reply = q('.life-invite div'), guest = q('.life-guest'), ball = q('.life-yarn');
  let peer: KuroCatEngine | KuroCatEngine3D | undefined;
  const resize = () => peer?.resize();
  window.addEventListener('resize', resize);
  let knock = '';
  let bouncing = 0;
  own.value = getOrCreateVisitUid();
  own.onclick = () => own.select();
  const end = () => {
    clearTimeout(bouncing);
    peer?.dispose();
    peer = undefined;
    guest.replaceChildren();
    document.body.classList.remove('life-duo');
    guest.hidden = ball.hidden = q('footer').hidden = reply.hidden = true;
    invite.hidden = false;
    status.textContent = t('life.online');
  };
  function volley(fromPeer: boolean) {
    if (!peer) return;
    const sender = fromPeer ? peer : host;
    const receiver = fromPeer ? host : peer;
    ball.hidden = false;
    ball.style.animation = 'none';
    void ball.offsetWidth;
    ball.style.animation = 'yarn-toss .92s ease-in-out ' + (fromPeer ? 'reverse' : 'normal');
    sender.highFive(fromPeer ? 'left' : 'right');
    clearTimeout(bouncing);
    bouncing = window.setTimeout(() => {
      receiver.highFive(fromPeer ? 'right' : 'left');
      ball.hidden = true;
    }, 890);
  }
  const client = new KuroVisitClient({
    uid: own.value, token: getOrCreateVisitToken(), nick: 'KuroCat',
    breed, doorPolicy: 'all',
    callbacks: {
      onUidAssigned(uid) { own.value = saveVisitUid(uid); },
      onStatusChange(state) {
        if (state !== 'online') end();
        if (!peer) status.textContent = t('life.' + state);
        q<HTMLButtonElement>('form button').disabled = state !== 'online';
      },
      onIncomingKnock(request) {
        if (peer) return;
        knock = request.fromUid;
        status.textContent = request.fromNick + ' · ' + knock;
        reply.hidden = false;
      },
      onKnockSent() { status.textContent = t('life.waiting'); },
      onKnockCancelled() { reply.hidden = true; status.textContent = t('life.online'); },
      onKnockDeclined() { status.textContent = t('life.declined'); },
      onRoomJoined(room) {
        end();
        invite.hidden = true;
        guest.hidden = q('footer').hidden = false;
        document.body.classList.add('life-duo');
        status.textContent = room.peer.nick + ' · ' + room.peer.uid;
        const canvas = document.createElement('canvas');
        guest.append(canvas);
        const skin = cats.find(cat => cat.id === room.peer.breed && cat.builtin);
        if (host instanceof KuroCatEngine3D) {
          const model = new KuroCatEngine3D(canvas, { embedded: true });
          model.setCatSkin(skin ?? cats.find(cat => cat.id === 'black')!);
          peer = model;
        } else {
          const flat = new KuroCatEngine(canvas, { embedded: true });
          flat.setCatAppearance(room.peer.breed, skin);
          peer = flat;
        }
        peer.resize();
        peer.start();
        peer.life.start('call', performance.now());
      },
      onRelayMessage(msg) {
        if (msg.t === 'v_pat') host.patHead(1);
        if (msg.t === 'v_boop') host.life.start('nose', performance.now());
        if (msg.t === 'v_yarn') volley(true);
      },
      onPeerLeft: end,
      onError(_code, message) { status.textContent = message; },
    },
  });
  form.onsubmit = e => {
    e.preventDefault();
    const id = normalizeUidInput(target.value);
    if (UID_PATTERN.test(id) && id !== own.value) client.knock(id, 'desk');
    else status.textContent = t('life.uid');
  };
  q('form button').textContent = t('life.knock');
  for (const key of ['accept','decline','pat','yarn','leave']) q('[data-'+key+']').textContent = t('life.'+key);
  const answer = (accept: boolean) => {
    client.replyKnock(knock, accept, 'desk');
    reply.hidden = true;
    status.textContent = t('life.online');
  };
  q('[data-accept]').onclick = () => answer(true);
  q('[data-decline]').onclick = () => answer(false);
  guest.onclick = q('[data-pat]').onclick = () => { peer?.patHead(1); client.sendRelay({t:'v_pat'}); };
  q('[data-yarn]').onclick = () => { volley(false); client.sendRelay({t:'v_yarn', dir:1, bat:true}); };
  q('[data-leave]').onclick = () => { client.leaveRoom(); end(); };
  q('[data-exit]').onclick = close;
  client.connect();
  return { dispose() {
    window.removeEventListener('resize', resize);
    client.dispose();
    end();
    pane.remove();
  } };
}
