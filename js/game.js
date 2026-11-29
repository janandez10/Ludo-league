// Ludo League — game controller: turns, 20-second timer, dice, AI, online sync.
import * as E from './engine.js';
import { Board } from './board.js';
import { esc, toast } from './supa.js';

const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const SEAT_POS = { blue: 'tl', yellow: 'tr', red: 'bl', green: 'br' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- tiny sound effects (no files needed) ----
let actx;
function beep(freq = 440, dur = 0.08, type = 'square', vol = 0.05) {
  try {
    if (localStorage.getItem('ll-sound') === 'off') return;
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.value = freq; g.gain.value = vol;
    o.connect(g); g.connect(actx.destination); o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur); o.stop(actx.currentTime + dur);
  } catch {}
}
const sfx = {
  roll: () => { beep(300, 0.05); setTimeout(() => beep(420, 0.05), 60); },
  step: () => beep(660, 0.03, 'sine', 0.03),
  capture: () => { beep(200, 0.15, 'sawtooth', 0.06); setTimeout(() => beep(120, 0.2, 'sawtooth', 0.06), 120); },
  home: () => [523, 659, 784].forEach((f, i) => setTimeout(() => beep(f, 0.1, 'triangle'), i * 90)),
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.18, 'triangle', 0.07), i * 140)),
  tick: () => beep(880, 0.03, 'sine', 0.02),
};

export class Game {
  /**
   * opts: { root, players, title, subtitle, net?, onEnd(winnerColor, state), onLeave(), forfeitAfter? }
   * players[].type: 'human' (this device), 'ai', 'remote' (online opponent)
   * net: { send(action), onAction(handler) }
   */
  constructor(opts) {
    Object.assign(this, opts);
    this.s = E.newGame(opts.players);
    this.queue = [];
    this.running = false;
    this.strikes = {};
    this.over = false;
    this.render();
    this.board = new Board(this.root.querySelector('.board'));
    this.players.forEach((p) => this.board.setLabel(p.color, p.type === 'human' && this.players.filter((q) => q.type === 'human').length === 1 ? 'YOU' : p.name));
    if (this.net) this.net.onAction((a) => this.enqueue(a, true));
    this.timer = setInterval(() => this.tick(), 250);
    this.startTurn();
  }

  // ---------- DOM ----------
  render() {
    const seats = { tl: null, tr: null, bl: null, br: null };
    for (const p of this.players) seats[SEAT_POS[p.color]] = p;
    const seat = (pos, side) => {
      const p = seats[pos];
      if (!p) return `<div class="seat empty ${side}"></div>`;
      return `<div class="seat ${side}" data-seat="${p.color}" style="--c:var(--l-${p.color})">
        <div class="ava"><div class="ring" style="--p:0"></div>${esc(p.avatar || (p.type === 'ai' ? '🤖' : '🙂'))}<span class="secs hidden"></span></div>
        <div><div class="nm">${esc(p.name)}</div><div class="pc">0%</div></div>
        <div class="dice wait" data-dice="${p.color}">${'<i></i>'.repeat(9)}</div></div>`;
    };
    this.root.innerHTML = `
      <div class="game">
        <div class="game-top">
          <button class="icon-btn" data-act="leave" title="Leave">‹</button>
          <div class="mode">${esc(this.title)}<small>${esc(this.subtitle || '')}</small></div>
          <button class="icon-btn" data-act="sound" title="Sound">${localStorage.getItem('ll-sound') === 'off' ? '🔇' : '🔊'}</button>
        </div>
        <div class="seats">${seat('tl', '')}${seat('tr', 'right')}</div>
        <div class="board-wrap"><div class="board"></div></div>
        <div class="seats">${seat('bl', '')}${seat('br', 'right')}</div>
        <div class="status"></div>
        ${this.scoreLine ? `<div class="score-strip">${esc(this.scoreLine)}</div>` : ''}
      </div>`;
    this.root.querySelector('[data-act=leave]').onclick = () => this.onLeave && this.onLeave();
    this.root.querySelector('[data-act=sound]').onclick = (e) => {
      const off = localStorage.getItem('ll-sound') !== 'off';
      try { localStorage.setItem('ll-sound', off ? 'off' : 'on'); } catch {}
      e.currentTarget.textContent = off ? '🔇' : '🔊';
    };
    this.root.querySelectorAll('[data-dice]').forEach((d) => (d.onclick = () => this.humanRoll(d.dataset.dice)));
  }

