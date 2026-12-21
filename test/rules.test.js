// Testes das regras. Rodar com: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../rules.js';
import { botAction } from '../ai.js';

const D = v => (v - 0.5) / 6;                       // valor do rng que gera o dado v
const script = (vals, seed = 1) => { const f = L.seeded(seed); let i = 0; return () => (i < vals.length ? vals[i++] : f()); };
const seats = (types = ['human', 'human', 'human', 'human']) => types.map((type, i) => ({ name: 'J' + i, type }));
function game(mode = 'classic', types) {
  const s = L.createGame({ players: seats(types), mode, rng: L.seeded(7) });
  s.chests = [];                                      // baús longe dos testes, salvo quando o teste quer
  s.players.forEach(P => { P.cards = []; });
  return s;
}
const run = (s, a, rng) => L.apply(s, a, rng);
const types = ev => ev.map(e => e.t);

test('o percurso tem 52 casas diferentes, sempre vizinhas', () => {
  assert.equal(L.TRACK.length, 52);
  assert.equal(new Set(L.TRACK.map(c => c.join())).size, 52);
  for (let i = 0; i < 52; i++) {
    const [a, b] = [L.TRACK[i], L.TRACK[(i + 1) % 52]];
    assert.ok(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) === 1, `casas ${i} e ${i + 1} não são vizinhas`);
  }
  for (let p = 0; p < 4; p++) {          // a última casa da pista encosta na reta final da cor
    const [r, c] = L.TRACK[L.glob(p, 50)], [hr, hc] = L.HOME[p](0);
    assert.equal(Math.abs(r - hr) + Math.abs(c - hc), 1);
  }
});

test('partida nova: rápido começa com 1 peça fora, 3 baús e 1 carta para cada', () => {
  const s = L.createGame({ players: seats(['human', 'bot', 'off', 'bot']), mode: 'quick', rng: L.seeded(3) });
  assert.deepEqual(s.players[0].pcs, [0, -1, -1, -1]);
  assert.deepEqual(s.players[2].pcs, [-1, -1, -1, -1]);
  assert.equal(s.chests.length, 3);
  for (const g of s.chests) assert.ok(!L.SAFE.includes(g));
  for (const q of [0, 1, 3]) assert.equal(s.players[q].cards.length, 1);
  assert.equal(s.players[2].cards.length, 0);
  assert.throws(() => L.createGame({ players: seats(['human', 'off', 'off', 'off']), rng: L.seeded(1) }));
});

test('clássico só sai da base com 6; o 6 dá outra jogada', () => {
  let s = game();
  let r = run(s, { type: 'roll' }, script([D(5)]));
  assert.ok(types(r.events).includes('noMove'));
  assert.equal(r.state.turn, 1);
  s = game();
  r = run(s, { type: 'roll' }, script([D(6)]));
  assert.deepEqual(L.legalActions(r.state).filter(a => a.type === 'move').map(a => a.piece), [0, 1, 2, 3]);
  r = run(r.state, { type: 'move', piece: 2 }, script([]));
  assert.equal(r.state.players[0].pcs[2], 0);
  assert.equal(r.state.turn, 0);
  assert.equal(r.state.phase, 'roll');
});

test('rápido sai da base com 1 ou 6', () => {
  const s = game('quick');
  const r = run(s, { type: 'roll' }, script([D(1)]));
  assert.ok(L.movable(r.state).includes(1));
});

test('três 6 seguidos passam a vez', () => {
  let s = game(); s.players[0].pcs = [10, -1, -1, -1];
  const rng = script([D(6), D(6), D(6)]);
  for (let i = 0; i < 2; i++) { s = run(s, { type: 'roll' }, rng).state; s = run(s, { type: 'move', piece: 1 + i }, rng).state; }
  const r = run(s, { type: 'roll' }, rng);
  assert.ok(types(r.events).includes('threeSixes'));
  assert.equal(r.state.turn, 1);
});

test('captura manda a peça pra base, dá outra jogada e uma carta de vingança', () => {
  const s = game(); s.players[0].pcs = [3, -1, -1, -1];
  s.players[1].pcs[0] = (7 - L.START[1] + 52) % 52;           // peça verde na casa global 7
  let r = run(s, { type: 'roll' }, script([D(4)]));
  r = run(r.state, { type: 'move', piece: 0 }, script([0.1]));
  assert.ok(types(r.events).includes('capture'));
  assert.equal(r.state.players[1].pcs[0], -1);
  assert.equal(r.state.turn, 0, 'quem captura joga de novo');
  assert.equal(r.state.players[1].cards.length, 1, 'vítima ganha carta');
  assert.equal(r.state.players[0].caps, 1);
});

