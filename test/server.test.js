// Teste do servidor online: duas pessoas + um bot jogam uma partida inteira pela rede.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.NODE_ENV = 'test';
process.env.TURN_MS = '300';
process.env.BOT_PACE = '0.02';
const { server, rooms } = await import('../server/server.js');
import WebSocket from 'ws';
import * as L from '../rules.js';
import { botAction } from '../ai.js';

const port = await new Promise(r => server.listen(0, () => r(server.address().port)));
function client() {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const c = { ws, msgs: [], waiters: [] };
  ws.on('message', d => { const m = JSON.parse(d); c.msgs.push(m); c.waiters = c.waiters.filter(w => !(w.f(m) && (w.r(m), true))); });
  c.send = m => ws.send(JSON.stringify(m));
  c.wait = (f, ms = 8000) => new Promise((r, j) => { const old = c.msgs.find(f); if (old) return r(old); const t = setTimeout(() => j(new Error('esperou demais')), ms); c.waiters.push({ f, r: m => { clearTimeout(t); r(m); } }); });
  return new Promise(r => ws.on('open', () => r(c)));
}

test('partida online completa: sala, entrada por código, bot, tempo esgotado e dado verificável', { timeout: 120000 }, async () => {
  const a = await client(), b = await client();
  a.send({ t: 'create', name: 'Ana', mode: 'quick', level: 'easy' });
  const joined = await a.wait(m => m.t === 'joined');
  assert.match(joined.code, /^[A-Z]{4}$/);
  b.send({ t: 'join', code: joined.code.toLowerCase(), name: 'Beto' });
  await b.wait(m => m.t === 'joined');
  // anfitrião deixa uma vaga vazia e outra vira bot no começo
  a.send({ t: 'config', seat: 3, type: 'off' });
  b.send({ t: 'start' });                                       // quem não é anfitrião não começa
  const room = await a.wait(m => m.t === 'room' && m.room.seats[3].type === 'off');
  assert.equal(room.room.seats[1].name, 'Beto');
  a.send({ t: 'start' });
  const st = await b.wait(m => m.t === 'start');
  assert.equal(st.state.players[2].type, 'bot');
  assert.equal(st.state.players[3].type, 'off');
  // jogada fora da vez é recusada
  const other = st.state.turn === 0 ? b : a;
  other.send({ t: 'act', a: { type: 'roll' } });
  await other.wait(m => m.t === 'error' && /vez/.test(m.msg));
  // as duas pessoas jogam com a lógica do bot; Beto às vezes deixa o tempo esgotar
  let S = st.state, timeouts = 0, n = 0;
  const seats = { 0: a, 1: b }, rng = L.seeded(3);
  const drive = c => c.ws.on('message', d => {
    const m = JSON.parse(d);
    if (m.t !== 'update' && m.t !== 'start') return;
    if (c !== a) return;                                       // só um ouvinte decide, para não duplicar
    S = m.state; if (m.by === 'timeout') timeouts++;
    if (S.phase === 'over') return;
    const who = seats[S.turn];
    if (!who) return;                                          // vez do bot: o servidor joga
    if (S.turn === 1 && ++n % 7 === 0) return;                 // Beto "esquece" de jogar
    setTimeout(() => who.send({ t: 'act', a: botAction(S, rng) }), 5);
  });
  drive(a);
  if (seats[S.turn]) seats[S.turn].send({ t: 'act', a: botAction(S, rng) });
  const over = await a.wait(m => m.t === 'over', 110000);
  assert.ok(timeouts > 0, 'o tempo esgotou ao menos uma vez e o jogo seguiu');
  // conferência: a semente bate com o código lacrado e refaz a partida
  assert.equal(crypto.createHash('sha256').update(Buffer.from(over.seed, 'hex')).digest('hex'), st.commit);
  const key = Buffer.from(over.seed, 'hex'); let i = 0;
  const rr = () => crypto.createHmac('sha256', key).update(String(i++)).digest().readUInt32BE(0) / 4294967296;
  let s = L.createGame({ players: over.setup.players, mode: over.setup.mode, rng: rr });
  for (const x of over.log) s = L.apply(s, x, rr).state;
  assert.equal(i, over.draws);
  assert.deepEqual(s.players.map(p => p.pcs), S.players.map(p => p.pcs));
  assert.equal(s.winner, S.winner);
  // reação válida chega a todos; inválida é ignorada
  b.send({ t: 'react', text: 'Haha!' });
  const r1 = await a.wait(m => m.t === 'react');
  assert.deepEqual([r1.p, r1.text], [1, 'Haha!']);
  // reconexão: Beto volta com o mesmo identificador e recebe o estado
  const pidB = (await b.wait(m => m.t === 'joined')).pid;
  b.ws.close();
  const b2 = await client();
  b2.send({ t: 'hello', code: joined.code, pid: pidB });
  const sync = await b2.wait(m => m.t === 'sync');
  assert.equal(sync.state.winner, S.winner);
  // recarregou e perdeu o identificador: entra de novo com o código e o mesmo nome e volta pro lugar
  b2.ws.close();
  await new Promise(r => setTimeout(r, 100));
  const b3 = await client();
  b3.send({ t: 'join', code: joined.code, name: 'beto' });
  const back = await b3.wait(m => m.t === 'room');
  assert.equal(back.seat, 1, 'voltou para o lugar do Beto');
  await b3.wait(m => m.t === 'sync');
  // nome diferente, mas é a única vaga de alguém que caiu: também volta
  b3.ws.close();
  await new Promise(r => setTimeout(r, 100));
  const b4 = await client();
  b4.send({ t: 'join', code: joined.code, name: 'Outro nome' });
  assert.equal((await b4.wait(m => m.t === 'room')).seat, 1);
  // sala sem ninguém fora: quem chega depois não entra
  const c = await client();
  c.send({ t: 'join', code: joined.code, name: 'Zé' });
  assert.match((await c.wait(m => m.t === 'error')).msg, /já começou/);
  a.ws.close(); b4.ws.close(); c.ws.close();
  await new Promise(r => setTimeout(r, 100));
  assert.ok(rooms.size <= 1);
  server.close();
});
