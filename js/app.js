// Ludo League — lobby, online play, menus.
import { sb, configured, $, $$, esc, toast, modal, applyTheme, friendlyError } from './supa.js';
import { SUPPORT_EMAIL, SUPPORT_WHATSAPP } from './config.js';
import { COLORS } from './engine.js';
import { Game } from './game.js';

applyTheme();

const PRIZES = [['#1', 30000], ['#2', 20000], ['#3', 10000], ['#4', 7000], ['#5', 5000], ['#6-10', 3000], ['#11-15', 2000], ['#16-20', 1500], ['#21-30', 1000], ['#31-50', 500]];
const AVATARS = ['🦁', '🐯', '🦅', '🐘', '🦏', '🐆', '🦊', '🐺', '🐲', '🦈', '👑', '⚡', '🔥', '💎', '🎯', '🚀', '🦍', '🐉'];
const fmt = (n) => Number(n || 0).toLocaleString('en-US');

let user = null;      // Supabase auth user
let profile = null;   // row from profiles
let guest = false;
let game = null;
let stake = 200;
let lobby = null;     // realtime channel
let online = {};      // presence: userId → info
let myStatus = 'free';
let pendingInvite = null;

// ======================================================================
// Start-up
// ======================================================================
async function boot() {
  try { guest = sessionStorage.getItem('ll-guest') === '1'; } catch {}
  if (configured) {
    const { data } = await sb.auth.getSession();
    user = data.session && data.session.user;
    sb.auth.onAuthStateChange((ev, session) => { if (ev === 'SIGNED_OUT') location.replace('login.html'); user = session && session.user; });
  }
  if (!user && !guest) return location.replace('login.html');
  if (user) { guest = false; await loadProfile(); loadNews(); loadMiniTop(); joinLobby(); }
  paintWho();
  if (new URLSearchParams(location.search).has('welcome')) {
    history.replaceState(null, '', location.pathname);
    modal(`<h3>Welcome to Ludo League! 🎉</h3><p>Your email is verified and your account is ready. You start with <b class="gold">500 free coins</b>.</p><p>Play online to win coins and season points, or warm up against the computer.</p><div class="actions"><button class="btn btn-red" data-close>Let's play</button></div>`);
  }
  setInterval(paintCountdowns, 1000);
  paintCountdowns();
}

async function loadProfile() {
  const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).single();
  if (error) { toast('Could not load your profile: ' + friendlyError(error)); return; }
  profile = data;
  paintWho();
}

function paintWho() {
  $('#whoName').textContent = profile ? profile.username : guest ? 'Guest' : '…';
  $('#whoKind').textContent = profile ? 'RANKED ACCOUNT' : 'GUEST · OFFLINE ONLY';
  $('#whoCoins').textContent = fmt(profile ? profile.coins : 0);
  $('#whoPts').textContent = fmt(profile ? profile.points : 0);
  if (profile) {
    $('#myName').textContent = profile.username;
    $('#myAvatar').textContent = profile.avatar;
    $('#myCoins').textContent = fmt(profile.coins);
    $('#myPts').textContent = fmt(profile.points);
    $('#myWins').textContent = fmt(profile.wins);
    $('#myLosses').textContent = fmt(profile.losses);
  }
}

// Season ends every Wednesday 12:00 EAT (09:00 UTC)
function seasonEnd() {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 9, 0, 0));
  d.setUTCDate(d.getUTCDate() + ((3 - d.getUTCDay() + 7) % 7));
  if (d <= now) d.setUTCDate(d.getUTCDate() + 7);
  return d;
}
function paintCountdowns() {
  let s = Math.max(0, Math.floor((seasonEnd() - Date.now()) / 1000));
  const D = Math.floor(s / 86400); s %= 86400;
  const H = Math.floor(s / 3600); s %= 3600;
  const M = Math.floor(s / 60); s %= 60;
  const txt = `${D}D ${H}H ${String(M).padStart(2, '0')}M ${String(s).padStart(2, '0')}S`;
  $$('[data-countdown]').forEach((el) => (el.textContent = txt));
}