test('não captura em casa segura', () => {
  const s = game(); s.players[0].pcs = [4, -1, -1, -1];
  s.players[1].pcs[0] = (8 - L.START[1] + 52) % 52;        // estrela global 8
  let r = run(s, { type: 'roll' }, script([D(4)]));
  r = run(r.state, { type: 'move', piece: 0 }, script([]));
  assert.ok(!types(r.events).includes('capture'));
  assert.equal(r.state.players[1].pcs[0], (8 - L.START[1] + 52) % 52);
});

test('escudo bloqueia a captura e acaba na próxima vez do dono', () => {
  let s = game(); s.players[0].pcs = [3, -1, -1, -1];
  s.players[1].pcs[0] = (7 - L.START[1] + 52) % 52;
  s.players[1].shield[0] = true;
  let r = run(s, { type: 'roll' }, script([D(4)]));
  r = run(r.state, { type: 'move', piece: 0 }, script([]));
  assert.ok(types(r.events).includes('blocked'));
  assert.notEqual(r.state.players[1].pcs[0], -1);
  assert.equal(r.state.turn, 1);
  assert.equal(r.state.players[1].shield[0], false, 'escudo some quando chega a vez do dono');
});

test('chegada exata: não passa da casa final; chegar dá outra jogada; vence conforme o modo', () => {
  let s = game(); s.players[0].pcs = [54, 56, 56, 56];
  let r = run(s, { type: 'roll' }, script([D(3)]));
  assert.ok(types(r.events).includes('noMove'), '54+3 passaria de 56');
  s = game(); s.players[0].pcs = [54, 20, -1, -1];
  r = run(s, { type: 'roll' }, script([D(2)]));
  r = run(r.state, { type: 'move', piece: 0 }, script([]));
  assert.ok(types(r.events).includes('home'));
  assert.equal(r.state.turn, 0);
  s = game('quick'); s.players[0].pcs = [54, 56, -1, -1];
  r = run(s, { type: 'roll' }, script([D(2)]));
  r = run(r.state, { type: 'move', piece: 0 }, script([]));
  assert.equal(r.state.phase, 'over');
  assert.equal(r.state.winner, 0, 'no rápido, 2 peças em casa vencem');
  assert.deepEqual(L.legalActions(r.state), []);
});

test('turbo: só antes de rolar, soma 3, não estoura a casa final e vale até o fim da vez', () => {
  let s = game(); s.players[0].pcs = [10, -1, -1, -1]; s.players[0].cards = ['turbo'];
  let r = run(s, { type: 'card', card: 'turbo' }, script([]));
  assert.equal(r.state.turbo, true);
  r = run(r.state, { type: 'roll' }, script([D(2)]));
  assert.ok(!L.isLegal(r.state, { type: 'card', card: 'turbo' }));
  r = run(r.state, { type: 'move', piece: 0 }, script([]));
  assert.equal(r.state.players[0].pcs[0], 15);
  // perto de casa, o turbo não estoura: anda só o dado e o turbo continua guardado
  s = game(); s.players[0].pcs = [52, -1, -1, -1]; s.turbo = true;
  r = run(s, { type: 'roll' }, script([D(3)]));
  r = run(r.state, { type: 'move', piece: 0 }, script([]));
  assert.equal(r.state.players[0].pcs[0], 55);
  // sair da base com o 6 não gasta o turbo, que vale na jogada extra
  s = game(); s.players[0].pcs = [10, -1, -1, -1]; s.turbo = true;
  r = run(s, { type: 'roll' }, script([D(6)]));
  r = run(r.state, { type: 'move', piece: 1 }, script([]));
  assert.equal(r.state.turbo, true);
  r = run(r.state, { type: 'roll' }, script([D(1)]));
  r = run(r.state, { type: 'move', piece: 0 }, script([]));
  assert.equal(r.state.players[0].pcs[0], 14);
});

test('re-rolar troca o dado; sem jogada e com a carta, dá pra re-rolar ou passar', () => {
  let s = game(); s.players[0].cards = ['reroll'];
  let r = run(s, { type: 'roll' }, script([D(2)]));
  assert.equal(r.state.stuck, true);
  assert.ok(L.isLegal(r.state, { type: 'pass' }));
  const passed = run(r.state, { type: 'pass' }, script([]));
  assert.equal(passed.state.turn, 1);
  r = run(r.state, { type: 'card', card: 'reroll' }, script([D(6)]));
  assert.equal(r.state.die, 6);
  assert.equal(r.state.players[0].cards.length, 0);
  assert.equal(r.state.counts.reduce((a, b) => a + b), 2);
});

