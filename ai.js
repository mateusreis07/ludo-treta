// Ludo Arena — bots. Recebem o estado e devolvem uma jogada permitida.
// Mesma lógica usada nos testes de equilíbrio.
import { cur, movable, stepsFor, glob, onTrack, threatened, legalActions, score, preview, SAFE, LAST, TRACK_END, active } from './rules.js';

export const LEVELS = ['easy', 'medium', 'hard'];
// pesos do bot difícil (perigo de onde vai parar, fuga de onde está), ajustados por simulação em sim/levels.js
export const HW = { quick: { d: 0, e: 100 }, classic: { d: 150, e: 200 } };

// Nota de uma jogada (maior = melhor)
export function scoreMove(s, k, rng) {
  const p = s.turn, P = cur(s), x = P.pcs[k];
  const noise = rng() * 3;
  if (x < 0) return 60 + noise;
  const np = x + stepsFor(s, k);
  let v = np / 8;
  if (np === LAST) v += 80;
  else if (np > TRACK_END) v += 35;
  else {
    const g = glob(p, np);
    const hit = !SAFE.includes(g) && active(s).some(q => q !== p && s.players[q].pcs.some((y, qk) => onTrack(y) && glob(q, y) === g && !s.players[q].shield[qk]));
    if (hit) v += 100;
    if (s.chests.includes(g)) v += 40;
    if (SAFE.includes(g)) v += 20;
    if (threatened(s, p, g) && !P.shield[k]) v -= 40;
  }
  if (onTrack(x) && threatened(s, p, glob(p, x)) && !P.shield[k]) v += 25;
  return v + noise;
}

function bestAt(s, die, rng) {
  const t = { ...s, die, phase: 'move' };
  const m = movable(t);
  return m.length ? Math.max(...m.map(k => scoreMove(t, k, rng))) : 0;
}

// Chance aproximada de uma casa ser atingida antes da próxima vez (cada inimigo a 1..6 casas atrás acerta 1 em 6)
function hitChance(s, p, g) {
  if (SAFE.includes(g)) return 0;
  let miss = 1;
  for (const q of active(s)) {
    if (q === p) continue;
    for (const y of s.players[q].pcs) {
      if (!onTrack(y)) continue;
      const d = (g - glob(q, y) + 52) % 52;
      if (d >= 1 && d <= 6 && y + d <= TRACK_END) miss *= 5 / 6;
    }
  }
  return 1 - miss;
}
// Nota do bot difícil: pesa o risco real, o valor da vítima e o quanto a peça já andou
function scoreHard(s, k, rng) {
  const p = s.turn, P = cur(s), x = P.pcs[k], pv = preview(s, k), W = HW[s.mode] || HW.classic;
  if (x < 0) return 60 + rng();
  const worth = 1 + x / 56;
  let v = pv.to / 8;
  if (pv.home) v += 80;
  else if (pv.lane) v += 35 + (onTrack(x) && !P.shield[k] ? 40 * hitChance(s, p, glob(p, x)) : 0);
  else {
    if (pv.capture.length) v += 100 + pv.capture.reduce((a, [q, qk]) => a + s.players[q].pcs[qk] / 4, 0);
    if (pv.chest) v += 40;
    if (pv.safe) v += 20;
    if (!P.shield[k]) v -= W.d * hitChance(s, p, pv.g) * worth;
  }
  if (onTrack(x) && !P.shield[k]) v += W.e * hitChance(s, p, glob(p, x)) * worth;
  return v + rng();
}
function bestHardAt(s, die, rng) {
  const t = { ...s, die, phase: 'move' };
  const m = movable(t);
  return m.length ? Math.max(...m.map(k => scoreHard(t, k, rng))) : 0;
}