async function loadNews() {
  const { data } = await sb.rpc('recent_wins');
  if (data && data.length) {
    $('#ticker').textContent = data.map((w) => `🏆 ${w.winner} beat ${w.loser} and won ${fmt(w.stake * 2)} coins`).join('   ·   ') + '   ·   Season ends Wednesday 12:00 PM EAT';
  }
}

async function loadMiniTop() {
  const { data } = await sb.rpc('top_players', { n: 3 });
  if (!data) return;
  $('#miniTop').innerHTML = data.length
    ? data.map((p) => `<tr><td class="num">#${p.rank}</td><td>${esc(p.avatar)} ${esc(p.username)}</td><td class="num">${fmt(p.points)}</td></tr>`).join('')
    : '<tr><td class="muted">No ranked players yet — be the first!</td></tr>';
}

// ======================================================================
// Screens
// ======================================================================
function showScreen(id) {
  ['home', 'online', 'play'].forEach((s) => $('#' + s).classList.toggle('hidden', s !== id));
  $('.ticker').classList.toggle('hidden', id === 'play');
  window.scrollTo(0, 0);
}

$('#playOnline').onclick = () => {
  if (!user) return needAccount('Online play');
  showScreen('online');
  refreshOnlineLobby();
};
$('#backLobby').onclick = () => { showScreen('home'); loadMiniTop(); };
$('#topBtn').onclick = () => { if (!user) return needAccount('The leaderboard'); showScreen('online'); refreshOnlineLobby(); switchTab('top'); };
$('#who').onclick = () => openProfile();
$('#myAvatar').onclick = () => pickAvatar();

function needAccount(what) {
  modal(`<h3>Account needed</h3><p>${esc(what)} needs a free account so we can keep your coins and points safe.</p>
    <div class="actions"><button class="btn" data-close>Not now</button><a class="btn btn-red" href="login.html#signup" style="text-decoration:none">Create account</a></div>`);
}

// ======================================================================
// Offline modes
// ======================================================================
const me = () => ({ name: profile ? profile.username : 'You', avatar: profile ? profile.avatar : '🙂' });
const bot = (color, n = '') => ({ color, type: 'ai', name: 'Bot ' + (n || color[0].toUpperCase() + color.slice(1)), avatar: '🤖' });

$$('[data-mode]').forEach((c) => (c.onclick = () => {
  const m = c.dataset.mode;
  if (m === 'quick') startOffline({ title: 'CLASSIC MODE', subtitle: 'VS COMPUTER', players: [{ color: 'red', type: 'human', ...me() }, bot('yellow')] });
  if (m === 'classic') startOffline({ title: 'CLASSIC 4', subtitle: 'YOU VS 3 BOTS', players: [{ color: 'red', type: 'human', ...me() }, bot('blue'), bot('yellow'), bot('green')] });
  if (m === 'battle') startBattle({ me: 0, ai: 0 });
  if (m === 'pass') passAndPlaySetup();
}));

function startOffline({ title, subtitle, players, scoreLine, after }) {
  if (game) game.destroy();
  showScreen('play');
  game = new Game({
    root: $('#play'), players, title, subtitle, scoreLine,
    onLeave: () => confirmLeave('Leave this game? Progress will be lost.', () => { game.destroy(); showScreen('home'); }),
    onEnd: (winner, state) => {
      const humans = players.filter((p) => p.type === 'human');
      const won = humans.length === 1 && winner === humans[0].color;
      const vsAi = players.some((p) => p.type === 'ai');
      if (vsAi && user && !after) recordOffline(won);
      if (after) return after(won, winner);
      const winName = players.find((p) => p.color === winner).name;
      endModal(humans.length === 1 ? (won ? 'You win! 🏆' : 'You lost') : `${winName} wins! 🏆`,
        vsAi && user ? (won ? '+20 coins · +2 points' : 'Better luck next time.') : '',
        () => startOffline({ title, subtitle, players, scoreLine }));
    },
  });
}