  status(t) { const el = this.root.querySelector('.status'); if (el) el.textContent = t; }

  paintDice(color, v, rolling = false) {
    const d = this.root.querySelector(`[data-dice="${color}"]`);
    if (!d) return;
    [...d.children].forEach((pip, k) => pip.classList.toggle('on', !!v && PIPS[v].includes(k)));
    d.classList.toggle('has', !!v);
    if (rolling) { d.classList.remove('rolling'); void d.offsetWidth; d.classList.add('rolling'); }
  }

  paintSeats() {
    const cur = E.current(this.s);
    for (const p of this.players) {
      const seat = this.root.querySelector(`[data-seat="${p.color}"]`);
      if (!seat) continue;
      const active = p === cur && !this.over;
      seat.classList.toggle('active', active);
      seat.querySelector('.pc').textContent = E.progressPct(this.s, p.color) + '%';
      const dice = seat.querySelector('.dice');
      const canRoll = active && p.type === 'human' && !this.s.rolled && !this.running;
      dice.classList.toggle('wait', !canRoll);
      dice.classList.toggle('go', canRoll);
      if (!active) { seat.querySelector('.ring').style.setProperty('--p', 0); seat.querySelector('.secs').classList.add('hidden'); }
    }
  }

  draw(movable = []) {
    const cur = E.current(this.s);
    const pick = cur.type === 'human' && !this.running ? (i) => this.humanMove(i) : null;
    this.board.update(this.s, movable, pick, cur.color);
    this.paintSeats();
  }

  // ---------- Turn flow ----------
  startTurn() {
    if (this.over) return;
    const cur = E.current(this.s);
    this.deadline = Date.now() + E.TURN_SECONDS * 1000;
    this.lastBeep = null;
    this.moves = [];
    this.paintDice(cur.color, null);
    this.draw();
    const mine = cur.type === 'human';
    this.status(mine ? (this.humans() > 1 ? `${cur.name}: tap the dice` : 'Your turn — tap the dice') : cur.type === 'ai' ? `${cur.name} is thinking…` : `Waiting for ${cur.name}…`);
    if (cur.type === 'ai') setTimeout(() => this.local({ t: 'roll', v: this.rand() }), 650 + Math.random() * 400);
  }

  humans() { return this.players.filter((p) => p.type === 'human').length; }
  rand() { return 1 + Math.floor(Math.random() * 6); }

  humanRoll(color) {
    const cur = E.current(this.s);
    if (this.over || cur.color !== color || cur.type !== 'human' || this.s.rolled || this.running) return;
    this.strikes[color] = 0;
    this.local({ t: 'roll', v: this.rand() });
  }

  humanMove(i) {
    const cur = E.current(this.s);
    if (this.over || cur.type !== 'human' || !this.s.rolled || this.running || !this.moves.includes(i)) return;
    this.strikes[cur.color] = 0;
    this.local({ t: 'move', i });
  }

  /** Action created on this device: send to the opponent, then apply. */
  local(a) {
    a.seq = this.s.seq;
    if (this.net) this.net.send(a);
    this.enqueue(a, false);
  }

  enqueue(a, remote) {
    if (remote) {
      const cur = E.current(this.s);
      if (a.t === 'forfeit') { this.finish(this.players.find((p) => p.color !== a.color).color, `${this.nameOf(a.color)} missed 3 turns`); return; }
    }
    this.queue.push(a);
    if (!this.processing) this.process();
  }

  async process() {
    this.processing = true;
    while (this.queue.length && !this.over) {
      const a = this.queue.shift();
      if (a.seq !== undefined && a.seq !== this.s.seq) continue; // stale or duplicate
      if (a.t === 'roll' && !this.s.rolled) await this.applyRoll(a.v);
      else if (a.t === 'move' && this.s.rolled) await this.applyMove(a.i);
    }
    this.processing = false;
  }

  async applyRoll(v) {
    const cur = E.current(this.s);
    this.running = true;
    this.paintSeats();
    sfx.roll();
    for (let k = 0; k < 5; k++) { this.paintDice(cur.color, this.rand(), k === 0); await wait(70); }
    const { moves, forfeit } = E.roll(this.s, v);
    this.paintDice(cur.color, v);
    this.running = false;
    this.moves = moves;
    if (forfeit) { this.status(`${cur.name} rolled three 6s — turn lost`); await wait(1000); return this.next(false); }
    if (!moves.length) { this.status(`${cur.name} rolled ${v} — no moves`); this.draw(); await wait(900); return this.next(false); }
    this.draw(moves);
    const samePlace = moves.every((i) => this.s.tokens[cur.color][i] === this.s.tokens[cur.color][moves[0]]);
    if (cur.type === 'ai') {
      await wait(450);
      this.local({ t: 'move', i: E.aiChoose(this.s, cur.color, v, moves) });
    } else if (cur.type === 'human') {
      if (moves.length === 1 || samePlace) { await wait(350); this.local({ t: 'move', i: moves[0] }); }
      else this.status(this.humans() > 1 ? `${cur.name}: pick a token to move ${v}` : `You rolled ${v} — pick a token`);
    }
  }

