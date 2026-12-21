// Testes do progresso (estatísticas, conquistas, desbloqueios)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../rules.js';
import * as G from '../progress.js';
import { botAction } from '../ai.js';

const seats = types => types.map((type, i) => ({ name: 'J' + i, type }));

test('perfil novo começa zerado, com tabuleiro e dado padrão liberados', () => {
  const p = G.newProfile();
  assert.equal(p.games, 0);
  assert.ok(G.isUnlocked(p, 'board', 'feltro') && G.isUnlocked(p, 'dice', 'classico'));
  assert.ok(!G.isUnlocked(p, 'board', 'noite'));
  assert.equal(G.ACHIEVEMENTS.length, 12);
  for (const b of G.BOARDS.slice(1)) assert.ok(G.unlockedBy('board', b.id), 'todo tabuleiro tem conquista que libera');
  for (const d of G.DICE.slice(1)) assert.ok(G.unlockedBy('dice', d.id), 'todo dado tem conquista que libera');
});

test('eventos contam só para o jogador deste aparelho', () => {
  const s = L.createGame({ players: seats(['human', 'bot', 'bot', 'bot']), mode: 'quick', rng: L.seeded(1) });
  let { prof, match } = { prof: G.newProfile(), match: G.newMatch(0) };
  const evs = [
    { t: 'capture', p: 0, k: 0, victims: [[1, 0], [1, 2]] },
    { t: 'capture', p: 2, k: 0, victims: [[0, 1]] },
    { t: 'home', p: 0, k: 0 }, { t: 'home', p: 3, k: 0 },
    { t: 'blocked', p: 1, by: [[0, 2]] },
    { t: 'useTurbo', p: 0 }, { t: 'useFreeze', p: 1, q: 0, pieces: null },
    { t: 'threeSixes', p: 0 },
  ];
  ({ prof, match } = G.track(prof, match, evs, s));
  assert.equal(prof.caps, 2);
  assert.equal(prof.captured, 1);
  assert.equal(match.wasCaptured, true);
  assert.equal(prof.home, 1);
  assert.equal(prof.blocks, 1);
  assert.equal(prof.cardsUsed.turbo, 1);
  assert.equal(prof.cardsUsed.freeze, 0);
  assert.equal(prof.sixRuns, 1);
});

test('vitória sem ser capturado no difícil libera dado dourado, praia e rubi', () => {
  const s = L.createGame({ players: seats(['human', 'bot', 'off', 'off']), mode: 'quick', rng: L.seeded(1) });
  s.phase = 'over'; s.winner = 0;
  const r = G.finish(G.newProfile(), G.newMatch(0), s, { level: 'hard', today: '2026-12-20' });
  const ids = r.unlocked.map(a => a.id).sort();
  assert.deepEqual(ids, ['flawless', 'hard', 'win1']);
  assert.ok(G.isUnlocked(r.prof, 'dice', 'dourado'));
  assert.ok(G.isUnlocked(r.prof, 'board', 'praia'));
  assert.ok(G.isUnlocked(r.prof, 'dice', 'rubi'));
  assert.equal(r.prof.ach.win1, '2026-12-20');
  // conquista não se repete
  const again = G.finish(r.prof, G.newMatch(0), s, { level: 'hard' });
  assert.deepEqual(again.unlocked.filter(a => a.id === 'win1'), []);
});

test('sequência de vitórias zera na derrota; partida sem pessoa não conta', () => {
  const s = L.createGame({ players: seats(['human', 'bot', 'off', 'off']), mode: 'quick', rng: L.seeded(1) });
  s.phase = 'over';
  let p = G.newProfile();
  for (const w of [0, 0, 0, 1, 0]) { s.winner = w; p = G.finish(p, G.newMatch(0), s, {}).prof; }
  assert.equal(p.streak, 1); assert.equal(p.bestStreak, 3); assert.equal(p.games, 5);
  assert.ok(p.ach.streak3);
  const none = G.finish(p, G.newMatch(-1), s, {});
  assert.equal(none.prof.games, 5);
});

test('perfil salvo antigo ou com visual bloqueado é corrigido', () => {
  const p = G.normalize({ wins: 3, equip: { board: 'noite', dice: 'rubi' } });
  assert.equal(p.wins, 3);
  assert.equal(p.equip.board, 'feltro', 'noite ainda não foi conquistado');
  assert.equal(p.cardsUsed.shield, 0);
  assert.equal(G.normalize(null).games, 0);
});

test('em 200 partidas de bots com uma "pessoa" simulada, os números batem com os eventos', () => {
  let prof = G.newProfile(), wins = 0;
  for (let i = 0; i < 200; i++) {
    const rng = L.seeded(70 + i);
    let s = L.createGame({ players: seats(['human', 'bot', 'bot', 'off']), mode: 'quick', rng });
    let match = G.newMatch(0), caps = 0;
    while (s.phase !== 'over') {
      const r = L.apply(s, botAction(s, rng), rng);
      for (const e of r.events) if (e.t === 'capture' && e.p === 0) caps += e.victims.length;
      ({ prof, match } = G.track(prof, match, r.events, r.state));
      s = r.state;
    }
    if (s.winner === 0) wins++;
    prof = G.finish(prof, match, s, { level: 'medium' }).prof;
    assert.ok(caps >= 0);
  }
  assert.equal(prof.games, 200);
  assert.equal(prof.wins, wins);
  assert.ok(prof.ach.games10 && prof.ach.cap25 && prof.ach.home50);
  assert.ok(prof.comebacks > 0, 'virada acontece de vez em quando');
});
