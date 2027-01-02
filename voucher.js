/* The printable gift voucher, for thanks.html. Every function here is a copy of the one with the same name in index.html
   (worker/test checks they still match), so change the design there first and copy it over. */
const SKINS = {
  light: { ground: '#F1F4EE', ink: '#12211B', ink2: '#4B5B53', line: '#CBD2C8', hi: '#DDF235', onHi: '#12211B', s1: '#2a78d6', s2: '#eb6834', panel: '#E2E8DE', land: '#FFFFFF', cell: '#DBE2D7' },
  dark: { ground: '#0E1713', ink: '#EEF2EA', ink2: '#A7B4AB', line: '#2B3A33', hi: '#D9F02B', onHi: '#12211B', s1: '#3987e5', s2: '#d95926', panel: '#16221C', land: '#2A3D34', cell: '#1E2C25' }
};
const dispFont = (px, w) => `${w || 700} ${px}px "Barlow Condensed", "Arial Narrow", sans-serif`;
const bodyFont = (px, w) => `${w || 500} ${px}px "Barlow", "Helvetica Neue", Arial, sans-serif`;
function clipText(g, text, maxW) {
  if (g.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}
function artStart(canvas, w, h, scale, fill) {
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  const g = canvas.getContext('2d');
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, w, h);
  if (fill) { g.fillStyle = fill; g.fillRect(0, 0, w, h); }
  g.textBaseline = 'alphabetic';
  return g;
}
function teeSpaced(g, text, x, y, px) {
  if ('letterSpacing' in g) g.letterSpacing = px + 'px';
  g.fillText(text, x, y);
  if ('letterSpacing' in g) g.letterSpacing = '0px';
}
function fitFont(g, text, make, size, maxW, min) {
  for (; size > min; size -= 4) { g.font = make(size); if (g.measureText(text).width <= maxW) return size; }
  g.font = make(min);
  return min;
}
function teeFit(g, text, make, size, maxW, min, spacing) {
  if ('letterSpacing' in g) g.letterSpacing = (spacing || 0) + 'px';
  const s = fitFont(g, text, make, size, maxW, min);
  if ('letterSpacing' in g) g.letterSpacing = '0px';
  return s;
}
const VOUCHER = { w: 2480, h: 1748 };
function drawVoucherArt(canvas, amount, name, skinName, scale, opts) {
  opts = opts || {};
  const dk = skinName === 'dark', c = SKINS[dk ? 'dark' : 'light'];
  const g = artStart(canvas, VOUCHER.w, VOUCHER.h, scale, dk ? '#0E1713' : '#FFFFFF');
  g.save(); g.scale(2, 2); g.textBaseline = 'alphabetic';
  const W = 1240, H = 874, pad = 70, ink = dk ? '#EEF2EA' : '#12211B', ink2 = dk ? '#A7B4AB' : '#4B5B53';
  // border
  g.strokeStyle = dk ? '#2B3A33' : '#CBD2C8'; g.lineWidth = 4; g.strokeRect(24, 24, W - 48, H - 48);
  // brand
  g.fillStyle = c.hi; g.strokeStyle = ink; g.lineWidth = 3;
  g.beginPath(); if (g.roundRect) g.roundRect(pad, pad, 64, 48, 10); else g.rect(pad, pad, 64, 48); g.fill(); g.stroke();
  g.strokeStyle = c.onHi; g.lineWidth = 3.2;
  [14, 21, 26, 35, 40, 49].forEach(x => { g.beginPath(); g.moveTo(pad + x, pad + 12); g.lineTo(pad + x, pad + 36); g.stroke(); });
  g.fillStyle = ink; g.font = dispFont(40, 700); g.textAlign = 'left';
  teeSpaced(g, 'RUN MILESTONE GIFTS', pad + 84, pad + 40, 2);
  // amount block on the right
  const bx = 760, by = pad, bw = W - pad - bx, bh = 420;
  g.fillStyle = c.hi; g.fillRect(bx, by, bw, bh);
  g.fillStyle = c.onHi; g.textAlign = 'center';
  const amt = '£' + amount;
  teeFit(g, amt, px => dispFont(px, 800), 300, bw - 60, 120);
  g.fillText(amt, bx + bw / 2, by + 300);
  g.font = dispFont(44, 700); teeSpaced(g, 'GIFT VOUCHER', bx + bw / 2, by + 375, 6);
  // left column
  g.textAlign = 'left'; g.fillStyle = ink;
  g.font = bodyFont(30, 600); g.fillStyle = ink2; teeSpaced(g, 'A GIFT FOR', pad, 226, 4);
  g.fillStyle = ink; const nm = (name || 'Someone special').toUpperCase();
  teeFit(g, nm, px => dispFont(px, 800), 110, 640, 50);
  g.fillText(clipText(g, nm, 640), pad, 350);
  g.font = bodyFont(27, 500); g.fillStyle = ink2;
  const lines = ['A personalised gift made from your own parkrun', 'results: a poster, mug, t-shirt and more.'];
  lines.forEach((l, i) => g.fillText(l, pad, 420 + i * 38));
  // how to use + code
  g.fillStyle = dk ? '#2B3A33' : '#CBD2C8'; g.fillRect(pad, 560, W - 2 * pad, 3);
  g.fillStyle = ink; g.font = bodyFont(28, 600);
  g.fillText('Pick a gift at runmilestonegifts.co.uk and enter this code at checkout:', pad, 618);
  const code = opts.code || 'RMG-XXXX-XXXX';
  g.font = dispFont(84, 700); if ('letterSpacing' in g) g.letterSpacing = '8px';
  const cw = g.measureText(code).width + 60;
  g.strokeStyle = ink; g.lineWidth = 4; g.setLineDash([14, 10]); g.strokeRect(pad, 650, cw, 110); g.setLineDash([]);
  g.fillText(code, pad + 30, 735); if ('letterSpacing' in g) g.letterSpacing = '0px';
  g.font = bodyFont(22, 500); g.fillStyle = ink2;
  g.fillText('Valid until ' + (opts.expires || '31 December 2027') + '. Use in one order; any amount left over is not refunded. No cash value.', pad, 795);
  g.fillText('Run Milestone Gifts is unofficial and not affiliated with parkrun.', pad, 828);
  g.restore();
}