function startBattle(score) {
  startOffline({
    title: 'BATTLE AI', subtitle: 'BEST OF 3', scoreLine: `YOU ${score.me} – ${score.ai} BOT`,
    players: [{ color: 'red', type: 'human', ...me() }, bot('yellow')],
    after: (won) => {
      won ? score.me++ : score.ai++;
      if (score.me === 2 || score.ai === 2) {
        if (user) recordOffline(score.me === 2);
        endModal(score.me === 2 ? 'Battle won! 🏆' : 'Battle lost', `Final score ${score.me} – ${score.ai}${user && score.me === 2 ? ' · +20 coins · +2 points' : ''}`, () => startBattle({ me: 0, ai: 0 }));
      } else {
        endModal(won ? 'Round won!' : 'Round lost', `Score ${score.me} – ${score.ai}. Next round…`, () => startBattle(score), 'Next round');
      }
    },
  });
}

function passAndPlaySetup() {
  const m = modal(`<h3>Pass &amp; Play</h3><p>Take turns on this phone.</p>
    <div class="stakes" id="ppCount" style="grid-template-columns:repeat(3,1fr)"><button data-n="2" class="on">2 players</button><button data-n="3">3 players</button><button data-n="4">4 players</button></div>
    <div id="ppNames"></div>
    <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn btn-red" id="ppGo">Start</button></div>`);
  let n = 2;
  const setsFor = { 2: ['red', 'yellow'], 3: ['red', 'blue', 'yellow'], 4: ['red', 'blue', 'yellow', 'green'] };
  const paint = () => {
    $('#ppNames', m.el).innerHTML = setsFor[n].map((c, k) => `<div class="field"><label style="color:var(--l-${c})">${c.toUpperCase()} PLAYER</label><input data-c="${c}" maxlength="14" value="Player ${k + 1}"></div>`).join('');
  };
  paint();
  $$('#ppCount button', m.el).forEach((b) => (b.onclick = () => { n = +b.dataset.n; $$('#ppCount button', m.el).forEach((x) => x.classList.toggle('on', x === b)); paint(); }));
  $('#ppGo', m.el).onclick = () => {
    const names = Object.fromEntries($$('#ppNames input', m.el).map((i) => [i.dataset.c, i.value.trim() || i.dataset.c]));
    m.close();
    const players = COLORS.filter((c) => names[c]).map((c) => ({ color: c, type: 'human', name: names[c], avatar: '🙂' }));
    startOffline({ title: 'PASS & PLAY', subtitle: `${n} PLAYERS`, players });
  };
}

async function recordOffline(won) {
  await sb.rpc('record_offline', { won });
  loadProfile();
}

function endModal(title, sub, again, againLabel = 'Play again') {
  const m = modal(`<h3 style="text-align:center;font-size:28px">${esc(title)}</h3>${sub ? `<p style="text-align:center">${esc(sub)}</p>` : ''}
    <div class="actions"><button class="btn" id="emLobby">Lobby</button><button class="btn btn-red" id="emAgain">${esc(againLabel)}</button></div>`);
  $('#emLobby', m.el).onclick = () => { m.close(); if (game) game.destroy(); showScreen('home'); };
  $('#emAgain', m.el).onclick = () => { m.close(); again(); };
}

function confirmLeave(text, yes) {
  const m = modal(`<h3>Leave game?</h3><p>${esc(text)}</p><div class="actions"><button class="btn" data-close>Stay</button><button class="btn btn-red" id="clYes">Leave</button></div>`);
  $('#clYes', m.el).onclick = () => { m.close(); yes(); };
}

// ======================================================================
// Online lobby (Supabase Realtime presence + broadcast)
// ======================================================================
function joinLobby() {
  lobby = sb.channel('lobby', { config: { presence: { key: user.id }, broadcast: { self: false } } });
  lobby
    .on('presence', { event: 'sync' }, () => {
      online = {};
      for (const [id, metas] of Object.entries(lobby.presenceState())) online[id] = metas[metas.length - 1];
      paintPlayers();
    })
    .on('broadcast', { event: 'invite' }, ({ payload }) => { if (payload.to === user.id) gotInvite(payload); })
    .on('broadcast', { event: 'reply' }, ({ payload }) => { if (payload.to === user.id) gotReply(payload); })
    .subscribe((status) => { if (status === 'SUBSCRIBED') track(); });
}

function track() {
  if (!lobby || !profile) return;
  lobby.track({ id: user.id, username: profile.username, avatar: profile.avatar, points: profile.points, status: myStatus });
}

function setStatus(s) { myStatus = s; track(); }

