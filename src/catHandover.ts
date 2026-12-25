import type { KuroCatEngine3D } from './catEngine3d';
import type { CatSwitchAnimation } from './catSwitch';
import { castContact, castDuration, type CastId } from './handoverLite/cast';
import type { ActorScene } from './handoverLite/scene';

function ease(start: number, end: number, t: number) {
  const u = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return u * u * (3 - 2 * u);
}

// Follow the actors inside the existing window. Upstream's 1536px stage normally
// opens to the right of a 1024x768 camera, with the seated paws on row 560.
export function paintHandover(
  ctx: CanvasRenderingContext2D, scene: ActorScene, seconds: number, seatScale: number,
  opening: HTMLCanvasElement, closing: HTMLCanvasElement,
) {
  const { width, height } = ctx.canvas;
  const open = ease(.14, castContact, seconds);
  const wide = open * (1 - ease(2.45, 3.82, seconds));
  const scale = seatScale + (Math.min(seatScale, width / 1370) - seatScale) * wide;
  const center = 512 + 307 * open * (1 - ease(1.6, 3.5, seconds));
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2 - center * scale, height / 2 + 176 * seatScale - 560 * scale);
  ctx.scale(scale, scale);
  scene.paintCats(ctx, seconds);
  ctx.restore();

  // Blend the live paws and gaze only while both seated silhouettes coincide.
  const blend = 1 - ease(0, .16, seconds) + ease(4.55, 4.93, seconds);
  if (blend > 0) {
    ctx.save();
    ctx.globalAlpha = blend;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(seconds < .16 ? opening : closing, 0, 0, width, height);
    ctx.restore();
  }
}

export async function playHandover(
  animation: CatSwitchAnimation, engine: KuroCatEngine3D, from: CastId, to: CastId,
  opening: HTMLCanvasElement, closing: HTMLCanvasElement, fps: number,
) {
  let scene: ActorScene | undefined;
  const layer = document.createElement('canvas');
  layer.width = opening.width * 2;
  layer.height = opening.height * 2;
  const ctx = layer.getContext('2d')!;
  ctx.drawImage(opening, 0, 0, layer.width, layer.height);
  engine.triggerWakeDemo();
  engine.stop();
  engine.setSwitchDeskOnly(true);
  const playback = animation.beginOverlay([layer], () => {
    scene?.dispose();
    engine.setSwitchDeskOnly(false);
    engine.start();
  });
  const { prepareActorScene } = await import('./handoverLite/scene');
  if (!playback.active()) return;
  const prepared = await prepareActorScene(from, to, () => engine.handoverAccessories());
  if (!playback.active()) {
    prepared.dispose();
    return;
  }
  scene = prepared;
  const scale = engine.handoverScale(layer.height);
  let last = -1;
  playback.run(castDuration * 1000, elapsed => {
    const sample = Math.floor(elapsed * fps / 1000);
    if (sample !== last) {
      paintHandover(ctx, prepared, sample / fps, scale, opening, closing);
      last = sample;
    }
    prepared.pumpWarmup?.(4);
  });
}
