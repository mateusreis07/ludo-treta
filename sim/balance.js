// Teste de equilíbrio usando o módulo de regras real (rules.js + ai.js).
// Uso: node sim/balance.js [partidas por linha]
// Mede quantos pontos de vitória a mais ganha quem usa cada carta, contra quem ignora as cartas,
// e a duração das partidas. Roda o assento de quem usa para tirar a vantagem de posição.
import * as L from '../rules.js';
import { botAction } from '../ai.js';

const N = +process.argv[2] || 4000;
const ALL = L.CARDS;

function play(mode, types, uses, seed) {
  const rng = L.seeded(seed);
  let s = L.createGame({ players: types.map((type, i) => ({ name: 'B' + i, type })), mode, rng });
  const strip = () => s.players.forEach((P, q) => { if (uses[q]) P.cards = P.cards.filter(c => uses[q].includes(c)); });
  strip();
  let actions = 0;
  while (s.phase !== 'over' && actions < 50000) {
    s = L.apply(s, botAction(s, rng, { uses: uses[s.turn] }), rng).state;
    strip(); actions++;
  }
  return s;
}

function line(mode, np, label) {
  const types = np === 2 ? ['bot', 'off', 'bot', 'off'] : np === 3 ? ['bot', 'bot', 'bot', 'off'] : ['bot', 'bot', 'bot', 'bot'];
  const seatsOn = types.map((t, i) => i).filter(i => types[i] !== 'off');
  const base = 100 / np;
  const out = [];
  let rounds = 0, games = 0;
  for (const user of [ALL, ...ALL.map(c => [c])]) {
    let w = 0;
    for (let i = 0; i < N; i++) {
      const seat = seatsOn[i % seatsOn.length];
      const uses = types.map((t, q) => (q === seat ? user : []));
      const s = play(mode, types, uses, 7919 * i + 13 * user.length + user[0].length);
      if (s.winner === seat) w++;
      if (user === ALL) { rounds += s.round; games++; }
    }
    out.push((user === ALL ? 'todas' : user[0]) + ' +' + (w / N * 100 - base).toFixed(1));
  }
  console.log(label.padEnd(22), out.join('  '), '| rodadas', (rounds / games).toFixed(0));
}

const t0 = Date.now();
line('quick', 4, 'rápido · 4 jogadores');
line('classic', 4, 'clássico · 4 jogadores');
line('quick', 2, 'rápido · duelo');
line('classic', 2, 'clássico · duelo');
line('quick', 3, 'rápido · 3 jogadores');
console.log(`(${N} partidas por número; ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