async function refreshOnlineLobby() {
  await loadProfile();
  track();
  $('#prizes').innerHTML = PRIZES.map(([r, p], k) => `<tr><td style="border-left:3px solid ${k < 3 ? 'var(--gold)' : k < 5 ? 'var(--teal)' : 'transparent'};padding-left:8px">${r}</td><td class="num">${fmt(p)}</td></tr>`).join('');
  const { data: around } = await sb.rpc('standings_around');
  if (around) {
    $('#standings').innerHTML = around.map((r) => `<tr class="${r.is_me ? 'me' : ''}"><td class="muted">#${r.rank}</td><td>${r.is_me ? 'YOU' : esc(r.username)}</td><td class="num">${fmt(r.points)}</td></tr>`).join('');
    const mine = around.find((r) => r.is_me);
    $('#myRank').textContent = mine ? '#' + mine.rank : '#–';
  }
  paintPlayers();
}

function paintPlayers() {
  const others = Object.values(online).filter((p) => p.id !== (user && user.id));
  const playing = Object.values(online).filter((p) => p.status === 'playing').length;
  $('#cOnline').textContent = `${Object.keys(online).length} ONLINE`;
  $('#cPlaying').textContent = `${playing} PLAYING`;
  others.sort((a, b) => (a.status === 'free' ? 0 : 1) - (b.status === 'free' ? 0 : 1) || b.points - a.points);
  $('#playerList').innerHTML = others.length
    ? others.map((p) => `<div class="row"><span>${esc(p.avatar)} ${esc(p.username)} <span class="st">· ${fmt(p.points)} pts</span></span>
        ${p.status === 'free' ? `<button class="btn btn-red" data-invite="${esc(p.id)}">Invite</button>` : '<span class="st" style="color:var(--red)">PLAYING</span>'}</div>`).join('')
    : '<div class="row muted" style="font-family:var(--body)">No other players online right now. Share the app with friends — or warm up offline!</div>';
  $$('[data-invite]').forEach((b) => (b.onclick = () => invite(b.dataset.invite)));
}

$$('#stakes button').forEach((b) => (b.onclick = () => {
  stake = +b.dataset.stake;
  $$('#stakes button').forEach((x) => x.classList.toggle('on', x === b));
  $('#qmStake').textContent = stake;
}));

function switchTab(t) {
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  $('#tab-players').classList.toggle('hidden', t !== 'players');
  $('#tab-top').classList.toggle('hidden', t !== 'top');
  if (t === 'top') sb.rpc('top_players', { n: 50 }).then(({ data }) => {
    $('#top50').innerHTML = (data || []).map((p) => `<tr class="${profile && p.username === profile.username ? 'me' : ''}"><td class="num">#${p.rank}</td><td>${esc(p.avatar)} ${esc(p.username)}</td><td class="num">${fmt(p.points)}</td></tr>`).join('') || '<tr><td class="muted">No players yet.</td></tr>';
  });
}
$$('.tabs button').forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));

$('#quickMatch').onclick = () => {
  const free = Object.values(online).filter((p) => p.id !== user.id && p.status === 'free');
  if (!free.length) return toast('No free players online right now.');
  invite(free[Math.floor(Math.random() * free.length)].id);
};

// ---------- sending an invite ----------
async function invite(toId) {
  const opp = online[toId];
  if (!opp) return toast('That player just went offline.');
  if (!profile || profile.coins < stake) return toast(`You need ${fmt(stake)} coins for this stake. Claim daily coins or pick a lower stake.`);
  const { data: matchId, error } = await sb.rpc('create_match', { p_guest: toId, p_stake: stake });
  if (error) return toast(friendlyError(error));
  pendingInvite = { matchId, opp, stake };
  lobby.send({ type: 'broadcast', event: 'invite', payload: { to: toId, from: user.id, fromName: profile.username, avatar: profile.avatar, stake, matchId } });
  let left = 30;
  const m = modal(`<h3>Invite sent</h3><p>Waiting for <b>${esc(opp.username)}</b> to accept a <b class="gold">${fmt(stake)}</b> coin match… <span id="invLeft">${left}</span>s</p>
    <div class="actions"><button class="btn" id="invCancel">Cancel</button></div>`);
  const timer = setInterval(() => { left--; const el = $('#invLeft', m.el); if (el) el.textContent = left; if (left <= 0) cancel('No reply — invite expired.'); }, 1000);
  const cancel = (msg) => { clearInterval(timer); m.close(); if (pendingInvite && pendingInvite.matchId === matchId) { pendingInvite = null; sb.rpc('decline_match', { p_id: matchId }); } if (msg) toast(msg); };
  $('#invCancel', m.el).onclick = () => cancel();
  pendingInvite.close = () => { clearInterval(timer); m.close(); };
}