// opt.level: 'easy' | 'medium' | 'hard' (padrão médio, o usado nos testes de equilíbrio)
// opt.uses: cartas que o bot aceita usar (para experimentos). Padrão: todas.
export function botAction(s, rng, opt = {}) {
  if (opt.level === 'easy') return easyAction(s, rng);
  if (opt.level === 'hard') return hardAction(s, rng);
  const uses = opt.uses || ['shield', 'turbo', 'reroll', 'freeze'];
  const L = legalActions(s), P = cur(s), p = s.turn;
  const can = c => uses.includes(c) && L.some(a => a.type === 'card' && a.card === c);
  if (s.phase === 'roll') {
    if (can('freeze') && rng() < 0.55) {
      const ts = L.filter(a => a.card === 'freeze').map(a => a.target);
      const target = ts.sort((a, b) => score(s, b) - score(s, a))[0]; // mira em quem está ganhando
      return { type: 'card', card: 'freeze', target };
    }
    if (can('shield')) {
      let best = -1, bp = -1;
      P.pcs.forEach((x, k) => { if (onTrack(x) && !P.shield[k] && threatened(s, p, glob(p, x)) && x > bp) { bp = x; best = k; } });
      if (best >= 0) return { type: 'card', card: 'shield', piece: best };
    }
    if (can('turbo') && P.pcs.some(x => x >= 0 && x <= 44)) return { type: 'card', card: 'turbo' };
    return { type: 'roll' };
  }
  // fase de mover
  if (can('reroll') && s.die !== 6) {
    const now = Math.max(0, bestAt(s, s.die, rng));
    let ev = 0;
    for (let d = 1; d <= 6; d++) ev += Math.max(0, bestAt(s, d, rng));
    if (ev / 6 - now > 15) return { type: 'card', card: 'reroll' };
  }
  const moves = L.filter(a => a.type === 'move');
  if (!moves.length) return { type: 'pass' };
  let best = moves[0], bv = -Infinity;
  for (const a of moves) { const v = scoreMove(s, a.piece, rng); if (v > bv) { bv = v; best = a; } }
  return best;
}

// Fácil: joga muitas vezes ao acaso e usa cartas sem critério
function easyAction(s, rng) {
  const L = legalActions(s);
  const cards = L.filter(a => a.type === 'card' && a.card !== 'reroll');
  if (s.phase === 'roll') {
    if (cards.length && rng() < 0.25) return cards[Math.floor(rng() * cards.length)];
    return { type: 'roll' };
  }
  const moves = L.filter(a => a.type === 'move');
  if (!moves.length) return L.find(a => a.card === 'reroll' && rng() < 0.5) || { type: 'pass' };
  if (rng() < 0.15) return moves[Math.floor(rng() * moves.length)];
  return botAction(s, rng);
}
// Difícil: calcula o risco de cada casa, congela sempre quem lidera, guarda o escudo para a peça mais valiosa em risco
function hardAction(s, rng) {
  const L = legalActions(s), P = cur(s), p = s.turn;
  const can = c => L.some(a => a.type === 'card' && a.card === c);
  if (s.phase === 'roll') {
    if (can('freeze')) {
      const ts = L.filter(a => a.card === 'freeze').map(a => a.target);
      return { type: 'card', card: 'freeze', target: ts.sort((a, b) => score(s, b) - score(s, a))[0] };
    }
    if (can('shield')) {
      let best = -1, bv = 0.25;
      P.pcs.forEach((x, k) => { if (onTrack(x) && !P.shield[k]) { const v = hitChance(s, p, glob(p, x)) * (1 + x / 56); if (v > bv) { bv = v; best = k; } } });
      if (best >= 0) return { type: 'card', card: 'shield', piece: best };
    }
    if (can('turbo') && P.pcs.some(x => x >= 0 && x <= 44)) return { type: 'card', card: 'turbo' };
    return { type: 'roll' };
  }
  if (can('reroll') && s.die !== 6) {
    const now = Math.max(0, bestHardAt(s, s.die, rng));
    let ev = 0;
    for (let d = 1; d <= 6; d++) ev += Math.max(0, bestHardAt(s, d, rng));
    if (ev / 6 - now > 10) return { type: 'card', card: 'reroll' };
  }
  const moves = L.filter(a => a.type === 'move');
  if (!moves.length) return { type: 'pass' };
  let best = moves[0], bv = -Infinity;
  for (const a of moves) { const v = scoreHard(s, a.piece, rng); if (v > bv) { bv = v; best = a; } }
  return best;
}
