// Ludo Arena — servidor online.
// Serve a página do jogo e as salas pela mesma porta (WebSocket em /ws).
// O servidor é quem manda: roda as mesmas regras (rules.js), rola o dado e valida cada jogada.
//
// Dado verificável: no começo da partida o servidor manda o "código lacrado" (SHA-256 da semente).
// No fim revela a semente e a lista de jogadas; o navegador refaz a partida e confere se dá igual.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as L from '../rules.js';
import { botAction } from '../ai.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 8080;
const TURN_MS = +process.env.TURN_MS || 10000;     // tempo de cada jogada de uma pessoa (10 s)
const DECIDE_MS = +process.env.DECIDE_MS || 10000; // tempo para decidir entre andar e usar o Re-rolar (10 s)
const PACE = +process.env.BOT_PACE || 1;            // 1 = ritmo normal (testes usam menos)
const AWAY_MS = 3000 * PACE;                        // pessoa desconectada: bot joga por ela depois disso
const BOT_MS = { roll: 900 * PACE, move: 650 * PACE };
const REACTS = ['Haha!', 'Boa!', 'Foi mal', 'Volta aqui!', 'Que sorte…', 'Grrr'];
const LEVELS = ['easy', 'medium', 'hard'];
const DEFAULT_BOT = ['Brasa', 'Broto', 'Sol', 'Gota'];

/* ---------------- arquivos do jogo ---------------- */
const FILES = { '/': 'index.html', '/index.html': 'index.html', '/rules.js': 'rules.js', '/ai.js': 'ai.js', '/progress.js': 'progress.js' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  const f = FILES[url.pathname];
  if (!f) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
  fs.readFile(path.join(ROOT, f), (err, data) => {
    if (err) { res.writeHead(500); return res.end('erro'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)], 'cache-control': 'no-cache' });
    res.end(data);
  });
});

/* ---------------- sorteio verificável ---------------- */
export function fairRng(seedHex) {
  const key = Buffer.from(seedHex, 'hex');
  let n = 0;
  const rng = () => crypto.createHmac('sha256', key).update(String(n++)).digest().readUInt32BE(0) / 4294967296;
  rng.count = () => n;
  return rng;
}
const sha256 = hex => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');

/* ---------------- salas ---------------- */
const rooms = new Map();          // código -> sala
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
function newCode() {
  for (;;) { let c = ''; for (let i = 0; i < 4; i++) c += ALPHA[crypto.randomInt(ALPHA.length)]; if (!rooms.has(c)) return c; }
}
const clean = (s, n = 14) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);

function publicRoom(r) {
  return {
    code: r.code, mode: r.mode, powers: r.powers, level: r.level, phase: r.phase, host: r.host,
    seats: r.seats.map(x => ({ type: x.type, name: x.name, connected: x.pid ? r.socks.has(x.pid) : null, me: false })),
  };
}
function send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcast(r, msg) { for (const ws of r.socks.values()) send(ws, msg); }
function seatOf(r, pid) { return r.seats.findIndex(x => x.pid === pid); }
function sendRoom(r) {
  for (const [pid, ws] of r.socks) send(ws, { t: 'room', room: publicRoom(r), seat: seatOf(r, pid), host: r.hostPid === pid });
}

function startGame(r) {
  const players = r.seats.map((x, i) => ({
    name: x.type === 'human' ? x.name : x.type === 'open' || x.type === 'bot' ? DEFAULT_BOT[i] : '',
    type: x.type === 'human' ? 'human' : x.type === 'off' ? 'off' : 'bot',
  }));
  r.seats.forEach((x, i) => { if (x.type === 'open') { x.type = 'bot'; x.name = DEFAULT_BOT[i]; } });
  r.seed = crypto.randomBytes(32).toString('hex');
  r.commit = sha256(r.seed);
  r.rng = fairRng(r.seed);
  r.setup = { players, mode: r.mode, powers: r.powers };
  r.S = L.createGame({ players, mode: r.mode, rng: r.rng, powers: r.powers });
  r.autoSeat = -1;
  r.log = [];
  r.phase = 'play';
  sendRoom(r);
  tick(r);
  broadcast(r, { t: 'start', state: r.S, commit: r.commit, setup: r.setup, left: r.deadline - Date.now() });
}