function gotReply(p) {
  if (!pendingInvite || pendingInvite.matchId !== p.matchId) return;
  const inv = pendingInvite;
  pendingInvite = null;
  inv.close();
  if (!p.accepted) return toast(`${inv.opp.username} declined${p.reason ? ': ' + p.reason : '.'}`);
  startOnline({ matchId: inv.matchId, host: true, opp: { id: inv.opp.id, username: inv.opp.username, avatar: inv.opp.avatar }, stake: inv.stake });
}

// ---------- receiving an invite ----------
function gotInvite(p) {
  const reply = (accepted, reason) => lobby.send({ type: 'broadcast', event: 'reply', payload: { to: p.from, matchId: p.matchId, accepted, reason } });
  if (myStatus !== 'free' || game && !game.over) return reply(false, 'they are busy');
  let left = 20;
  const m = modal(`<h3>Match invite!</h3><p><b>${esc(p.avatar)} ${esc(p.fromName)}</b> wants to play you for <b class="gold">${fmt(p.stake)}</b> coins. Winner takes <b class="gold">${fmt(p.stake * 2)}</b>.</p>
    <p class="muted">Expires in <span id="giLeft">${left}</span>s</p>
    <div class="actions"><button class="btn" id="giNo">Decline</button><button class="btn btn-red" id="giYes">Accept</button></div>`);
  const timer = setInterval(() => { left--; const el = $('#giLeft', m.el); if (el) el.textContent = left; if (left <= 0) { clearInterval(timer); m.close(); reply(false, 'no answer'); } }, 1000);
  $('#giNo', m.el).onclick = () => { clearInterval(timer); m.close(); sb.rpc('decline_match', { p_id: p.matchId }); reply(false); };
  $('#giYes', m.el).onclick = async () => {
    clearInterval(timer);
    $('#giYes', m.el).disabled = true;
    const { error } = await sb.rpc('accept_match', { p_id: p.matchId });
    m.close();
    if (error) { toast(friendlyError(error)); return reply(false, friendlyError(error)); }
    reply(true);
    startOnline({ matchId: p.matchId, host: false, opp: { id: p.from, username: p.fromName, avatar: p.avatar }, stake: p.stake });
  };
}

