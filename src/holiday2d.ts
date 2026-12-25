import type { HolidayFrame } from './holiday';

export function drawHolidayOutfit(ctx: CanvasRenderingContext2D, f: HolidayFrame, headphones: boolean, headWidth = 1): void {
  if (f.theme === 'none' && !f.hat && !f.scarf) return;
  ctx.save();
  ctx.scale(headWidth, 1);
  if (f.theme !== 'none' && f.theme !== 'christmas' && f.theme !== 'lunar-new-year') {
    drawFestivalOutfit(ctx, f, headphones);
    ctx.restore();
    return;
  }
  if (f.theme !== 'none' || f.scarf) {
    // Scarf sits under the chin, leaving the face and expression clear.
    ctx.fillStyle = '#bc2d42';
    ctx.beginPath(); ctx.moveTo(-35, 35); ctx.quadraticCurveTo(0, 42, 35, 35);
    ctx.lineTo(34, 44); ctx.quadraticCurveTo(0, 50, -34, 44); ctx.closePath(); ctx.fill();
    ctx.save(); ctx.translate(24, 43); ctx.rotate(-.2 + f.sway);
    ctx.fillStyle = '#d44350'; ctx.fillRect(-5, -2, 10, 24);
    ctx.fillStyle = '#ffefd4'; ctx.fillRect(-5, 18, 10, 4); ctx.restore();
  }
  if (f.theme === 'lunar-new-year') {
    ctx.save(); ctx.translate(0, 51); ctx.rotate(f.sway);
    ctx.fillStyle = '#edbe65'; ctx.beginPath();
    ctx.moveTo(0, -12); ctx.lineTo(12, 0); ctx.lineTo(0, 12); ctx.lineTo(-12, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#a82e36'; ctx.font = 'bold 14px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('福', 0, 1); ctx.restore();
  } else if (!headphones && (f.theme === 'christmas' || f.hat)) {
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
  if (f.theme !== 'christmas' && f.theme !== 'lunar-new-year') {
    drawFestivalScene(ctx, f, x, floor);
    drawFestivalParticles(ctx, f, x, floor);
    return;
  }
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
  drawFestivalParticles(ctx, f, x, floor);
}

function drawFestivalParticles(ctx: CanvasRenderingContext2D, f: HolidayFrame, x: number, floor: number): void {
  if (f.burst <= 0) return;
  ctx.save(); ctx.globalAlpha = f.burst * .8; ctx.fillStyle = f.theme === 'christmas' ? '#fff9ed' : f.theme === 'dragon-boat' ? '#90c3a1' : f.theme === 'halloween' ? '#d69b55' : '#efc26d';
  const count = f.effects === 'full' ? 22 : 9;
  for (let i = 0; i < count; i++) {
    const phase = (f.age * .27 + i * .618) % 1;
    const px = x + Math.sin(i * 12.4) * 100 + Math.sin(f.age + i) * 8;
    const py = floor - 244 + phase * 230;
    ctx.beginPath(); ctx.arc(px, py, i % 3 === 0 ? 2 : 1.3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawFestivalOutfit(ctx: CanvasRenderingContext2D, f: HolidayFrame, headphones: boolean): void {
  if (f.theme === 'dragon-boat') {
    ctx.strokeStyle = '#3e9179'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-28, 36); ctx.quadraticCurveTo(0, 45, 28, 36); ctx.stroke();
    ctx.save(); ctx.translate(0, 55); ctx.rotate(f.sway + Math.sin(f.age * 9) * f.gesture * .24);
    ctx.fillStyle = '#318878'; ctx.strokeStyle = '#e9cf88'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -12); ctx.quadraticCurveTo(19, 3, 8, 16); ctx.lineTo(-8, 16); ctx.quadraticCurveTo(-19, 3, 0, -12); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-7, 3); ctx.lineTo(7, 3); ctx.moveTo(0, -4); ctx.lineTo(0, 10); ctx.stroke();
    for (const x of [-4, 0, 4]) { ctx.beginPath(); ctx.moveTo(x, 16); ctx.lineTo(x + Math.sin(f.age * 8) * f.gesture * 3, 27); ctx.stroke(); }
    ctx.restore();
  } else if (f.theme === 'mid-autumn') {
    ctx.strokeStyle = '#cdb574'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-26, 36); ctx.quadraticCurveTo(0, 45, 26, 36); ctx.stroke();
    ctx.fillStyle = '#f4d78e'; ctx.beginPath(); ctx.arc(0, 50, 7, .5, 5.8); ctx.quadraticCurveTo(-5, 49, 0, 50); ctx.fill();
    if (!headphones) {
      ctx.save(); ctx.translate(-27, -39); ctx.rotate(-.25 + f.sway);
      for (const x of [-5, 5]) {
        ctx.fillStyle = '#f9efdb'; ctx.beginPath(); ctx.ellipse(x, -12, 5.5, 17, x < 0 ? -.15 : .18, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#dea5ac'; ctx.beginPath(); ctx.ellipse(x, -14, 2.3, 10, x < 0 ? -.15 : .18, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#cda75d'; ctx.beginPath(); ctx.ellipse(0, 1, 13, 4, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
  } else if (f.theme === 'halloween') {
    ctx.fillStyle = '#654779'; ctx.beginPath(); ctx.moveTo(-25, 36); ctx.lineTo(0, 47); ctx.lineTo(25, 36); ctx.lineTo(13, 53); ctx.lineTo(0, 47); ctx.lineTo(-13, 53); ctx.closePath(); ctx.fill();
    if (!headphones) {
      ctx.save(); ctx.translate(-2, -40); ctx.rotate(-.13 + f.sway * .5);
      ctx.fillStyle = '#533e70'; ctx.beginPath(); ctx.moveTo(-26, 0); ctx.quadraticCurveTo(-13, -34, 2, -49); ctx.quadraticCurveTo(18, -51, 22, -38); ctx.quadraticCurveTo(7, -43, 26, 0); ctx.fill();
      ctx.fillStyle = '#d88c42'; ctx.fillRect(-23, -8, 46, 7);
      ctx.strokeStyle = '#f1d085'; ctx.lineWidth = 2; ctx.strokeRect(-4, -9, 10, 9);
      ctx.fillStyle = '#44335e'; ctx.beginPath(); ctx.ellipse(0, 2, 38, 6, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    if (f.gesture > .05) {
      ctx.save(); ctx.globalAlpha *= f.gesture; ctx.fillStyle = '#fff4d8'; ctx.strokeStyle = '#68515b'; ctx.lineWidth = .6;
      for (const x of [-5, 5]) { ctx.beginPath(); ctx.moveTo(x - 2, 17); ctx.lineTo(x + 2, 17); ctx.lineTo(x, 23); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      ctx.restore();
    }
  } else if (f.theme === 'lantern-festival') {
    ctx.save(); ctx.translate(0, 47); ctx.rotate(f.sway);
    ctx.strokeStyle = '#d54454'; ctx.lineWidth = 4;
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * 7, -3, 7, 5, side * .45, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = '#e9be73'; ctx.fillRect(-5, -5, 10, 10);
    ctx.strokeStyle = '#d54454'; ctx.lineWidth = 2;
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(side * 3, 5); ctx.quadraticCurveTo(side * 10, 15, side * 5, 23); ctx.stroke(); }
    ctx.restore();
  }
}

function drawMooncake(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.save(); ctx.translate(x, y); ctx.fillStyle = '#b8783e'; ctx.beginPath();
  for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2, r = 12 + Math.cos(a * 12); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r * .7); }
  ctx.closePath(); ctx.fill(); ctx.strokeStyle = '#efd090'; ctx.lineWidth = 1.3;
  ctx.beginPath(); ctx.ellipse(0, -1, 9, 5.5, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.font = 'bold 8px serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#f8d494'; ctx.fillText('月', 0, 2); ctx.restore();
}

function drawFestivalScene(ctx: CanvasRenderingContext2D, f: HolidayFrame, x: number, floor: number): void {
  ctx.save(); ctx.translate(x + 106, floor);
  ctx.fillStyle = '#0002'; ctx.beginPath(); ctx.ellipse(0, 1, 25, 5, 0, 0, Math.PI * 2); ctx.fill();
  if (f.theme === 'dragon-boat') {
    ctx.fillStyle = '#45896a'; ctx.strokeStyle = '#c8d29b'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-21, -5); ctx.quadraticCurveTo(-13, -35, 1, -43); ctx.quadraticCurveTo(18, -30, 24, -5); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -39); ctx.lineTo(3, -5); ctx.moveTo(-13, -17); ctx.lineTo(17, -17); ctx.stroke();
    ctx.strokeStyle = '#e8c98b'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-19, -10); ctx.lineTo(12, -28); ctx.stroke();
  } else if (f.theme === 'mid-autumn') {
    ctx.strokeStyle = '#b9a078'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -35); ctx.stroke();
    ctx.fillStyle = '#f4d690'; ctx.beginPath(); ctx.arc(0, -48, 22, .6, 5.7); ctx.quadraticCurveTo(-13, -46, 18, -35); ctx.closePath(); ctx.fill();
  } else if (f.theme === 'halloween') {
    for (const [cx, rx] of [[-10, 11], [10, 11], [0, 13]]) {
      ctx.fillStyle = cx ? '#cf793b' : '#e69a46'; ctx.beginPath(); ctx.ellipse(cx, -17, rx, 18, cx * .01, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = '#5e8155'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, -32); ctx.quadraticCurveTo(-5, -42, 4, -43); ctx.stroke();
    ctx.fillStyle = '#624735'; for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(side * 5, -25); ctx.lineTo(side * 13, -20); ctx.lineTo(side * 6, -18); ctx.closePath(); ctx.fill(); }
    ctx.beginPath(); ctx.ellipse(0, -10, 8, 3, 0, 0, Math.PI); ctx.fill();
  } else if (f.theme === 'lantern-festival') {
    ctx.strokeStyle = '#bd9258'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(-10, -65); ctx.lineTo(4, -65); ctx.lineTo(4, -56); ctx.stroke();
    ctx.save(); ctx.translate(4, -39); ctx.rotate(f.sway * .4);
    for(let i=0;i<6;i++){const a=i*Math.PI/3;ctx.fillStyle=i%2?'#dd93a0':'#9bcbbf';ctx.beginPath();ctx.ellipse(Math.cos(a)*11,Math.sin(a)*11,9,12,a,0,Math.PI*2);ctx.fill();}
    ctx.fillStyle = `rgb(255, ${Math.round(213 + f.gesture * 25)}, 145)`;ctx.beginPath();ctx.arc(0,0,11,0,Math.PI*2);ctx.fill();ctx.restore();
    ctx.fillStyle='#a7c6c2';ctx.beginPath();ctx.ellipse(-17,-1,15,7,0,0,Math.PI);ctx.fill();
    for(const [cx,cy] of [[-24,-3],[-16,-5],[-9,-3]]){ctx.fillStyle='#fff0dc';ctx.beginPath();ctx.arc(cx,cy,4,0,Math.PI*2);ctx.fill();}
  }
  ctx.restore();
  if (f.theme === 'mid-autumn') drawMooncake(ctx, x + 95 * (1 - f.gesture), floor - 8 - f.gesture * 94);
}