// Agenda a próxima coisa automática: jogada de bot, tempo esgotado ou pessoa ausente
// Tempo que os celulares levam animando a última jogada: o relógio da pessoa só começa depois disso
const ANIM = { roll: 900, enter: 300, home: 300, capture: 950, blocked: 950, card: 750, handFull: 300, useShield: 950, useTurbo: 350, useFreeze: 1050, useReroll: 750, skip: 1250, noMove: 850, threeSixes: 950 };
function animMs(events) {
  let ms = 0;
  for (const e of events || []) ms += e.t === 'step' ? (e.to - e.from) * 170 : ANIM[e.t] || 0;
  return Math.min(ms, 7000) * PACE;
}
function tick(r, extra = 0) {
  clearTimeout(r.timer); r.deadline = 0;
  if (r.phase !== 'play') return;
  const S = r.S, x = r.seats[S.turn];
  if (S.phase === 'over') return;               // o fim é avisado depois da última jogada (em apply)
  const isBot = r.S.players[S.turn].type === 'bot';
  const away = !isBot && !r.socks.has(x.pid);
  const auto = !isBot && r.autoSeat === S.turn;   // estourou o tempo nesta vez: o resto é automático
  // escolha entre andar e usar o Re-rolar: 10 s; se não escolher, anda (sem marcar a pessoa como ausente)
  const lg = !isBot && !away && !auto && S.phase === 'move' ? L.legalActions(S) : [];
  const decide = lg.some(a => a.card === 'reroll') && lg.some(a => a.type === 'move');
  const ms = (isBot || auto ? BOT_MS[S.phase] || 800 : away ? AWAY_MS : decide ? Math.min(TURN_MS, DECIDE_MS) : TURN_MS) + extra;
  r.deadline = Date.now() + ms;
  r.timer = setTimeout(() => {
    if (r.phase !== 'play' || r.S !== S) return;
    // jogando por uma pessoa (tempo esgotado ou fora), o jogo só rola e anda: não gasta as cartas dela
    const a = botAction(S, Math.random, isBot ? { level: r.level } : { level: 'medium', uses: [] });
    if (!isBot && !away && !auto && !decide) r.autoSeat = S.turn;
    apply(r, a, isBot ? 'bot' : away ? 'away' : auto ? 'auto' : decide ? 'decide' : 'timeout');
  }, ms);
}

function apply(r, a, by) {
  let res;
  try { res = L.apply(r.S, a, r.rng); } catch (e) { return false; }
  r.log.push(a);
  if (by === 'you' || res.state.turn !== r.autoSeat) r.autoSeat = -1;
  if (by === 'decide') r.autoSeat = -1;
  r.S = res.state;
  r.last = Date.now();
  tick(r, animMs(res.events));
  broadcast(r, { t: 'update', events: res.events, state: r.S, by, auto: r.autoSeat === r.S.turn, left: r.deadline ? r.deadline - Date.now() : 0 });
  if (r.S.phase === 'over') finish(r);
  return true;
}

function finish(r) {
  if (r.phase !== 'play') return;
  r.phase = 'over'; clearTimeout(r.timer);
  broadcast(r, { t: 'over', seed: r.seed, commit: r.commit, log: r.log, setup: r.setup, draws: r.rng.count() });
  sendRoom(r);
}