// ---------- the online game ----------
function startOnline({ matchId, host, opp, stake: st }) {
  setStatus('playing');
  if (game) game.destroy();
  showScreen('play');
  $('#play').innerHTML = `<div class="game"><div class="status" style="margin-top:40vh">Connecting to ${esc(opp.username)}…</div></div>`;

  const ch = sb.channel('match-' + matchId, { config: { broadcast: { self: false, ack: false } } });
  let handler = null, started = false, ended = false, lastSeen = Date.now();
  const timers = [];
  const net = {
    send: (a) => ch.send({ type: 'broadcast', event: 'act', payload: a }),
    onAction: (h) => (handler = h),
  };
  const cleanup = () => { timers.forEach(clearInterval); sb.removeChannel(ch); setStatus('free'); };
  const mePl = { color: host ? 'red' : 'yellow', type: 'human', name: profile.username, avatar: profile.avatar, id: user.id };
  const oppPl = { color: host ? 'yellow' : 'red', type: 'remote', name: opp.username, avatar: opp.avatar, id: opp.id };

  const finishOnline = async (iWon, reason) => {
    if (ended) return;
    ended = true;
    if (!iWon) await sb.rpc('concede_match', { p_id: matchId });
    else {
      // the loser's app settles the match; if it vanished, claim it once their heartbeat is stale
      for (let k = 0; k < 8; k++) {
        const { data } = await sb.from('matches').select('status').eq('id', matchId).single();
        if (data && data.status === 'finished') break;
        await new Promise((r) => setTimeout(r, 4000));
        if (k >= 2) { const { data: ok } = await sb.rpc('claim_abandoned', { p_id: matchId }); if (ok) break; }
      }
    }
    cleanup();
    await loadProfile();
    loadNews();
    endModal(iWon ? 'You win! 🏆' : 'You lost', iWon ? `+${fmt(st * 2)} coins · +${10 + st / 100} points${reason ? ' · ' + reason : ''}` : `${reason ? reason + ' · ' : ''}${fmt(st)} coins lost`,
      () => { showScreen('online'); refreshOnlineLobby(); }, 'Back to players');
  };

  const begin = () => {
    if (started) return;
    started = true;
    game = new Game({
      root: $('#play'), players: [mePl, oppPl].sort((a, b) => COLORS.indexOf(a.color) - COLORS.indexOf(b.color)),
      title: 'ONLINE MATCH', subtitle: `STAKE ${fmt(st)} · WINNER TAKES ${fmt(st * 2)}`, net, forfeitAfter: 3,
      onLeave: () => confirmLeave(`Leaving now counts as a loss and you lose your ${fmt(st)} coin stake.`, () => {
        net.send({ t: 'forfeit', color: mePl.color }); game.destroy(); finishOnline(false, 'You left');
      }),
      onEnd: (winner, s, reason) => finishOnline(winner === mePl.color, reason),
    });
  };

  ch.on('broadcast', { event: 'act' }, ({ payload }) => { lastSeen = Date.now(); handler && handler(payload); })
    .on('broadcast', { event: 'hello' }, () => { lastSeen = Date.now(); if (host) { ch.send({ type: 'broadcast', event: 'start', payload: {} }); begin(); } })
    .on('broadcast', { event: 'start' }, () => { lastSeen = Date.now(); begin(); })
    .on('broadcast', { event: 'ping' }, () => { lastSeen = Date.now(); })
    .subscribe((status) => {
      if (status !== 'SUBSCRIBED') return;
      const hello = setInterval(() => { if (started) clearInterval(hello); else ch.send({ type: 'broadcast', event: 'hello', payload: {} }); }, 1500);
      timers.push(hello);
      ch.send({ type: 'broadcast', event: 'hello', payload: {} });
    });

  sb.rpc('heartbeat', { p_id: matchId });
  timers.push(setInterval(() => { sb.rpc('heartbeat', { p_id: matchId }); ch.send({ type: 'broadcast', event: 'ping', payload: {} }); }, 10000));
  // Opponent silent for 60+ seconds → try to claim the win.
  timers.push(setInterval(async () => {
    if (ended || Date.now() - lastSeen < 65000) return;
    const { data: ok } = await sb.rpc('claim_abandoned', { p_id: matchId });
    if (ok) { ended = true; if (game) game.destroy(); cleanup(); await loadProfile(); endModal('You win! 🏆', `${opp.username} disconnected · +${fmt(st * 2)} coins`, () => { showScreen('online'); refreshOnlineLobby(); }, 'Back to players'); }
  }, 10000));
}

// ======================================================================
// Menus
// ======================================================================
$$('[data-link]').forEach((b) => (b.onclick = () => ({ rules, wallet, daily, theme, contact })[b.dataset.link]()));

function rules() {
  modal(`<h3>How to play</h3><ul>
    <li>Roll a <b>6</b> to bring a token out of your base onto your start square.</li>
    <li>Move tokens clockwise around the board, then up your coloured home column to the centre.</li>
    <li>Land exactly on an opponent to <b>capture</b> it — it goes back to base.</li>
    <li><b>★ squares</b> and start squares are safe: no captures there.</li>
    <li>Rolling a 6, capturing, or bringing a token home gives you <b>another roll</b>. Three 6s in a row loses the turn.</li>
    <li>You have <b>20 seconds</b> per turn. If time runs out the game plays for you. Online, missing 3 turns in a row loses the match.</li>
    <li>First player to get all 4 tokens home wins.</li></ul>
    <h3 style="margin-top:14px">Online stakes</h3><ul>
    <li>Both players put in the same stake (200–2,000 coins). The winner takes both.</li>
    <li>Online wins give <b>10 points + 1 per 100 staked</b>; wins vs the computer give 2 points.</li>
    <li>Leaving a match or disconnecting for over a minute counts as a loss.</li>
    <li>Top 50 players each season (ends Wednesday 12:00 PM EAT) win bonus coins.</li></ul>
    <div class="actions"><button class="btn btn-red" data-close>Got it</button></div>`);
}