test('congelar com 3+ jogadores: o alvo perde a próxima vez', () => {
  const s = game('classic', ['human', 'human', 'human', 'off']); s.players[0].cards = ['freeze'];
  let r = run(s, { type: 'card', card: 'freeze', target: 1 }, script([]));
  assert.equal(r.state.players[1].frozen, true);
  assert.ok(!L.isLegal(r.state, { type: 'card', card: 'freeze', target: 1 }), 'não congela duas vezes');
  r = run(r.state, { type: 'roll' }, script([D(3)]));       // sem peças fora: passa
  assert.ok(types(r.events).includes('skip'));
  assert.equal(r.state.turn, 2);
  assert.equal(r.state.players[1].frozen, false);
});

test('congelar no duelo trava as peças mais avançadas só na próxima vez do rival', () => {
  for (const [m, n] of [['classic', 2], ['quick', 1]]) {
    const s = game(m, ['human', 'off', 'human', 'off']);
    s.players[0].cards = ['freeze']; s.players[2].pcs = [5, 30, 12, -1];
    let r = run(s, { type: 'card', card: 'freeze', target: 2 }, script([]));
    assert.deepEqual(r.state.players[2].fz, n === 2 ? [1, 2] : [1]);
    r = run(r.state, { type: 'roll' }, script([D(3)]));
    if (r.state.turn === 0) r = run(r.state, { type: 'move', piece: L.movable(r.state)[0] }, script([]));
    assert.equal(r.state.turn, 2);
    r = run(r.state, { type: 'roll' }, script([D(3)]));
    const mv = L.movable(r.state);
    assert.ok(!mv.includes(1) && (n === 1 || !mv.includes(2)), 'peças travadas não andam');
    r = run(r.state, { type: 'move', piece: mv[0] }, script([]));
    assert.deepEqual(r.state.players[2].fz, [], 'destrava depois da vez dele');
  }
});

test('mão cheia: baú não dá carta', () => {
  const s = game(); s.players[0].pcs = [3, -1, -1, -1]; s.players[0].cards = ['turbo', 'turbo', 'turbo'];
  s.chests = [L.glob(0, 5)];
  let r = run(s, { type: 'roll' }, script([D(2)]));
  r = run(r.state, { type: 'move', piece: 0 }, script([]));
  assert.ok(types(r.events).includes('handFull'));
  assert.equal(r.state.players[0].cards.length, 3);
  assert.equal(r.state.chests.length, 1, 'outro baú aparece');
  assert.notEqual(r.state.chests[0], L.glob(0, 5));
});

test('previsão do destino bate com o que realmente acontece', () => {
  const s = game(); s.players[0].pcs = [3, 20, -1, -1];
  s.players[1].pcs[0] = (7 - L.START[1] + 52) % 52;          // alvo na casa global 7
  s.players[2].pcs[0] = (L.glob(0, 22) - L.START[2] - 3 + 52) % 52; // ameaça 3 casas atrás da casa 22
  s.chests = [L.glob(0, 24)];
  let r = run(s, { type: 'roll' }, script([D(4)]));
  const a = L.preview(r.state, 0), b = L.preview(r.state, 1);
  assert.equal(a.to, 7); assert.deepEqual(a.capture, [[1, 0]]);
  assert.equal(b.to, 24); assert.equal(b.chest, true); assert.equal(b.danger, true, 'peça amarela 5 casas atrás');
  assert.equal(L.preview({ ...r.state, die: 1 }, 1).safe, true, 'casa 21 é estrela');
  r.state.players[0].shield[1] = true; assert.equal(L.preview(r.state, 1).danger, false, 'com escudo não há perigo');
  r.state.players[0].shield[1] = false;
  r = run(r.state, { type: 'move', piece: 0 }, script([0.1]));
  assert.ok(types(r.events).includes('capture'));
  // em toda partida de bots, a previsão de cada jogada confere com o resultado
  const rng = L.seeded(5);
  let t = L.createGame({ players: seats(['bot', 'bot', 'bot', 'bot']), mode: 'quick', rng });
  for (let i = 0; i < 3000 && t.phase !== 'over'; i++) {
    const act = botAction(t, rng);
    const pv = act.type === 'move' ? L.preview(t, act.piece) : null;
    const res = L.apply(t, act, rng);
    if (pv) {
      const ev = res.events;
      assert.equal(res.state.players[t.turn].pcs[act.piece], pv.to);
      assert.equal(ev.some(e => e.t === 'capture'), pv.capture.length > 0);
      assert.equal(ev.some(e => e.t === 'chest'), pv.chest);
      assert.equal(ev.some(e => e.t === 'home'), pv.home);
    }
    t = res.state;
  }
});

test('jogada inválida é recusada e o estado original não muda', () => {
  const s = game(); const before = JSON.stringify(s);
  assert.throws(() => run(s, { type: 'move', piece: 0 }, script([])));
  assert.throws(() => run(s, { type: 'card', card: 'turbo' }, script([])));
  run(s, { type: 'roll' }, script([D(6)]));
  assert.equal(JSON.stringify(s), before);
});

