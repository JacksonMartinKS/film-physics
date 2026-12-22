// The film, cut through and drawn from the side: light comes in on the left. Each part is also a button that shows
// what that part of the film recorded. Grain size, layer order and backing follow the chosen film.
import { STOCKS, INSTANT } from './looks.js';
import { rng } from './film.js';

const DYE = { blue: 'var(--dye-y)', green: 'var(--dye-m)', red: 'var(--dye-c)', silver: 'var(--silver)' };
const PART = {
  light: { view: 1, name: 'Light', say: 'The light that reaches the film, after the lens. Highlights look clipped here only because a screen stops at white; the film gets their full brightness.' },
  blue: { view: 2, name: 'Blue', say: 'The layer that responds to blue light. White means every grain there developed, black means none did.' },
  green: { view: 3, name: 'Green', say: 'The layer that responds to green light. White means every grain there developed, black means none did.' },
  red: { view: 4, name: 'Red', say: 'The layer that responds to red light. White means every grain there developed, black means none did.' },
  silver: { view: 3, name: 'Silver', say: 'The single light-sensitive layer. White means every grain there developed, black means none did.' },
  base: { view: 5, name: 'Bounce', say: 'Light that went through the film, reflected off the back of the plastic and came back. This is what makes halos.' },
  negative: { view: 6, name: 'Negative', say: 'The developed film held up to a light. Bright things are dark, and colours are reversed.' },
  dyeY: { view: 5, name: 'Yellow', say: 'Yellow dye that made it up to the surface. It gets trapped where blue light hit.' },
  dyeM: { view: 6, name: 'Magenta', say: 'Magenta dye that made it up to the surface. It gets trapped where green light hit.' },
  dyeC: { view: 7, name: 'Cyan', say: 'Cyan dye that made it up to the surface. It gets trapped where red light hit, and travels furthest, so it is the softest.' },
  print: { view: 0, name: 'Print', say: '' },
};
export function partsOf(look) {
  if (look.medium === 'instant') return ['light', 'blue', 'dyeY', 'green', 'dyeM', 'red', 'dyeC', 'print'];
  const s = STOCKS[look.stock], layers = s.mono ? ['silver'] : ['blue', 'green', 'red'];
  return ['light', ...(look.backwards ? ['base', ...layers.reverse()] : [...layers, 'base']), ...(look.process === 'reversal' ? [] : ['negative']), 'print'];
}
export const partInfo = id => PART[id];

