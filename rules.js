// Ludo Arena — regras do jogo, sem nenhuma parte de tela.
// O mesmo arquivo é usado pela página, pelos testes, pelo simulador de equilíbrio
// e, no futuro, pelo servidor online.
//
// Como funciona:
//   const s = createGame({players, mode, rng})      -> estado (objeto JSON simples)
//   legalActions(s)                                  -> jogadas permitidas agora
//   const {state, events} = apply(s, action, rng)   -> novo estado + lista do que aconteceu
// O estado nunca é alterado no lugar: apply devolve uma cópia nova.
// "rng" é uma função que devolve um número em [0, 1). No navegador usa o gerador
// criptográfico; nos testes, uma semente fixa; no servidor, uma semente verificável.

/* ---------------- tabuleiro ---------------- */
export const START = [0, 13, 26, 39];               // casa de saída de cada cor na pista
export const SAFE = [0, 8, 13, 21, 26, 34, 39, 47];  // saídas + estrelas
export const LAST = 56;                              // 0..50 pista, 51..55 reta final, 56 em casa
export const TRACK_END = 50;
export const TURBO = 3;
export const HAND = 3;
export const CHESTS = 3;
export const CARDS = ['shield', 'turbo', 'reroll', 'freeze'];
export const MODES = {
  quick:   { startOut: 1, exitOn: [1, 6], win: 2, fzPieces: 1 },
  classic: { startOut: 0, exitOn: [6],    win: 4, fzPieces: 2 },
};

// Coordenadas [linha, coluna] numa grade 15x15 (só a tela usa, mas os testes conferem)
export const TRACK = (() => {
  const t = [];
  for (let c = 1; c <= 5; c++) t.push([6, c]);
  for (let r = 5; r >= 0; r--) t.push([r, 6]);
  t.push([0, 7]);
  for (let r = 0; r <= 5; r++) t.push([r, 8]);
  for (let c = 9; c <= 14; c++) t.push([6, c]);
  t.push([7, 14]);
  for (let c = 14; c >= 9; c--) t.push([8, c]);
  for (let r = 9; r <= 14; r++) t.push([r, 8]);
  t.push([14, 7]);
  for (let r = 14; r >= 9; r--) t.push([r, 6]);
  for (let c = 5; c >= 0; c--) t.push([8, c]);
  t.push([7, 0], [6, 0]);
  return t;
})();
export const HOME = [k => [7, 1 + k], k => [1 + k, 7], k => [7, 13 - k], k => [13 - k, 7]];
export const BASE = [[0, 0], [0, 9], [9, 9], [9, 0]];

