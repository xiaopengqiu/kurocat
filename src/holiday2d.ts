import type { HolidayFrame } from './holiday';

export function drawHolidayOutfit(ctx: CanvasRenderingContext2D, f: HolidayFrame, headphones: boolean, headWidth = 1): void {
  if (f.theme === 'none') return;
  ctx.save();
  ctx.scale(headWidth, 1);
  // Scarf sits under the chin, leaving the face and expression clear.
  ctx.fillStyle = '#bc2d42';
  ctx.beginPath(); ctx.moveTo(-35, 35); ctx.quadraticCurveTo(0, 42, 35, 35);
  ctx.lineTo(34, 44); ctx.quadraticCurveTo(0, 50, -34, 44); ctx.closePath(); ctx.fill();
  ctx.save(); ctx.translate(24, 43); ctx.rotate(-.2 + f.sway);
  ctx.fillStyle = '#d44350'; ctx.fillRect(-5, -2, 10, 24);
  ctx.fillStyle = '#ffefd4'; ctx.fillRect(-5, 18, 10, 4); ctx.restore();
  if (f.theme === 'lunar-new-year') {
    ctx.save(); ctx.translate(0, 51); ctx.rotate(f.sway);
    ctx.fillStyle = '#edbe65'; ctx.beginPath();
    ctx.moveTo(0, -12); ctx.lineTo(12, 0); ctx.lineTo(0, 12); ctx.lineTo(-12, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#a82e36'; ctx.font = 'bold 14px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('福', 0, 1); ctx.restore();
  } else if (!headphones) {
    ctx.save(); ctx.translate(-3, -36 - (1 - f.reveal) * 22);
    ctx.save(); ctx.rotate(f.sway);
    const red = ctx.createLinearGradient(-28, -25, 30, 0);
    red.addColorStop(0, '#df5360'); red.addColorStop(.5, '#ca3045'); red.addColorStop(1, '#98273b');
    ctx.fillStyle = red; ctx.beginPath();
    ctx.moveTo(-29, 0); ctx.bezierCurveTo(-23, -24, -12, -42, 4, -40);
    ctx.bezierCurveTo(22, -39, 28, -29, 31, -17);
    ctx.bezierCurveTo(17, -27, 12, -18, 29, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff1d9'; ctx.beginPath(); ctx.arc(31, -17, 8, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#ffefd7'; ctx.beginPath(); ctx.ellipse(0, 0, 31, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff9ef'; ctx.beginPath(); ctx.ellipse(-4, -2, 23, 3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

export function drawHolidayScene(ctx: CanvasRenderingContext2D, f: HolidayFrame, x: number, floor: number): void {
  if (f.theme === 'none' || f.effects === 'off') return;
  ctx.save(); ctx.translate(x + 106, floor);
  if (f.theme === 'christmas') {
    ctx.fillStyle = '#a17946'; ctx.fillRect(-4, -13, 8, 13);
    for (let i = 0; i < 3; i++) {
      const y = -11 - i * 16, w = 23 - i * 5;
      ctx.fillStyle = ['#205e4c', '#28735a', '#35876a'][i];
      ctx.beginPath(); ctx.moveTo(-w, y); ctx.quadraticCurveTo(-w * .5, y - 14, 0, y - 31);
      ctx.quadraticCurveTo(w * .5, y - 14, w, y); ctx.quadraticCurveTo(0, y + 5, -w, y); ctx.fill();
    }
    ctx.fillStyle = '#f2c767'; ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 3 : 7;
      ctx.lineTo(Math.cos(a) * r, -76 + Math.sin(a) * r);
    }
    ctx.closePath(); ctx.fill();
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 ? '#efc66c' : '#df5260'; ctx.beginPath();
      ctx.arc(Math.sin(i * 3) * (15 - i * 2), -20 - i * 7, 2.5, 0, Math.PI * 2); ctx.fill();
    }
  } else {
    ctx.strokeStyle = '#d9ac60'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-13, 0); ctx.lineTo(-13, -77); ctx.lineTo(5, -77); ctx.lineTo(5, -68); ctx.stroke();
    ctx.save(); ctx.translate(5, -68); ctx.rotate(f.sway * .4);
    ctx.fillStyle = '#ce3447'; ctx.beginPath(); ctx.ellipse(0, 16, 16, 19, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#eaad65'; ctx.lineWidth = 1;
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(0, 16, 6 + s * 3, 18, 0, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = '#efc26d'; ctx.fillRect(-6, -3, 12, 4); ctx.fillRect(-6, 33, 12, 4);
    ctx.beginPath(); ctx.moveTo(0, 37); ctx.lineTo(0, 49); ctx.stroke(); ctx.restore();
    ctx.fillStyle = '#c72f43'; ctx.save(); ctx.rotate(-.15); ctx.fillRect(-24, -7, 24, 13);
    ctx.fillStyle = '#efc26d'; ctx.beginPath(); ctx.arc(-12, -1, 3, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  ctx.restore();
  if (f.burst <= 0) return;
  ctx.save(); ctx.globalAlpha = f.burst * .8; ctx.fillStyle = f.theme === 'christmas' ? '#fff9ed' : '#efc26d';
  const count = f.effects === 'full' ? 22 : 9;
  for (let i = 0; i < count; i++) {
    const phase = (f.age * .27 + i * .618) % 1;
    const px = x + Math.sin(i * 12.4) * 100 + Math.sin(f.age + i) * 8;
    const py = floor - 244 + phase * 230;
    ctx.beginPath(); ctx.arc(px, py, i % 3 === 0 ? 2 : 1.3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