function wallet() {
  const wa = SUPPORT_WHATSAPP ? `<a class="btn btn-teal" style="text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/${esc(SUPPORT_WHATSAPP)}?text=${encodeURIComponent('Hi, I want to buy Ludo League coins. Username: ' + (profile ? profile.username : ''))}">WhatsApp us</a>` : '';
  modal(`<h3>Coins</h3><p>Balance: <b class="gold">${fmt(profile ? profile.coins : 0)}</b> coins</p>
    <p>Buying coins and withdrawals in the app are <b>coming soon</b>. Until then, earn free coins every day and by winning matches. Contact us if you need help with your balance.</p>
    <div class="actions"><button class="btn" data-close>Close</button>${wa}<a class="btn btn-red" style="text-decoration:none" href="mailto:${esc(SUPPORT_EMAIL)}?subject=Ludo%20League%20coins">Email us</a></div>`);
}

async function daily() {
  if (!user) return needAccount('Free daily coins');
  const { data, error } = await sb.rpc('claim_daily');
  if (error) return toast(friendlyError(error));
  toast(`🎁 +100 coins! Balance: ${fmt(data)}`);
  loadProfile();
}
$('#dailyBtn').onclick = daily;

function theme() {
  const cur = document.documentElement.dataset.theme || 'dark';
  const m = modal(`<h3>Theme</h3><div class="stakes" style="grid-template-columns:repeat(3,1fr)">
    ${[['dark', 'League Dark'], ['buzz', 'Ludo Blue'], ['light', 'Light']].map(([k, n]) => `<button data-th="${k}" class="${k === cur ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="actions"><button class="btn btn-red" data-close>Done</button></div>`);
  $$('[data-th]', m.el).forEach((b) => (b.onclick = () => {
    try { localStorage.setItem('ll-theme', b.dataset.th); } catch {}
    applyTheme();
    $$('[data-th]', m.el).forEach((x) => x.classList.toggle('on', x === b));
  }));
}

function contact() {
  modal(`<h3>Contact</h3><p>Questions, problems or ideas? We'd love to hear from you.</p>
    <p>📧 <a class="gold" href="mailto:${esc(SUPPORT_EMAIL)}">${esc(SUPPORT_EMAIL)}</a>${SUPPORT_WHATSAPP ? `<br>💬 <a class="gold" target="_blank" rel="noopener" href="https://wa.me/${esc(SUPPORT_WHATSAPP)}">WhatsApp +${esc(SUPPORT_WHATSAPP)}</a>` : ''}</p>
    <div class="actions"><button class="btn btn-red" data-close>Close</button></div>`);
}

function openProfile() {
  if (!user) return needAccount('A profile');
  const m = modal(`<h3>${esc(profile.avatar)} ${esc(profile.username)}</h3>
    <p>${esc(user.email)}</p>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
      <div class="stat">COINS <span class="gold">${fmt(profile.coins)}</span></div><div class="stat">POINTS <span>${fmt(profile.points)}</span></div>
      <div class="stat">WINS <span>${fmt(profile.wins)}</span></div><div class="stat">GAMES <span>${fmt(profile.games)}</span></div></div>
    <div class="actions"><button class="btn" id="pfAvatar">Change avatar</button><button class="btn btn-red" id="pfOut">Log out</button></div>`);
  $('#pfAvatar', m.el).onclick = () => { m.close(); pickAvatar(); };
  $('#pfOut', m.el).onclick = async () => { await sb.auth.signOut(); location.replace('login.html'); };
}

function pickAvatar() {
  if (!user) return;
  const m = modal(`<h3>Choose avatar</h3><div class="emoji-pick">${AVATARS.map((a) => `<button data-av="${a}">${a}</button>`).join('')}</div>`);
  $$('[data-av]', m.el).forEach((b) => (b.onclick = async () => {
    m.close();
    await sb.rpc('set_avatar', { a: b.dataset.av });
    await loadProfile();
    track();
  }));
}

boot().catch((e) => toast(friendlyError(e)));