/* ---------------- sorteio ---------------- */
export const d6 = rng => 1 + Math.floor(rng() * 6);
export const pick = (rng, a) => a[Math.floor(rng() * a.length)];
export function seeded(seed) { // mulberry32: rápido e reproduzível (testes, simulação)
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- consultas ---------------- */
export const isOn = P => P.type !== 'off';
export const cur = s => s.players[s.turn];
export const mode = s => MODES[s.mode] || MODES.classic;
export const active = s => s.players.map((P, i) => i).filter(i => isOn(s.players[i]));
export const isDuel = s => active(s).length === 2;
export const glob = (p, pos) => (START[p] + pos) % 52;
export const onTrack = x => x >= 0 && x <= TRACK_END;

export function stepsFor(s, k) {
  const x = cur(s).pcs[k];
  return s.turbo && x >= 0 && x + s.die + TURBO <= LAST ? s.die + TURBO : s.die;
}
export function movable(s) {
  if (s.phase !== 'move') return [];
  const P = cur(s), r = [];
  P.pcs.forEach((x, k) => {
    if (x >= LAST || P.fz.includes(k)) return;
    if (x < 0) { if (mode(s).exitOn.includes(s.die)) r.push(k); }
    else if (x + s.die <= LAST) r.push(k);
  });
  return r;
}
// quem pode ser congelado agora
export function freezeTargets(s) {
  return active(s).filter(q => q !== s.turn && !s.players[q].frozen && !s.players[q].fz.length);
}
// progresso de 0 a 1 contando só as peças que importam para vencer no modo
export function score(s, q) {
  const w = mode(s).win;
  return s.players[q].pcs.map(x => (x < 0 ? 0 : x + 1)).sort((a, b) => b - a).slice(0, w).reduce((a, b) => a + b, 0) / (w * (LAST + 1));
}
// casa da pista ameaçada por alguma peça adversária a 1..6 casas atrás
export function threatened(s, p, g) {
  if (SAFE.includes(g)) return false;
  return active(s).some(q => q !== p && s.players[q].pcs.some(x => {
    if (!onTrack(x)) return false;
    const d = (g - glob(q, x) + 52) % 52;
    return d >= 1 && d <= 6 && x + d <= TRACK_END;
  }));
}

// O que acontece se a peça k andar agora (para mostrar o destino antes de mover)
export function preview(s, k) {
  const p = s.turn, P = cur(s), x = P.pcs[k];
  const to = x < 0 ? 0 : x + stepsFor(s, k);
  const r = { piece: k, from: x, to, turbo: x >= 0 && to - x > s.die, home: to === LAST, lane: to > TRACK_END && to < LAST,
    g: null, capture: [], blocked: false, chest: false, safe: false, danger: false };
  if (onTrack(to)) {
    const g = glob(p, to);
    r.g = g; r.safe = SAFE.includes(g); r.chest = s.chests.includes(g);
    if (!r.safe) for (const q of active(s)) {
      if (q === p) continue;
      s.players[q].pcs.forEach((y, qk) => { if (onTrack(y) && glob(q, y) === g) { if (s.players[q].shield[qk]) r.blocked = true; else r.capture.push([q, qk]); } });
    }
    r.danger = !r.safe && !P.shield[k] && threatened(s, p, g);
  }
  return r;
}

export function legalActions(s) {
  if (s.phase === 'over') return [];
  const P = cur(s), out = [];
  const has = c => P.cards.includes(c);
  if (s.phase === 'roll') out.push({ type: 'roll' });
  if (s.phase === 'move') {
    for (const k of movable(s)) out.push({ type: 'move', piece: k });
    if (s.stuck) out.push({ type: 'pass' });
    if (has('reroll')) out.push({ type: 'card', card: 'reroll' });
  }
  if (has('turbo') && s.phase === 'roll' && !s.turbo && P.pcs.some(x => x >= 0 && x < LAST - 3))
    out.push({ type: 'card', card: 'turbo' });
  if (has('shield')) P.pcs.forEach((x, k) => { if (onTrack(x) && !P.shield[k]) out.push({ type: 'card', card: 'shield', piece: k }); });
  if (has('freeze')) for (const q of freezeTargets(s)) out.push({ type: 'card', card: 'freeze', target: q });
  return out;
}
const same = (a, b) => a.type === b.type && a.piece === b.piece && a.card === b.card && a.target === b.target;
export const isLegal = (s, a) => legalActions(s).some(x => same(x, a));

/* ---------------- criação ---------------- */
export function clone(s) {
  return {
    ...s,
    players: s.players.map(P => ({ ...P, pcs: P.pcs.slice(), cards: P.cards.slice(), shield: P.shield.slice(), fz: P.fz.slice() })),
    chests: s.chests.slice(), counts: s.counts.slice(),
  };
}

// powers: liga os baús de poder (cartas, baús e vingança). Desligado = ludo puro.
export function createGame({ players, mode: m = 'quick', rng, powers = true }) {
  if (!MODES[m]) throw new Error('Modo desconhecido: ' + m);
  if (!Array.isArray(players) || players.length !== 4) throw new Error('São 4 lugares (use type "off" para vazio)');
  const M = MODES[m];
  const s = {
    v: 1, mode: m, powers: !!powers,
    players: players.map(c => ({
      name: String(c.name || '').slice(0, 20), type: c.type,
      pcs: [0, 1, 2, 3].map(k => (k < M.startOut && c.type !== 'off' ? 0 : -1)),
      cards: [], shield: [false, false, false, false], frozen: false, fz: [], caps: 0,
    })),
    turn: 0, phase: 'roll', die: 0, sixes: 0, turbo: false, stuck: false,
    chests: [], counts: [0, 0, 0, 0, 0, 0], rolls: 0, winner: -1, round: 1,
  };
  const on = active(s);
  if (on.length < 2) throw new Error('Precisa de pelo menos 2 jogadores');
  s.turn = on[0];
  if (s.powers) {
    for (let i = 0; i < CHESTS; i++) spawnChest(s, rng);
    for (const q of on) s.players[q].cards.push(pick(rng, CARDS));
  }
  return s;
}

/* ---------------- jogadas ---------------- */
export function apply(state, a, rng) {
  if (!isLegal(state, a)) throw new Error('Jogada inválida: ' + JSON.stringify(a));
  const s = clone(state), ev = [];
  if (a.type === 'roll') doRoll(s, ev, rng);
  else if (a.type === 'move') doMove(s, ev, rng, a.piece);
  else if (a.type === 'pass') { ev.push({ t: 'pass', p: s.turn }); endTurn(s, ev, s.die === 6); }
  else if (a.type === 'card') useCard(s, ev, rng, a);
  return { state: s, events: ev };
}

function doRoll(s, ev, rng) {
  const p = s.turn, v = d6(rng);
  s.counts[v - 1]++; s.rolls++; s.die = v;
  ev.push({ t: 'roll', p, v, turbo: s.turbo });
  if (v === 6 && ++s.sixes === 3) { ev.push({ t: 'threeSixes', p }); return nextTurn(s, ev); }
  s.phase = 'move';
  if (movable(s).length) return;
  if (cur(s).cards.includes('reroll')) { s.stuck = true; return; }
  ev.push({ t: 'noMove', p, v });
  endTurn(s, ev, v === 6);
}

function doMove(s, ev, rng, k) {
  const p = s.turn, P = cur(s), from = P.pcs[k];
  let extra = s.die === 6;
  if (from < 0) { P.pcs[k] = 0; ev.push({ t: 'enter', p, k }); }
  else {
    const n = stepsFor(s, k), turbo = n > s.die;
    if (turbo) s.turbo = false;
    P.pcs[k] = from + n;
    ev.push({ t: 'step', p, k, from, to: from + n, turbo });
  }
  const np = P.pcs[k];
  if (np === LAST) { extra = true; ev.push({ t: 'home', p, k }); }
  if (onTrack(np)) {
    const g = glob(p, np);
    if (!SAFE.includes(g)) {
      const vic = [], blocked = [];
      for (const q of active(s)) {
        if (q === p) continue;
        s.players[q].pcs.forEach((x, qk) => {
          if (onTrack(x) && glob(q, x) === g) (s.players[q].shield[qk] ? blocked : vic).push([q, qk]);
        });
      }
      if (blocked.length) ev.push({ t: 'blocked', p, by: blocked });
      if (vic.length) {
        for (const [q, qk] of vic) { const Q = s.players[q]; Q.pcs[qk] = -1; Q.fz = Q.fz.filter(x => x !== qk); }
        P.caps += vic.length; extra = true;
        ev.push({ t: 'capture', p, k, victims: vic });
        for (const q of [...new Set(vic.map(v => v[0]))]) giveCard(s, ev, rng, q, 'revenge');
      }
    }
    const ci = s.chests.indexOf(g);
    if (ci >= 0) {
      s.chests.splice(ci, 1);
      ev.push({ t: 'chest', p, g });
      giveCard(s, ev, rng, p, 'chest');
      spawnChest(s, rng);
      ev.push({ t: 'chests', chests: s.chests.slice() });
    }
  }
  if (P.pcs.filter(x => x === LAST).length >= mode(s).win) {
    s.winner = p; s.phase = 'over'; s.stuck = false;
    ev.push({ t: 'win', p });
    return;
  }
  endTurn(s, ev, extra);
}

function useCard(s, ev, rng, a) {
  const p = s.turn, P = cur(s);
  P.cards.splice(P.cards.indexOf(a.card), 1);
  if (a.card === 'shield') { P.shield[a.piece] = true; ev.push({ t: 'useShield', p, k: a.piece }); }
  else if (a.card === 'turbo') { s.turbo = true; ev.push({ t: 'useTurbo', p }); }
  else if (a.card === 'freeze') {
    const Q = s.players[a.target];
    const onBoard = Q.pcs.map((x, k) => [x, k]).filter(([x]) => x >= 0 && x < LAST).sort((x, y) => y[0] - x[0]);
    if (isDuel(s) && onBoard.length) {
      Q.fz = onBoard.slice(0, mode(s).fzPieces).map(x => x[1]);
      ev.push({ t: 'useFreeze', p, q: a.target, pieces: Q.fz.slice() });
    } else {
      Q.frozen = true;
      ev.push({ t: 'useFreeze', p, q: a.target, pieces: null });
    }
  } else if (a.card === 'reroll') {
    ev.push({ t: 'useReroll', p, from: s.die });
    if (s.die === 6) s.sixes--;
    s.stuck = false; s.phase = 'roll';
    doRoll(s, ev, rng);
  }
}

function giveCard(s, ev, rng, q, why) {
  if (s.powers === false) return;
  const Q = s.players[q];
  if (Q.cards.length >= HAND) { ev.push({ t: 'handFull', p: q, why }); return; }
  const c = pick(rng, CARDS);
  Q.cards.push(c);
  ev.push({ t: 'card', p: q, card: c, why });
}

function spawnChest(s, rng) {
  if (s.powers === false) return;
  const busy = new Set();
  for (const q of active(s)) s.players[q].pcs.forEach(x => { if (onTrack(x)) busy.add(glob(q, x)); });
  const free = [];
  for (let g = 0; g < 52; g++) if (!SAFE.includes(g) && !s.chests.includes(g) && !busy.has(g)) free.push(g);
  if (free.length) s.chests.push(pick(rng, free));
}

function endTurn(s, ev, extra) {
  s.stuck = false;
  if (extra) { s.phase = 'roll'; s.die = 0; ev.push({ t: 'extra', p: s.turn }); }
  else nextTurn(s, ev);
}

function nextTurn(s, ev) {
  s.sixes = 0;
  cur(s).fz = [];
  let n = s.turn;
  for (let i = 0; i < 4; i++) {
    n = (n + 1) % 4;
    const Q = s.players[n];
    if (!isOn(Q)) continue;
    if (Q.frozen) { Q.frozen = false; Q.shield = [false, false, false, false]; ev.push({ t: 'skip', p: n }); continue; }
    break;
  }
  if (n <= s.turn) s.round++;
  s.turn = n; s.turbo = false; s.stuck = false; s.phase = 'roll'; s.die = 0;
  s.players[n].shield = [false, false, false, false];
  ev.push({ t: 'turn', p: n });
}
