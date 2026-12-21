// Mede a força de cada nível de bot: um bot do nível testado contra 3 bots médios (ou 1 no duelo).
// Uso: node sim/levels.js [partidas]
import * as L from '../rules.js';
import { botAction } from '../ai.js';
const N = +process.argv[2] || 3000;
function wr(level, mode, types) {
  const on = types.map((t, i) => i).filter(i => types[i] !== 'off');
  let w = 0;
  for (let i = 0; i < N; i++) {
    const seat = on[i % on.length], rng = L.seeded(1000 + i);
    let s = L.createGame({ players: types.map((type, q) => ({ name: 'B' + q, type })), mode, rng });
    for (let n = 0; n < 50000 && s.phase !== 'over'; n++) s = L.apply(s, botAction(s, rng, { level: s.turn === seat ? level : 'medium' }), rng).state;
    if (s.winner === seat) w++;
  }
  return (w / N * 100).toFixed(1) + '%';
}
for (const [mode, types, label] of [['quick', ['bot', 'bot', 'bot', 'bot'], 'rápido 4p (normal 25%)'], ['classic', ['bot', 'bot', 'bot', 'bot'], 'clássico 4p (normal 25%)'], ['quick', ['bot', 'off', 'bot', 'off'], 'rápido duelo (normal 50%)']])
  console.log(label.padEnd(28), ['easy', 'medium', 'hard'].map(l => l + ' ' + wr(l, mode, types)).join('  '));