  async applyMove(i) {
    const cur = E.current(this.s), color = cur.color;
    this.running = true;
    this.moves = [];
    const from = this.s.tokens[color][i];
    const to = from === -1 ? 0 : from + this.s.dice;
    // walk the token square by square
    const steps = from === -1 ? [0] : Array.from({ length: to - from }, (_, k) => from + k + 1);
    for (const p of steps) { this.s.tokens[color][i] = p; this.board.update(this.s, [], null, null); sfx.step(); await wait(130); }
    this.s.tokens[color][i] = from;
    const r = E.move(this.s, i);
    this.draw();
    if (r.captured.length) { sfx.capture(); this.status(`${cur.name} captured ${r.captured.map((c) => this.nameOf(c.color)).join(' & ')}!`); await wait(500); }
    else if (r.finished) { sfx.home(); this.status(`${cur.name} brought a token home!`); }
    this.running = false;
    if (this.s.winner) return this.finish(this.s.winner);
    if (r.extra) this.status(r.captured.length ? `${cur.name} captured — roll again!` : r.finished ? `${cur.name} — token home, roll again!` : `${cur.name} rolled a 6 — roll again!`);
    await wait(r.extra ? 500 : 250);
    this.next(r.extra);
  }

  next(extra) {
    E.endTurn(this.s, extra);
    this.startTurn();
  }

  nameOf(color) { return (this.players.find((p) => p.color === color) || {}).name || color; }

  // ---------- 20-second timer ----------
  tick() {
    if (this.over) return;
    const cur = E.current(this.s);
    const left = Math.max(0, this.deadline - Date.now());
    const seat = this.root.querySelector(`[data-seat="${cur.color}"]`);
    if (seat) {
      seat.querySelector('.ring').style.setProperty('--p', (left / (E.TURN_SECONDS * 1000)) * 100);
      const secs = seat.querySelector('.secs');
      secs.textContent = Math.ceil(left / 1000) + 's';
      secs.classList.remove('hidden');
    }
    const s = Math.ceil(left / 1000);
    if (cur.type === 'human' && s <= 5 && s > 0 && s !== this.lastBeep) { this.lastBeep = s; sfx.tick(); }
    if (left > 0 || this.running || this.processing) {
      if (cur.type === 'remote' && Date.now() - this.deadline > 15000) this.status(`${cur.name} seems offline — waiting…`);
      return;
    }
    if (cur.type !== 'human') return;
    // Time's up for a player on this device → play automatically.
    if (this.autoAt === this.s.seq) return;
    this.autoAt = this.s.seq;
    if (!this.s.rolled) this.strikes[cur.color] = (this.strikes[cur.color] || 0) + 1;
    if (!this.s.rolled && this.forfeitAfter && this.strikes[cur.color] >= this.forfeitAfter) {
      if (this.net) this.net.send({ t: 'forfeit', color: cur.color });
      return this.finish(this.players.find((p) => p.color !== cur.color).color, 'You missed 3 turns in a row');
    }
    toast(`Time's up! Auto-playing for ${cur.name}.`);
    if (!this.s.rolled) this.local({ t: 'roll', v: this.rand() });
    else if (this.moves.length) this.local({ t: 'move', i: E.aiChoose(this.s, cur.color, this.s.dice, this.moves) });
    // after an auto-roll the move is auto-picked on the next tick
    this.deadline = Date.now() + 1500;
  }

  finish(color, reason = '') {
    if (this.over) return;
    this.over = true;
    this.s.winner = color;
    clearInterval(this.timer);
    this.draw();
    sfx.win();
    this.status(`${this.nameOf(color)} wins!${reason ? ' (' + reason + ')' : ''}`);
    setTimeout(() => this.onEnd && this.onEnd(color, this.s, reason), 900);
  }

  destroy() { this.over = true; clearInterval(this.timer); }
}