// Joga uma partida inteira só com bots, conferindo as regras a cada passo
function playOut(seed, mode, types, check) {
  const rng = L.seeded(seed);
  let s = L.createGame({ players: seats(types), mode, rng });
  for (let i = 0; i < 20000 && s.phase !== 'over'; i++) {
    const a = botAction(s, rng);
    assert.ok(L.isLegal(s, a), 'bot fez jogada inválida ' + JSON.stringify(a));
    s = L.apply(s, a, rng).state;
    check && check(s);
  }
  return s;
}
function invariants(s) {
  const M = L.mode(s);
  assert.ok(L.isOn(s.players[s.turn]));
  for (const q of L.active(s)) {
    const P = s.players[q];
    assert.ok(P.cards.length <= L.HAND);
    for (const x of P.pcs) assert.ok(Number.isInteger(x) && x >= -1 && x <= L.LAST);
  }
  assert.ok(s.chests.length <= L.CHESTS);
  for (const g of s.chests) assert.ok(!L.SAFE.includes(g));
  assert.equal(s.counts.reduce((a, b) => a + b), s.rolls);
  assert.ok(s.phase === 'over' || s.players[s.turn].pcs.filter(x => x === L.LAST).length < M.win);
}

test('600 partidas completas com bots, em todos os modos e números de jogadores, sem quebrar regra', () => {
  const setups = [['human', 'bot', 'bot', 'bot'], ['bot', 'off', 'bot', 'off'], ['bot', 'bot', 'bot', 'off']];
  let n = 0;
  for (const mode of ['quick', 'classic']) for (const t of setups) for (let i = 0; i < 100; i++) {
    const s = playOut(1000 + n++, mode, t, invariants);
    assert.equal(s.phase, 'over', 'partida terminou');
    assert.ok(L.isOn(s.players[s.winner]));
  }
});

test('mesma semente, mesma partida; salvar e recarregar no meio continua igual', () => {
  const a = playOut(42, 'quick', ['bot', 'bot', 'bot', 'bot']);
  const b = playOut(42, 'quick', ['bot', 'bot', 'bot', 'bot']);
  assert.deepEqual(a, b);
  const rng1 = L.seeded(9), rng2 = L.seeded(9);
  let s1 = L.createGame({ players: seats(['bot', 'bot', 'bot', 'bot']), mode: 'classic', rng: rng1 });
  let s2 = L.createGame({ players: seats(['bot', 'bot', 'bot', 'bot']), mode: 'classic', rng: rng2 });
  for (let i = 0; i < 300; i++) {
    s1 = L.apply(s1, botAction(s1, rng1), rng1).state;
    s2 = JSON.parse(JSON.stringify(L.apply(s2, botAction(s2, rng2), rng2).state)); // "recarrega" a cada passo
  }
  assert.deepEqual(s1, s2);
});

test('bots fácil e difícil só fazem jogadas permitidas e terminam a partida', () => {
  for (let i = 0; i < 60; i++) {
    const rng = L.seeded(300 + i), lv = ['easy', 'hard', 'medium'];
    let s = L.createGame({ players: seats(['bot', 'bot', i % 2 ? 'off' : 'bot', 'bot']), mode: i % 3 ? 'quick' : 'classic', rng });
    for (let n = 0; n < 30000 && s.phase !== 'over'; n++) {
      const a = botAction(s, rng, { level: lv[s.turn % 3] });
      assert.ok(L.isLegal(s, a), JSON.stringify(a));
      s = L.apply(s, a, rng).state;
    }
    assert.equal(s.phase, 'over');
  }
});

test('sem baús de poder: nenhum baú, nenhuma carta e nenhuma vingança', () => {
  const rng = L.seeded(11);
  let s = L.createGame({ players: seats(['bot', 'bot', 'bot', 'bot']), mode: 'classic', rng, powers: false });
  assert.equal(s.powers, false);
  assert.equal(s.chests.length, 0);
  assert.ok(s.players.every(P => P.cards.length === 0));
  let caps = 0;
  while (s.phase !== 'over') {
    const r = L.apply(s, botAction(s, rng), rng);
    for (const e of r.events) { assert.ok(!['card', 'chest', 'handFull'].includes(e.t)); if (e.t === 'capture') caps++; }
    assert.ok(!L.legalActions(r.state).some(a => a.type === 'card'));
    s = r.state;
  }
  assert.ok(caps > 0, 'houve capturas, e mesmo assim ninguém ganhou carta');
  assert.ok(s.players.every(P => P.cards.length === 0));
});