/* ---------------- mensagens ---------------- */
// Põe a pessoa de volta no lugar dela (mesmo identificador) e manda o estado atual
function rejoin(r, ws, pid) {
  attach(r, ws, pid);
  send(ws, { t: 'joined', code: r.code, pid });
  sendRoom(r);
  if (r.phase !== 'lobby') send(ws, { t: 'sync', state: r.S, commit: r.commit, setup: r.setup, left: r.deadline ? r.deadline - Date.now() : 0 });
  if (r.phase === 'over') send(ws, { t: 'over', seed: r.seed, commit: r.commit, log: r.log, setup: r.setup, draws: r.rng.count() });
  if (r.phase === 'play') tick(r);
}
// Quem entra com o código numa sala onde já tem lugar: mesmo aparelho, mesmo nome, ou a única vaga de alguém que caiu
function findSeat(r, msg) {
  const off = r.seats.map((x, i) => i).filter(i => r.seats[i].type === 'human' && r.seats[i].pid && !r.socks.has(r.seats[i].pid));
  const byPid = r.seats.findIndex(x => x.pid && x.pid === msg.oldPid);
  if (byPid >= 0) return byPid;
  const nm = clean(msg.name).toLowerCase();
  const byName = off.find(i => r.seats[i].name.toLowerCase() === nm);
  if (byName !== undefined) return byName;
  if (r.phase !== 'lobby' && off.length === 1) return off[0];
  return -1;
}

function handle(ws, msg) {
  const t = msg && msg.t;
  if (t === 'hello') { // reconexão automática
    const r = rooms.get(String(msg.code || '').toUpperCase());
    if (!r || seatOf(r, msg.pid) < 0) return send(ws, { t: 'gone' });
    return rejoin(r, ws, msg.pid);
  }
  if (t === 'create') {
    const code = newCode(), pid = ws.pid;
    const r = { code, mode: msg.mode === 'quick' ? 'quick' : 'classic', powers: msg.powers !== false, level: LEVELS.includes(msg.level) ? msg.level : 'medium',
      phase: 'lobby', hostPid: pid, host: 0, socks: new Map(), last: Date.now(),
      seats: [{ type: 'human', name: clean(msg.name) || 'Anfitrião', pid }, { type: 'open', name: '', pid: null }, { type: 'open', name: '', pid: null }, { type: 'open', name: '', pid: null }] };
    rooms.set(code, r);
    attach(r, ws, pid);
    send(ws, { t: 'joined', code, pid });
    return sendRoom(r);
  }
  if (t === 'join') {
    const r = rooms.get(String(msg.code || '').toUpperCase().trim());
    if (!r) return send(ws, { t: 'error', msg: 'Sala não encontrada. Confira o código.' });
    const back = findSeat(r, msg);
    if (back >= 0) return rejoin(r, ws, r.seats[back].pid);
    if (r.phase !== 'lobby') return send(ws, { t: 'error', msg: 'Essa partida já começou. Para voltar ao seu lugar, entre com o mesmo nome que você usou.' });
    const i = r.seats.findIndex(x => x.type === 'open');
    if (i < 0) return send(ws, { t: 'error', msg: 'A sala está cheia.' });
    r.seats[i] = { type: 'human', name: clean(msg.name) || 'Jogador ' + (i + 1), pid: ws.pid };
    attach(r, ws, ws.pid);
    send(ws, { t: 'joined', code: r.code, pid: ws.pid });
    return sendRoom(r);
  }
  const r = ws.room && rooms.get(ws.room);
  if (!r) return;
  const seat = seatOf(r, ws.pid), isHost = r.hostPid === ws.pid;
  r.last = Date.now();
  if (t === 'config' && isHost && r.phase === 'lobby') {
    if (msg.mode) r.mode = msg.mode === 'quick' ? 'quick' : 'classic';
    if (typeof msg.powers === 'boolean') r.powers = msg.powers;
    if (LEVELS.includes(msg.level)) r.level = msg.level;
    if (Number.isInteger(msg.seat) && msg.seat > 0 && msg.seat < 4 && ['open', 'off'].includes(msg.type) && r.seats[msg.seat].type !== 'human') r.seats[msg.seat].type = msg.type;
    return sendRoom(r);
  }
  if (t === 'kick' && isHost && r.phase === 'lobby' && msg.seat > 0 && r.seats[msg.seat]?.type === 'human') {
    const pid = r.seats[msg.seat].pid; r.seats[msg.seat] = { type: 'open', name: '', pid: null };
    send(r.socks.get(pid), { t: 'gone' }); r.socks.delete(pid);
    return sendRoom(r);
  }
  if (t === 'start' && isHost && (r.phase === 'lobby' || r.phase === 'over')) {
    const n = r.seats.filter(x => x.type !== 'off').length;
    if (n < 2) return send(ws, { t: 'error', msg: 'Precisa de pelo menos 2 jogadores (pessoas ou bots).' });
    return startGame(r);
  }
  if (t === 'act' && r.phase === 'play') {
    if (seat !== r.S.turn || r.S.players[seat].type !== 'human') return send(ws, { t: 'error', msg: 'Não é sua vez.' });
    if (!L.isLegal(r.S, msg.a || {})) return send(ws, { t: 'error', msg: 'Jogada inválida.', resync: true, state: r.S });
    return apply(r, msg.a, 'you');
  }
  if (t === 'react' && seat >= 0 && REACTS.includes(msg.text)) {
    const now = Date.now();
    if (now - (ws.lastReact || 0) < 1200) return;
    ws.lastReact = now;
    return broadcast(r, { t: 'react', p: seat, text: msg.text });
  }
  if (t === 'leave') {
    r.socks.delete(ws.pid); ws.room = null;
    if (r.phase === 'lobby' && seat > 0) r.seats[seat] = { type: 'open', name: '', pid: null };
    if (!r.socks.size) { clearTimeout(r.timer); rooms.delete(r.code); return; }
    if (r.hostPid === ws.pid) { const h = r.seats.find(x => x.pid && r.socks.has(x.pid)); if (h) { r.hostPid = h.pid; r.host = r.seats.indexOf(h); } }
    sendRoom(r);
    if (r.phase === 'play') tick(r);
  }
}
function attach(r, ws, pid) {
  const old = r.socks.get(pid);
  if (old && old !== ws) { old.room = null; try { old.close(4000, 'outra aba'); } catch (e) {} }
  ws.pid = pid; ws.room = r.code; r.socks.set(pid, ws);
  r.host = Math.max(0, seatOf(r, r.hostPid));
}

