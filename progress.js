// Ludo Arena — progresso do jogador deste aparelho: estatísticas, conquistas e visuais desbloqueados.
// Só cosmético: nada aqui muda as regras ou a chance de vencer.
// Funções puras (recebem o perfil e devolvem o perfil novo), usadas pela página e pelos testes.
import { score, active } from './rules.js';

export const BOARDS = [
  { id: 'feltro', name: 'Feltro' },
  { id: 'noite', name: 'Noite' },
  { id: 'praia', name: 'Praia' },
  { id: 'arraia', name: 'Arraiá' },
];
export const DICE = [
  { id: 'classico', name: 'Clássico' },
  { id: 'dourado', name: 'Dourado' },
  { id: 'madeira', name: 'Madeira' },
  { id: 'rubi', name: 'Rubi' },
];

const kinds = p => Object.values(p.cardsUsed).filter(n => n > 0).length;
// stat: valor atual; goal: meta; unlock: visual que a conquista libera
export const ACHIEVEMENTS = [
  { id: 'win1', name: 'Primeira vitória', desc: 'Vença uma partida', stat: p => p.wins, goal: 1, unlock: { dice: 'dourado' } },
  { id: 'cap1', name: 'Volta pra casinha', desc: 'Capture uma peça', stat: p => p.caps, goal: 1 },
  { id: 'cards4', name: 'Colecionador', desc: 'Use as 4 cartas diferentes', stat: kinds, goal: 4, unlock: { dice: 'madeira' } },
  { id: 'block', name: 'Parede', desc: 'Um escudo seu segura um ataque', stat: p => p.blocks, goal: 1 },
  { id: 'flawless', name: 'Intocável', desc: 'Vença sem ter nenhuma peça capturada', stat: p => p.flawless, goal: 1, unlock: { board: 'praia' } },
  { id: 'comeback', name: 'Virada', desc: 'Vença depois de estar em último com um rival na metade do caminho', stat: p => p.comebacks, goal: 1, unlock: { board: 'arraia' } },
  { id: 'cap25', name: 'Caçador', desc: 'Capture 25 peças no total', stat: p => p.caps, goal: 25, unlock: { board: 'noite' } },
  { id: 'hard', name: 'Desafio aceito', desc: 'Vença bots no nível difícil', stat: p => p.winsHard, goal: 1, unlock: { dice: 'rubi' } },
  { id: 'sixes', name: 'Sorte demais', desc: 'Tire três 6 seguidos (e perca a vez)', stat: p => p.sixRuns, goal: 1 },
  { id: 'streak3', name: 'Embalado', desc: 'Vença 3 partidas seguidas', stat: p => p.bestStreak, goal: 3 },
  { id: 'games10', name: 'Maratonista', desc: 'Termine 10 partidas', stat: p => p.games, goal: 10 },
  { id: 'home50', name: 'Sempre volto pra casa', desc: 'Leve 50 peças pra casa', stat: p => p.home, goal: 50 },
];

export function newProfile() {
  return {
    v: 1, games: 0, wins: 0, winsHard: 0, caps: 0, captured: 0, home: 0, chests: 0, blocks: 0, sixRuns: 0,
    flawless: 0, comebacks: 0, streak: 0, bestStreak: 0,
    cardsUsed: { shield: 0, turbo: 0, reroll: 0, freeze: 0 },
    ach: {},                                   // id -> data em que conquistou (AAAA-MM-DD)
    equip: { board: 'feltro', dice: 'classico' },
  };
}
// Perfil salvo de versão antiga ou incompleto vira um perfil válido
export function normalize(p) {
  const n = newProfile();
  if (!p || typeof p !== 'object') return n;
  const out = { ...n, ...p, cardsUsed: { ...n.cardsUsed, ...(p.cardsUsed || {}) }, ach: { ...(p.ach || {}) }, equip: { ...n.equip, ...(p.equip || {}) } };
  if (!isUnlocked(out, 'board', out.equip.board)) out.equip.board = 'feltro';
  if (!isUnlocked(out, 'dice', out.equip.dice)) out.equip.dice = 'classico';
  return out;
}

export function isUnlocked(p, type, id) {
  if ((type === 'board' && id === 'feltro') || (type === 'dice' && id === 'classico')) return true;
  return ACHIEVEMENTS.some(a => a.unlock && a.unlock[type] === id && p.ach[a.id]);
}
export const unlockedBy = (type, id) => ACHIEVEMENTS.find(a => a.unlock && a.unlock[type] === id);

// Acompanhamento de uma partida (vai junto com o estado salvo da partida)
export function newMatch(me) { return { me, wasCaptured: false, wasLastLate: false }; }

// Atualiza com os eventos de uma jogada. "state" é o estado depois da jogada.
export function track(prof, match, events, state) {
  const me = match.me;
  if (me < 0) return { prof, match };
  const p = { ...prof, cardsUsed: { ...prof.cardsUsed } }, m = { ...match };
  for (const e of events) {
    if (e.t === 'capture') {
      if (e.p === me) p.caps += e.victims.length;
      const hits = e.victims.filter(v => v[0] === me).length;
      if (hits) { p.captured += hits; m.wasCaptured = true; }
    }
    else if (e.t === 'home' && e.p === me) p.home++;
    else if (e.t === 'chest' && e.p === me) p.chests++;
    else if (e.t === 'threeSixes' && e.p === me) p.sixRuns++;
    else if (e.t === 'blocked' && e.by.some(b => b[0] === me)) p.blocks++;
    else if (e.t === 'useShield' && e.p === me) p.cardsUsed.shield++;
    else if (e.t === 'useTurbo' && e.p === me) p.cardsUsed.turbo++;
    else if (e.t === 'useReroll' && e.p === me) p.cardsUsed.reroll++;
    else if (e.t === 'useFreeze' && e.p === me) p.cardsUsed.freeze++;
  }
  // "Virada": em último enquanto algum rival já passou da metade
  if (state.phase !== 'over') {
    const on = active(state), sc = q => score(state, q);
    const others = on.filter(q => q !== me);
    if (others.some(q => sc(q) >= 0.5) && others.every(q => sc(q) > sc(me))) m.wasLastLate = true;
  }
  return { prof: p, match: m };
}

// Fim de partida: contabiliza e devolve as conquistas novas
export function finish(prof, match, state, opts = {}) {
  const me = match.me;
  if (me < 0 || state.phase !== 'over') return { prof, unlocked: [] };
  const p = { ...prof, ach: { ...prof.ach } };
  p.games++;
  if (state.winner === me) {
    p.wins++; p.streak++; p.bestStreak = Math.max(p.bestStreak, p.streak);
    const bots = active(state).filter(q => state.players[q].type === 'bot');
    if (bots.length && opts.level === 'hard') p.winsHard++;
    if (!match.wasCaptured) p.flawless++;
    if (match.wasLastLate) p.comebacks++;
  } else p.streak = 0;
  return award(p, opts.today);
}
export function award(prof, today = '') {
  const p = { ...prof, ach: { ...prof.ach } }, unlocked = [];
  for (const a of ACHIEVEMENTS) if (!p.ach[a.id] && a.stat(p) >= a.goal) { p.ach[a.id] = today || true; unlocked.push(a); }
  return { prof: p, unlocked };
}
