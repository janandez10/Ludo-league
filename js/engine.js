// Ludo League — rules engine (pure logic, no DOM). Works in the browser and in Node.

export const COLORS = ['red', 'blue', 'yellow', 'green']; // clockwise play order
export const START = { red: 0, blue: 13, yellow: 26, green: 39 };
export const FINISH = 56;      // progress value of a token that reached the centre
export const LAST_MAIN = 50;   // last progress value on the shared track
export const TURN_SECONDS = 20;

// 52 shared track squares on a 15x15 grid, [row, col], starting at red's start square.
export const TRACK = [
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0], [6, 0],
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7], [14, 6],
];

export const HOME = {
  red: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
  blue: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  yellow: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  green: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
};

// Start squares and star squares — no captures here.
export const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export const trackIndex = (color, p) => (START[color] + p) % 52;

export function cellOf(color, p) {
  if (p < 0) return null;
  if (p <= LAST_MAIN) return TRACK[trackIndex(color, p)];
  if (p < FINISH) return HOME[color][p - LAST_MAIN - 1];
  return 'finish';
}

/** players: [{ color, name, type: 'human' | 'ai' | 'remote', id?, avatar? }] */
export function newGame(players) {
  return {
    players,
    tokens: Object.fromEntries(players.map((p) => [p.color, [-1, -1, -1, -1]])),
    turn: 0,
    dice: null,
    rolled: false,
    sixes: 0,
    winner: null,
    seq: 0,
  };
}

export const current = (s) => s.players[s.turn];

export function legalMoves(s, color, d) {
  return s.tokens[color]
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => (p === -1 ? d === 6 : p !== FINISH && p + d <= FINISH))
    .map(({ i }) => i);
}

/** Who sits on a shared-track index (excluding `color`). */
function occupants(s, idx, exceptColor) {
  const out = [];
  for (const pl of s.players) {
    if (pl.color === exceptColor) continue;
    s.tokens[pl.color].forEach((p, i) => {
      if (p >= 0 && p <= LAST_MAIN && trackIndex(pl.color, p) === idx) out.push({ color: pl.color, i });
    });
  }
  return out;
}

/** Roll for the current player. Returns { moves, forfeit } */
export function roll(s, value) {
  s.dice = value;
  s.rolled = true;
  s.seq++;
  const color = current(s).color;
  if (value === 6) s.sixes++;
  if (s.sixes >= 3) return { moves: [], forfeit: true };
  return { moves: legalMoves(s, color, value), forfeit: false };
}

/** Move token i of the current player by the rolled dice. */
export function move(s, i) {
  const color = current(s).color;
  const d = s.dice;
  const from = s.tokens[color][i];
  const to = from === -1 ? 0 : from + d;
  s.tokens[color][i] = to;
  s.seq++;
  const captured = [];
  if (to <= LAST_MAIN) {
    const idx = trackIndex(color, to);
    if (!SAFE.has(idx)) {
      for (const o of occupants(s, idx, color)) {
        s.tokens[o.color][o.i] = -1;
        captured.push(o);
      }
    }
  }
  const finished = to === FINISH;
  if (s.tokens[color].every((p) => p === FINISH)) s.winner = color;
  const extra = !s.winner && (d === 6 || captured.length > 0 || finished);
  return { color, i, from, to, captured, finished, extra };
}

/** Hand the turn on (or keep it for an extra roll). */
export function endTurn(s, extra = false) {
  if (!extra) {
    s.turn = (s.turn + 1) % s.players.length;
    s.sixes = 0;
  }
  s.dice = null;
  s.rolled = false;
  s.seq++;
}

export function progressPct(s, color) {
  const sum = s.tokens[color].reduce((a, p) => a + Math.max(0, p), 0);
  return Math.round((sum / (FINISH * 4)) * 100);
}

/** Simple but sensible computer player. */
export function aiChoose(s, color, d, moves) {
  if (moves.length <= 1) return moves[0];
  const danger = (c, p) => {
    if (p < 0 || p > LAST_MAIN) return 0;
    const idx = trackIndex(c, p);
    if (SAFE.has(idx)) return 0;
    let n = 0;
    for (const pl of s.players) {
      if (pl.color === c) continue;
      for (const q of s.tokens[pl.color]) {
        if (q < 0 || q > LAST_MAIN) continue;
        const dist = (idx - trackIndex(pl.color, q) + 52) % 52;
        if (dist >= 1 && dist <= 6) n++;
      }
    }
    return n;
  };
  let best = moves[0], bestScore = -Infinity;
  for (const i of moves) {
    const from = s.tokens[color][i];
    const to = from === -1 ? 0 : from + d;
    let score = 0;
    if (to <= LAST_MAIN && !SAFE.has(trackIndex(color, to))) score += occupants(s, trackIndex(color, to), color).length * 60;
    if (to === FINISH) score += 50;
    if (from === -1) score += 35;
    if (to > LAST_MAIN && from <= LAST_MAIN) score += 30;
    if (to <= LAST_MAIN && SAFE.has(trackIndex(color, to))) score += 15;
    score += danger(color, from) * 20 - danger(color, to) * 25;
    score += to * 0.3 + Math.random() * 2;
    if (score > bestScore) { bestScore = score; best = i; }
  }
  return best;
}