/* ---------------- conexões ---------------- */
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', ws => {
  ws.pid = crypto.randomBytes(12).toString('hex');
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', data => {
    let msg; try { msg = JSON.parse(data); } catch (e) { return; }
    if (msg.t === 'hello' && typeof msg.pid === 'string' && /^[a-f0-9]{24}$/.test(msg.pid)) ws.pid = msg.pid;
    try { handle(ws, msg); } catch (e) { console.error(e); }
  });
  ws.on('close', () => {
    const r = ws.room && rooms.get(ws.room);
    if (!r || r.socks.get(ws.pid) !== ws) return;
    r.socks.delete(ws.pid);
    if (r.phase === 'lobby' && seatOf(r, ws.pid) > 0) { /* guarda o lugar por um tempo para reconectar */ }
    sendRoom(r);
    if (r.phase === 'play') tick(r);
  });
  send(ws, { t: 'welcome', pid: ws.pid });
});
// mantém conexões vivas (e o Render acordado durante a partida) e limpa salas paradas
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 25000).unref();
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) if (now - r.last > 3 * 3600e3 || (!r.socks.size && now - r.last > 20 * 60e3)) { clearTimeout(r.timer); rooms.delete(code); }
}, 60000).unref();

if (process.env.NODE_ENV !== 'test') server.listen(PORT, () => console.log(`Ludo Arena no ar na porta ${PORT}`));
export { server, rooms, tick };
