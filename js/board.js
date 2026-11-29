// Ludo League — board drawing (DOM). Coordinates are in cell units on a 15x15 grid.
import { TRACK, HOME, START, SAFE, COLORS, cellOf, FINISH } from './engine.js';

const BASE_ORIGIN = { blue: [0, 0], yellow: [0, 9], red: [9, 0], green: [9, 9] };
const SLOT = [[2.12, 2.12], [2.12, 3.88], [3.88, 2.12], [3.88, 3.88]];
const FINISH_POS = { red: [8.55, 7.5], yellow: [6.45, 7.5], blue: [7.5, 6.45], green: [7.5, 8.55] };
const ARROWS = { red: [[14, 7], '▲'], blue: [[7, 0], '▶'], yellow: [[0, 7], '▼'], green: [[7, 14], '◀'] };
const pct = (v) => (v / 15) * 100 + '%';

export class Board {
  constructor(el) {
    this.el = el;
    this.tokens = {};
    this.draw();
  }

  draw() {
    const html = [];
    const colorAt = {};
    for (const c of COLORS) {
      colorAt[TRACK[START[c]].join()] = c;
      for (const h of HOME[c]) colorAt[h.join()] = c;
    }
    const safeAt = new Set([...SAFE].filter((i) => !Object.values(START).includes(i)).map((i) => TRACK[i].join()));
    const startAt = new Set(Object.values(START).map((i) => TRACK[i].join()));
    const arrowAt = Object.fromEntries(COLORS.map((c) => [ARROWS[c][0].join(), c]));
    for (const [r, c] of [...TRACK, ...Object.values(HOME).flat()]) {
      const k = r + ',' + c;
      const col = colorAt[k];
      let inner = '';
      if (startAt.has(k) || safeAt.has(k)) inner = '<span class="star">★</span>';
      if (arrowAt[k]) inner = `<span class="arrow" style="color:var(--l-${arrowAt[k]})">${ARROWS[arrowAt[k]][1]}</span>`;
      html.push(`<div class="cell ${col ? 'c-' + col : ''} ${safeAt.has(k) ? 'safe' : ''}" style="top:${pct(r)};left:${pct(c)}">${inner}</div>`);
    }
    for (const c of COLORS) {
      const [r0, c0] = BASE_ORIGIN[c];
      const labelTop = r0 === 0 ? 'top:1%' : 'bottom:1%';
      html.push(`<div class="base" style="top:${pct(r0)};left:${pct(c0)};background:var(--l-${c})">
        <div class="inner">${['13%', '57%'].flatMap((t) => ['13%', '57%'].map((l) => `<div class="slot" style="top:${t};left:${l}"></div>`)).join('')}</div>
        <div class="label" data-label="${c}" style="${labelTop}"></div></div>`);
    }
    html.push(`<svg class="center" viewBox="0 0 3 3" preserveAspectRatio="none">
      <polygon points="0,0 3,0 1.5,1.5" fill="var(--l-yellow)"/><polygon points="0,0 0,3 1.5,1.5" fill="var(--l-blue)"/>
      <polygon points="3,0 3,3 1.5,1.5" fill="var(--l-green)"/><polygon points="0,3 3,3 1.5,1.5" fill="var(--l-red)"/></svg>`);
    this.el.innerHTML = html.join('');
  }

  setLabel(color, text) {
    const l = this.el.querySelector(`[data-label="${color}"]`);
    if (l) l.textContent = text;
  }

  /** Centre of a token in cell units. */
  pos(color, i, p) {
    if (p < 0) { const [r0, c0] = BASE_ORIGIN[color]; return [r0 + SLOT[i][0], c0 + SLOT[i][1]]; }
    if (p >= FINISH) { const [y, x] = FINISH_POS[color]; const o = (i - 1.5) * 0.28; return color === 'red' || color === 'yellow' ? [y, x + o] : [y + o, x]; }
    const [r, c] = cellOf(color, p);
    return [r + 0.5, c + 0.5];
  }

  /** Draw all tokens. movable: indices of the current colour's tokens that can move. */
  update(state, movable = [], onPick = null, activeColor = null) {
    const groups = {};
    for (const pl of state.players) {
      state.tokens[pl.color].forEach((p, i) => {
        const key = p < 0 ? `b${pl.color}${i}` : p >= FINISH ? `f${pl.color}${i}` : cellOf(pl.color, p).join();
        (groups[key] ||= []).push({ color: pl.color, i, p });
      });
    }
    const seen = new Set();
    for (const list of Object.values(groups)) {
      list.forEach((t, n) => {
        const id = t.color + t.i;
        seen.add(id);
        let el = this.tokens[id];
        if (!el) {
          el = document.createElement('div');
          el.className = `token t-${t.color}`;
          el.innerHTML = '♛';
          this.el.appendChild(el);
          this.tokens[id] = el;
        }
        let [y, x] = this.pos(t.color, t.i, t.p);
        const stacked = list.length > 1 && t.p >= 0 && t.p < FINISH;
        if (stacked) { const a = (n / list.length) * Math.PI * 2; y += Math.sin(a) * 0.2; x += Math.cos(a) * 0.2; }
        const small = stacked || t.p >= FINISH;
        el.style.top = pct(y);
        el.style.left = pct(x);
        el.style.width = el.style.height = small ? 'calc(100% / 15 * .55)' : '';
        const can = activeColor === t.color && movable.includes(t.i);
        el.classList.toggle('can', can);
        el.onclick = can && onPick ? () => onPick(t.i) : null;
      });
    }
    for (const [id, el] of Object.entries(this.tokens)) if (!seen.has(id)) { el.remove(); delete this.tokens[id]; }
  }
}