export class Strip {
  constructor(root, onpick) { this.root = root; this.onpick = onpick; root.addEventListener('click', e => { const b = e.target.closest('button'); if (b) onpick(b.dataset.part); }); }
  set(look, bounce, selected) {
    const parts = partsOf(look), key = [look.id, bounce, this.root.clientWidth].join();
    if (this.key !== key) {
      this.key = key;
      this.root.innerHTML = this.svg(look, parts, bounce) + parts.map(p => `<button type="button" data-part="${p}" aria-label="Show: ${PART[p].name}"><span>${p === 'print' && look.process === 'reversal' ? 'Slide' : PART[p].name}</span></button>`).join('');
    }
    for (const b of this.root.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.part === selected));
  }
  svg(look, parts, bounce) {
    const W = Math.max(this.root.clientWidth, 280), n = parts.length, w = W / n, H = 64, r = rng(11), at = p => parts.indexOf(p) * w, s = look.medium ? null : STOCKS[look.stock], mid = 25;
    let o = '';
    const layers = parts.filter(p => DYE[p] || PART[p].name in {} || p.startsWith('dye')), first = parts.indexOf('light') + 1, inFilm = parts.filter(p => p !== 'light' && p !== 'negative' && p !== 'print'), x0 = first * w, x1 = x0 + inFilm.length * w;
    o += `<rect x="${x0}" y="4" width="${x1 - x0}" height="${H - 8}" rx="3" fill="var(--gel)"/>`;
    for (const p of layers) {
      const x = at(p);
      if (p.startsWith('dye')) { o += `<rect x="${x}" y="4" width="${w}" height="${H - 8}" fill="${{ dyeY: DYE.blue, dyeM: DYE.green, dyeC: DYE.red }[p]}" opacity=".8"/>`; continue; }
      const li = { red: 0, green: 1, blue: 2, silver: 0 }[p], sizes = s ? s.grains.map(([sh, d]) => [sh, d * s.layerGrain[li]]) : [[0.6, 8], [0.4, 4]];
      for (const [share, d] of sizes) {
        const R = d * 0.27, count = Math.round(share * 0.46 * w * (H - 8) / (Math.PI * R * R));
        for (let i = 0; i < count; i++) o += `<circle cx="${(x + R + r() * (w - 2 * R)).toFixed(1)}" cy="${(4 + R + r() * (H - 8 - 2 * R)).toFixed(1)}" r="${(R * (0.75 + 0.5 * r())).toFixed(1)}" fill="${s ? DYE[p] : 'var(--silver)'}"/>`;
      }
      o += `<path d="M${x + w} 4V${H - 4}" stroke="var(--gel-line)"/>`;
    }
    // light: through the lens, focused on the film
    o += `<path d="M0 ${mid - 13}H${w * 0.42}L${x0} ${mid}L${w * 0.42} ${mid + 13}H0" fill="none" stroke="var(--ray)" stroke-width="1.6"/><path d="M${w * 0.42} 6q9 19 0 38q-9 -19 0 -38" fill="var(--glass)" stroke="var(--glass-line)"/>`;
    if (parts.includes('base')) {
      const b = at('base'), back = look.backwards ? b : b + w, amount = Math.min(1, 0.12 + bounce * 2.6);
      if (!look.backwards) {
        const y2 = mid + 15, hit = parts.at(parts.indexOf('base') - 1), land = at(hit) + w * 0.5;
        o += `<path d="M${x0} ${mid}H${b}L${back - (bounce < 0.05 ? 6 : 0)} ${y2}" fill="none" stroke="var(--ray)" stroke-width="1.6"/>`;
        if (bounce >= 0.05) o += `<path d="M${back} ${y2}L${b} ${y2 + 15}L${land} ${y2 + 15 + 5}" fill="none" stroke="var(--ray)" stroke-width="1.6" stroke-dasharray="4 3" opacity="${amount}"/><path d="M${land} ${y2 + 20}m6 -4l-6 4l6 3" fill="none" stroke="var(--ray)" stroke-width="1.6" opacity="${amount}"/>`;
        else o += `<rect x="${back - 6}" y="4" width="6" height="${H - 8}" fill="var(--backing)"/>`;
      } else o += `<path d="M${x0} ${mid}H${x1 - w * 0.6}" fill="none" stroke="var(--ray)" stroke-width="1.6"/>`;
    } else if (look.medium) o += `<path d="M${x0} ${mid}H${at('red') + w * 0.5}" fill="none" stroke="var(--ray)" stroke-width="1.6"/>`;
    if (parts.includes('negative')) {
      const x = at('negative') + w / 2 - 15, warm = s.mono || s.slide ? 'var(--neg-clear)' : 'var(--neg-orange)'; let holes = '';
      for (let i = 0; i < 5; i++) holes += `<rect x="${x + 2 + i * 5.7}" y="10" width="3" height="4" rx="1" fill="var(--card-bg)"/><rect x="${x + 2 + i * 5.7}" y="42" width="3" height="4" rx="1" fill="var(--card-bg)"/>`;
      o += `<rect x="${x}" y="8" width="30" height="40" rx="1.5" fill="${warm}"/>${holes}<rect x="${x + 2}" y="17" width="26" height="22" fill="var(--neg-frame)"/><circle cx="${x + 20}" cy="24" r="3.4" fill="var(--neg-dark)"/>`;
    }
    const x = at('print') + w / 2 - 15;
    o += look.process === 'reversal' ? `<rect x="${x}" y="13" width="30" height="30" rx="2" fill="var(--paper)" stroke="var(--gel-line)"/><rect x="${x + 5}" y="19" width="20" height="18" fill="var(--print-dark)"/><circle cx="${x + 19}" cy="25" r="3" fill="var(--paper)"/>`
      : look.medium ? `<rect x="${x}" y="13" width="30" height="30" rx="1" fill="var(--paper)" stroke="var(--gel-line)"/><rect x="${x + 3}" y="16" width="24" height="24" fill="var(--print-dark)"/><circle cx="${x + 20}" cy="23" r="3.2" fill="var(--paper)"/>`
        : `<rect x="${x - 2}" y="15" width="34" height="26" fill="var(--paper)" stroke="var(--gel-line)"/><rect x="${x + 1}" y="18" width="28" height="20" fill="var(--print-dark)"/><circle cx="${x + 22}" cy="24" r="3" fill="var(--paper)"/>`;
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${o}</svg>`;
  }
}
