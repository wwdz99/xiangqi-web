const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 33221;
const HOST = '0.0.0.0';

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database(path.join(__dirname, 'data.db'));
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    password TEXT NOT NULL
  )`);
});

const sessions = new Map(); // token -> username
const rooms = new Map(); // roomId -> room

function randId(prefix = 'room') {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function createToken() {
  return crypto.randomBytes(24).toString('hex');
}

function authFromReq(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token || !sessions.has(token)) return res.status(401).json({ error: '未登录' });
  req.username = sessions.get(token);
  next();
}

function cloneBoard(board) {
  return board.map((row) => row.map((c) => (c ? { ...c } : null)));
}

function initBoard() {
  const B = Array.from({ length: 10 }, () => Array(9).fill(null));
  const put = (x, y, t, color) => { B[y][x] = { t, color }; };
  const back = ['r', 'h', 'e', 'a', 'k', 'a', 'e', 'h', 'r'];
  back.forEach((t, x) => put(x, 0, t, 'b'));
  put(1, 2, 'c', 'b'); put(7, 2, 'c', 'b');
  [0, 2, 4, 6, 8].forEach((x) => put(x, 3, 'p', 'b'));

  back.forEach((t, x) => put(x, 9, t, 'r'));
  put(1, 7, 'c', 'r'); put(7, 7, 'c', 'r');
  [0, 2, 4, 6, 8].forEach((x) => put(x, 6, 'p', 'r'));
  return B;
}

function inBounds(x, y) { return x >= 0 && x < 9 && y >= 0 && y < 10; }
function enemy(c1, c2) { return c1 && c2 && c1 !== c2; }

function inPalace(x, y, color) {
  if (x < 3 || x > 5) return false;
  return color === 'r' ? y >= 7 && y <= 9 : y >= 0 && y <= 2;
}

function crossedRiver(y, color) {
  return color === 'r' ? y <= 4 : y >= 5;
}

function findKing(board, color) {
  for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
    const p = board[y][x];
    if (p && p.t === 'k' && p.color === color) return { x, y };
  }
  return null;
}

function kingsFacing(board) {
  const rk = findKing(board, 'r');
  const bk = findKing(board, 'b');
  if (!rk || !bk || rk.x !== bk.x) return false;
  const x = rk.x;
  const [y1, y2] = rk.y < bk.y ? [rk.y, bk.y] : [bk.y, rk.y];
  for (let y = y1 + 1; y < y2; y++) if (board[y][x]) return false;
  return true;
}

function rookLike(board, from, target, cannon = false) {
  if (from.x !== target.x && from.y !== target.y) return false;
  const dx = Math.sign(target.x - from.x);
  const dy = Math.sign(target.y - from.y);
  let x = from.x + dx, y = from.y + dy, blockers = 0;
  while (x !== target.x || y !== target.y) {
    if (board[y][x]) blockers++;
    x += dx; y += dy;
  }
  if (!cannon) return blockers === 0;
  return blockers;
}

function pieceAttacks(board, fx, fy, tx, ty) {
  const p = board[fy][fx];
  if (!p) return false;
  const dx = tx - fx, dy = ty - fy;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  if (p.t === 'r') return rookLike(board, { x: fx, y: fy }, { x: tx, y: ty }, false);
  if (p.t === 'c') {
    if (fx !== tx && fy !== ty) return false;
    const target = board[ty][tx];
    const blockers = rookLike(board, { x: fx, y: fy }, { x: tx, y: ty }, true);
    return target ? blockers === 1 : blockers === 0;
  }
  if (p.t === 'h') {
    if (!((adx === 2 && ady === 1) || (adx === 1 && ady === 2))) return false;
    const leg = adx === 2 ? { x: fx + dx / 2, y: fy } : { x: fx, y: fy + dy / 2 };
    return !board[leg.y][leg.x];
  }
  if (p.t === 'e') {
    if (adx !== 2 || ady !== 2) return false;
    const eye = { x: fx + dx / 2, y: fy + dy / 2 };
    if (board[eye.y][eye.x]) return false;
    if (p.color === 'r' && ty < 5) return false;
    if (p.color === 'b' && ty > 4) return false;
    return true;
  }
  if (p.t === 'a') return adx === 1 && ady === 1 && inPalace(tx, ty, p.color);
  if (p.t === 'k') {
    if (fx === tx && ady >= 1) {
      const tk = board[ty][tx];
      if (tk && tk.t === 'k' && tk.color !== p.color) {
        return rookLike(board, { x: fx, y: fy }, { x: tx, y: ty }, false);
      }
    }
    return adx + ady === 1 && inPalace(tx, ty, p.color);
  }
  if (p.t === 'p') {
    const fwd = p.color === 'r' ? -1 : 1;
    if (dy === fwd && dx === 0) return true;
    if (crossedRiver(fy, p.color) && dy === 0 && adx === 1) return true;
    return false;
  }
  return false;
}

function isInCheck(board, color) {
  const k = findKing(board, color);
  if (!k) return true;
  const opp = color === 'r' ? 'b' : 'r';
  for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
    const p = board[y][x];
    if (p && p.color === opp && pieceAttacks(board, x, y, k.x, k.y)) return true;
  }
  return kingsFacing(board);
}

function applyMove(board, move) {
  const b = cloneBoard(board);
  const piece = b[move.from.y][move.from.x];
  const captured = b[move.to.y][move.to.x];
  b[move.to.y][move.to.x] = piece;
  b[move.from.y][move.from.x] = null;
  return { board: b, captured };
}

function genPseudoMoves(board, x, y) {
  const p = board[y][x];
  if (!p) return [];
  const moves = [];
  const add = (tx, ty) => {
    if (!inBounds(tx, ty)) return;
    const t = board[ty][tx];
    if (!t || enemy(p.color, t.color)) moves.push({ from: { x, y }, to: { x: tx, y: ty } });
  };

  if (p.t === 'r' || p.t === 'c') {
    [[1,0],[-1,0],[0,1],[0,-1]].forEach(([dx, dy]) => {
      let cx = x + dx, cy = y + dy, jumped = false;
      while (inBounds(cx, cy)) {
        const t = board[cy][cx];
        if (p.t === 'r') {
          if (!t) moves.push({ from: { x, y }, to: { x: cx, y: cy } });
          else { if (enemy(p.color, t.color)) moves.push({ from: { x, y }, to: { x: cx, y: cy } }); break; }
        } else {
          if (!jumped) {
            if (!t) moves.push({ from: { x, y }, to: { x: cx, y: cy } });
            else jumped = true;
          } else if (t) {
            if (enemy(p.color, t.color)) moves.push({ from: { x, y }, to: { x: cx, y: cy } });
            break;
          }
        }
        cx += dx; cy += dy;
      }
    });
  } else if (p.t === 'h') {
    const jumps = [[2,1],[2,-1],[-2,1],[-2,-1],[1,2],[-1,2],[1,-2],[-1,-2]];
    for (const [dx, dy] of jumps) {
      const leg = Math.abs(dx) === 2 ? { x: x + dx / 2, y } : { x, y: y + dy / 2 };
      if (inBounds(leg.x, leg.y) && !board[leg.y][leg.x]) add(x + dx, y + dy);
    }
  } else if (p.t === 'e') {
    [[2,2],[2,-2],[-2,2],[-2,-2]].forEach(([dx,dy]) => {
      const tx = x + dx, ty = y + dy;
      const eye = { x: x + dx / 2, y: y + dy / 2 };
      if (!inBounds(tx, ty) || board[eye.y][eye.x]) return;
      if (p.color === 'r' && ty < 5) return;
      if (p.color === 'b' && ty > 4) return;
      add(tx, ty);
    });
  } else if (p.t === 'a') {
    [[1,1],[1,-1],[-1,1],[-1,-1]].forEach(([dx,dy]) => {
      const tx = x + dx, ty = y + dy;
      if (inPalace(tx, ty, p.color)) add(tx, ty);
    });
  } else if (p.t === 'k') {
    [[1,0],[-1,0],[0,1],[0,-1]].forEach(([dx,dy]) => {
      const tx = x + dx, ty = y + dy;
      if (inPalace(tx, ty, p.color)) add(tx, ty);
    });
    const opp = p.color === 'r' ? 'b' : 'r';
    const ok = findKing(board, opp);
    if (ok && ok.x === x) {
      let clear = true;
      const [y1, y2] = y < ok.y ? [y, ok.y] : [ok.y, y];
      for (let yy = y1 + 1; yy < y2; yy++) if (board[yy][x]) { clear = false; break; }
      if (clear) moves.push({ from: { x, y }, to: { x: ok.x, y: ok.y } });
    }
  } else if (p.t === 'p') {
    const fwd = p.color === 'r' ? -1 : 1;
    add(x, y + fwd);
    if (crossedRiver(y, p.color)) { add(x + 1, y); add(x - 1, y); }
  }

  return moves;
}

function legalMoves(board, color) {
  const ms = [];
  for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
    const p = board[y][x];
    if (!p || p.color !== color) continue;
    for (const m of genPseudoMoves(board, x, y)) {
      const after = applyMove(board, m).board;
      if (!isInCheck(after, color)) ms.push(m);
    }
  }
  return ms;
}

function equalMove(a, b) {
  return a.from.x === b.from.x && a.from.y === b.from.y && a.to.x === b.to.x && a.to.y === b.to.y;
}

function evaluate(board, aiColor) {
  const v = { k: 10000, r: 500, h: 300, e: 110, a: 110, c: 350, p: 70 };
  let s = 0;
  for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
    const p = board[y][x];
    if (!p) continue;
    let val = v[p.t] || 0;
    if (p.t === 'p' && crossedRiver(y, p.color)) val += 25;
    s += p.color === aiColor ? val : -val;
  }
  return s;
}

function minimax(board, side, aiColor, depth, alpha, beta) {
  if (depth === 0) return { score: evaluate(board, aiColor) };
  const moves = legalMoves(board, side);
  if (!moves.length) {
    if (isInCheck(board, side)) return { score: side === aiColor ? -99999 : 99999 };
    return { score: 0 };
  }
  const next = side === 'r' ? 'b' : 'r';
  let bestMove = moves[0];
  if (side === aiColor) {
    let best = -Infinity;
    for (const m of moves) {
      const nb = applyMove(board, m).board;
      const sc = minimax(nb, next, aiColor, depth - 1, alpha, beta).score;
      if (sc > best) { best = sc; bestMove = m; }
      alpha = Math.max(alpha, sc);
      if (beta <= alpha) break;
    }
    return { score: best, move: bestMove };
  }
  let best = Infinity;
  for (const m of moves) {
    const nb = applyMove(board, m).board;
    const sc = minimax(nb, next, aiColor, depth - 1, alpha, beta).score;
    if (sc < best) { best = sc; bestMove = m; }
    beta = Math.min(beta, sc);
    if (beta <= alpha) break;
  }
  return { score: best, move: bestMove };
}

function createRoom({ type = 'human', level = '小白', owner }) {
  const id = randId(type === 'ai' ? 'ai' : 'room');
  const room = {
    id,
    type,
    level,
    createdAt: Date.now(),
    owner: owner || null,
    players: { r: owner || null, b: type === 'ai' ? 'AI' : null },
    spectators: new Set(),
    board: initBoard(),
    turn: 'r',
    captured: { r: [], b: [] },
    history: [],
    status: type === 'ai' ? 'playing' : 'waiting',
    winner: null,
    endReason: null,
    timeControl: {
      enabled: false,
      perMoveSec: null,
      agreed: { r: null, b: null },
      turnDeadline: null,
      timer: null,
    },
    onlineUsers: new Set(),
  };
  rooms.set(id, room);
  return room;
}

function roomSummary(room) {
  const cnt = (room.players.r ? 1 : 0) + (room.players.b && room.players.b !== 'AI' ? 1 : 0);
  return {
    id: room.id,
    status: room.status,
    players: cnt,
    spectators: room.spectators.size,
    canBattle: room.type === 'human' && cnt < 2,
    canWatch: room.type === 'human' && cnt >= 2,
    type: room.type,
    level: room.level,
  };
}

function userHasActiveBattle(username, exceptRoomId = null) {
  for (const room of rooms.values()) {
    if (room.id === exceptRoomId) continue;
    if (room.status === 'ended') continue;
    if (room.players.r === username || room.players.b === username) return room.id;
  }
  return null;
}

function emitRooms() {
  const list = [...rooms.values()]
    .filter((r) => r.type === 'human')
    .map(roomSummary)
    .sort((a, b) => b.id.localeCompare(a.id));
  io.emit('rooms_update', list);
}

function maybeDestroyRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  if (room.status !== 'ended') return;
  const rOnline = room.players.r && room.onlineUsers.has(room.players.r);
  const bOnline = room.players.b && room.players.b !== 'AI' && room.onlineUsers.has(room.players.b);
  if (!rOnline && !bOnline) {
    clearRoomTimer(room);
    rooms.delete(roomId);
  }
}

function userSide(room, username) {
  if (room.players.r === username) return 'r';
  if (room.players.b === username) return 'b';
  return 'spectator';
}

function clearRoomTimer(room) {
  if (room.timeControl?.timer) {
    clearTimeout(room.timeControl.timer);
    room.timeControl.timer = null;
  }
}

function setRoomEnded(room, winner, reason) {
  room.status = 'ended';
  room.winner = winner;
  room.endReason = reason || null;
  clearRoomTimer(room);
  room.timeControl.turnDeadline = null;
}

function scheduleTurnTimer(room) {
  clearRoomTimer(room);
  if (!room.timeControl?.enabled || room.status !== 'playing') {
    room.timeControl.turnDeadline = null;
    return;
  }
  const sec = room.timeControl.perMoveSec;
  room.timeControl.turnDeadline = Date.now() + sec * 1000;
  room.timeControl.timer = setTimeout(() => handleTimeout(room.id), sec * 1000);
}

function maybeEnd(room) {
  const side = room.turn;
  const lm = legalMoves(room.board, side);
  if (lm.length) return false;
  if (isInCheck(room.board, side)) {
    setRoomEnded(room, side === 'r' ? 'b' : 'r', `${side === 'r' ? '红方' : '黑方'}无子可走，被将死`);
  } else {
    setRoomEnded(room, 'draw', '无子可走，和棋');
  }
  return true;
}

function pushState(room) {
  io.to(room.id).emit('room_state', {
    id: room.id,
    type: room.type,
    level: room.level,
    players: room.players,
    turn: room.turn,
    board: room.board,
    captured: room.captured,
    status: room.status,
    winner: room.winner,
    endReason: room.endReason,
    timeControl: {
      enabled: room.timeControl.enabled,
      perMoveSec: room.timeControl.perMoveSec,
      turnDeadline: room.timeControl.turnDeadline,
      agreed: room.timeControl.agreed,
    },
  });
}

function doMove(room, move, byUser, color) {
  const legal = legalMoves(room.board, color);
  if (!legal.find((m) => equalMove(m, move))) return { ok: false, error: '非法走子' };
  const piece = room.board[move.from.y][move.from.x];
  const { board: nb, captured } = applyMove(room.board, move);
  room.board = nb;
  if (captured) room.captured[color].push(captured);
  room.history.push({ move, piece, captured, by: byUser, color });
  room.turn = color === 'r' ? 'b' : 'r';
  room.status = 'playing';
  room.endReason = null;

  const gaveCheck = isInCheck(room.board, room.turn);
  io.to(room.id).emit('move_event', {
    capture: !!captured,
    check: gaveCheck,
    color,
    by: byUser,
  });

  maybeEnd(room);
  if (room.status === 'playing') scheduleTurnTimer(room);
  pushState(room);
  emitRooms();
  return { ok: true };
}

function maybeAiMove(room) {
  if (room.type !== 'ai' || room.status !== 'playing' || room.turn !== 'b') return;
  const depth = room.level === '小白' ? 1 : room.level === '爱好者' ? 2 : 3;
  setTimeout(() => {
    if (room.status !== 'playing' || room.turn !== 'b') return;
    const mm = minimax(room.board, 'b', 'b', depth, -Infinity, Infinity);
    if (!mm.move) return;
    doMove(room, mm.move, 'AI', 'b');
  }, 350);
}

function handleTimeout(roomId) {
  const room = rooms.get(roomId);
  if (!room || room.status !== 'playing' || !room.timeControl.enabled) return;
  const side = room.turn;
  const legal = legalMoves(room.board, side);
  if (!legal.length) {
    if (isInCheck(room.board, side)) {
      setRoomEnded(room, side === 'r' ? 'b' : 'r', `${side === 'r' ? '红方' : '黑方'}超时且无子可走，判负`);
    } else {
      setRoomEnded(room, 'draw', '超时时无子可走，和棋');
    }
    pushState(room);
    emitRooms();
    return;
  }
  const randomMove = legal[Math.floor(Math.random() * legal.length)];
  const by = side === 'r' ? room.players.r : room.players.b;
  doMove(room, randomMove, by || 'system', side);
  io.to(room.id).emit('error_msg', `${side === 'r' ? '红方' : '黑方'}超时，系统已随机走子`);
  if (room.type === 'ai') maybeAiMove(room);
}

app.post('/api/register', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: '用户名和密码不能为空' });
    if (String(password).length < 6) return res.status(400).json({ error: '密码至少6位' });

    const passwordHash = await bcrypt.hash(String(password), 10);
    db.run('INSERT INTO users(username,password) VALUES (?,?)', [username, passwordHash], (err) => {
      if (err) return res.status(400).json({ error: '用户名已存在' });
      res.json({ ok: true });
    });
  } catch (e) {
    res.status(500).json({ error: '注册失败，请稍后重试' });
  }
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  db.get('SELECT username,password FROM users WHERE username=?', [username], async (err, row) => {
    if (err || !row) return res.status(401).json({ error: '用户名或密码错误' });

    const stored = row.password || '';
    let ok = false;

    if (stored.startsWith('$2a$') || stored.startsWith('$2b$') || stored.startsWith('$2y$')) {
      ok = await bcrypt.compare(String(password || ''), stored);
    } else {
      // 兼容旧数据（明文），首次成功登录后自动升级为哈希
      ok = stored === password;
      if (ok) {
        const newHash = await bcrypt.hash(String(password || ''), 10);
        db.run('UPDATE users SET password=? WHERE username=?', [newHash, username]);
      }
    }

    if (!ok) return res.status(401).json({ error: '用户名或密码错误' });

    const token = createToken();
    sessions.set(token, username);
    res.json({ ok: true, token, username });
  });
});

app.get('/api/rooms', authFromReq, (_req, res) => {
  res.json([...rooms.values()].filter((r) => r.type === 'human').map(roomSummary));
});

app.get('/api/my-active-room', authFromReq, (req, res) => {
  for (const room of rooms.values()) {
    if (room.status === 'ended') continue;
    if (room.players.r === req.username || room.players.b === req.username) {
      return res.json({ roomId: room.id, type: room.type, status: room.status });
    }
  }
  res.json({ roomId: null });
});

app.post('/api/rooms', authFromReq, (req, res) => {
  const room = createRoom({ type: 'human', owner: req.username });
  emitRooms();
  res.json({ roomId: room.id });
});

app.post('/api/ai-room', authFromReq, (req, res) => {
  const level = ['小白', '爱好者', '大师'].includes(req.body?.level) ? req.body.level : '小白';
  const room = createRoom({ type: 'ai', owner: req.username, level });
  res.json({ roomId: room.id, level });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const username = token && sessions.get(token);
  if (!username) return next(new Error('unauthorized'));
  socket.username = username;
  next();
});

io.on('connection', (socket) => {
  socket.on('list_rooms', () => {
    socket.emit('rooms_update', [...rooms.values()].filter((r) => r.type === 'human').map(roomSummary));
  });

  socket.on('join_room', ({ roomId, mode }) => {
    const room = rooms.get(roomId);
    if (!room) return socket.emit('error_msg', '房间不存在');
    const uname = socket.username;

    if (room.type === 'human') {
      const currentSide = userSide(room, uname);
      if (mode === 'play' && currentSide === 'spectator') {
        const activeRoom = userHasActiveBattle(uname, room.id);
        if (activeRoom) return socket.emit('error_msg', `你正在房间 ${activeRoom} 对战，不能同时参战其他房间`);
        if (!room.players.r) room.players.r = uname;
        else if (!room.players.b) room.players.b = uname;
        else return socket.emit('error_msg', '房间已满，只能观战');
      } else if (mode === 'watch' && currentSide === 'spectator') {
        room.spectators.add(uname);
      }
      if (room.players.r && room.players.b && !room.timeControl.enabled) {
        room.status = 'waiting'; // 等双方同意步时
      }
    }

    if (room.type === 'ai') {
      if (room.players.r !== uname) return socket.emit('error_msg', 'AI房间仅房主可进入');
      const activeRoom = userHasActiveBattle(uname, room.id);
      if (activeRoom) return socket.emit('error_msg', `你正在房间 ${activeRoom} 对战，不能同时参战其他房间`);
      room.status = 'playing';
      if (!room.timeControl.enabled) scheduleTurnTimer(room);
    }

    socket.join(roomId);
    socket.data.roomId = roomId;
    room.onlineUsers.add(uname);
    socket.emit('joined_room', { roomId, side: userSide(room, uname), username: uname, type: room.type });
    pushState(room);
    emitRooms();
  });

  socket.on('make_move', ({ roomId, from, to }) => {
    const room = rooms.get(roomId);
    if (!room || room.status === 'ended') return;
    if (room.status !== 'playing') return socket.emit('error_msg', '对局尚未开始，请先完成步时设置');
    const uname = socket.username;
    const side = userSide(room, uname);
    if (side !== 'r' && side !== 'b') return socket.emit('error_msg', '观战者不能走子');
    if (room.turn !== side) return socket.emit('error_msg', '还没轮到你');
    const ret = doMove(room, { from, to }, uname, side);
    if (!ret.ok) return socket.emit('error_msg', ret.error);
    maybeAiMove(room);
  });

  socket.on('undo', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || !room.history.length || room.status === 'ended') return;
    const uname = socket.username;
    const side = userSide(room, uname);
    if (side !== 'r' && side !== 'b') return;
    const last = room.history[room.history.length - 1];
    if (last.by !== uname) return socket.emit('error_msg', '只能悔自己的上一步');
    if (room.turn === side) return socket.emit('error_msg', '对方已走，不能悔棋');

    const { from, to } = last.move;
    room.board[from.y][from.x] = last.piece;
    room.board[to.y][to.x] = last.captured || null;
    if (last.captured) room.captured[last.color].pop();
    room.history.pop();
    room.turn = side;
    room.status = 'playing';
    room.winner = null;
    room.endReason = null;
    if (room.timeControl.enabled) scheduleTurnTimer(room);
    pushState(room);
  });

  socket.on('resign', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || room.status === 'ended') return;
    const uname = socket.username;
    const side = userSide(room, uname);
    if (side !== 'r' && side !== 'b') return;
    const winner = side === 'r' ? 'b' : 'r';
    setRoomEnded(room, winner, `${side === 'r' ? '红方' : '黑方'}认输`);
    pushState(room);
    emitRooms();
  });

  socket.on('set_time_control', ({ roomId, minutes }) => {
    const room = rooms.get(roomId);
    if (!room || room.type !== 'human' || room.status === 'ended') return;
    const uname = socket.username;
    const side = userSide(room, uname);
    if (side !== 'r' && side !== 'b') return;
    const m = Number(minutes);
    if (![1, 2, 3, 4, 5].includes(m)) return socket.emit('error_msg', '步时需在1-5分钟');

    room.timeControl.agreed[side] = m;
    if (room.timeControl.agreed.r && room.timeControl.agreed.b) {
      if (room.timeControl.agreed.r !== room.timeControl.agreed.b) {
        room.timeControl.agreed = { r: null, b: null };
        io.to(room.id).emit('error_msg', '双方步时不一致，请重新选择');
      } else {
        room.timeControl.enabled = true;
        room.timeControl.perMoveSec = room.timeControl.agreed.r * 60;
        room.status = 'playing';
        scheduleTurnTimer(room);
      }
    }
    pushState(room);
    emitRooms();
  });

  socket.on('leave_room', ({ roomId }) => {
    const room = rooms.get(roomId);
    const uname = socket.username;
    if (!room) {
      socket.leave(roomId);
      socket.data.roomId = null;
      return socket.emit('left_room', { destroyed: false });
    }

    const side = userSide(room, uname);
    if (room.status === 'playing' && (side === 'r' || side === 'b')) {
      return socket.emit('error_msg', '棋局进行中，不能退出房间');
    }

    room.spectators.delete(uname);
    room.onlineUsers.delete(uname);
    socket.leave(roomId);
    socket.data.roomId = null;

    if (room.owner === uname && room.type === 'human' && room.status !== 'playing') {
      clearRoomTimer(room);
      rooms.delete(roomId);
      io.to(roomId).emit('room_closed', '房主退出，房间已销毁');
      emitRooms();
      return socket.emit('left_room', { destroyed: true });
    }

    if (room.status !== 'playing') {
      if (room.players.r === uname) room.players.r = null;
      if (room.players.b === uname) room.players.b = null;
      if (!room.players.r && !room.players.b) {
        clearRoomTimer(room);
        rooms.delete(roomId);
        emitRooms();
        return socket.emit('left_room', { destroyed: true });
      }
      if (!room.players.r || !room.players.b) room.status = 'waiting';
    }

    pushState(room);
    emitRooms();
    socket.emit('left_room', { destroyed: false });
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;
    room.spectators.delete(socket.username);
    room.onlineUsers.delete(socket.username);
    maybeDestroyRoom(roomId);
    emitRooms();
  });
});

app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

server.listen(PORT, HOST, () => {
  console.log(`Xiangqi server running on ${HOST}:${PORT}`);
});
