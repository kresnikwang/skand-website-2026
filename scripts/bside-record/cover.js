/** B-side record: the cover, a 3:4 poster with the real grooves on it. */

import { fit } from './world.js?v=1';

const FONT = '"Outfit", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

export function drawCover(disc, { title, date, side, logo }) {
  const W = 1500;
  const H = 2000;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  // The record's own table colour, carried on to the edges of the sheet.
  const [r, g, b] = disc.getContext('2d').getImageData(3, 3, 1, 1).data;
  x.fillStyle = `rgb(${r} ${g} ${b})`;
  x.fillRect(0, 0, W, H);
  x.drawImage(disc, (W - disc.width) / 2, 770 - disc.height / 2);
  x.fillStyle = '#0a0a0a';
  x.textBaseline = 'alphabetic';
  const size = fit(x, title, W - 180, 150, 600, FONT);
  x.letterSpacing = `${(-0.03 * size).toFixed(1)}px`;
  x.fillText(title, 84, 1735);
  x.letterSpacing = '0px';
  x.font = `400 38px ${FONT}`;
  x.fillText(date, 90, 1812);
  if (logo) x.drawImage(logo, 90, 1862, 176, (176 * logo.height) / logo.width);
  x.textAlign = 'right';
  x.fillText(`${side}, skandstudio.com/b-side.html`, W - 90, 1908);
  return c;
}
