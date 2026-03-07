const state = {
  token: localStorage.getItem('token') || '',
  username: localStorage.getItem('username') || '',
  socket: null,
  roomId: null,
  room: null,
  side: 'spectator',
  selected: null,
  possible: [],
  tickTimer: null,
  myActiveRoomId: null,
};

const pieceName = {
  k: { r: '帅', b: '将' },
  a: { r: '仕', b: '士' },
  e: { r: '相', b: '象' },
  h: { r: '马', b: '马' },
  r: { r: '车', b: '车' },
  c: { r: '炮', b: '炮' },
  p: { r: '兵', b: '卒' },
};

const $ = (id) => document.getElementById(id);

let audioCtx = null;
function ensureAudioCtx() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function playMoveSound() {
  const ctx = ensureAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(420, now);
  osc.frequency.exponentialRampToValueAtTime(230, now + 0.08);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.18, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.10);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.11);
}

function speakCN(text) {
  if (!('speechSynthesis' in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 1.0;
    u.pitch = 1.0;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch (_) {}
}

function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 1800);
}

async function api(path, method = 'GET', body) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

function switchView(v) {
  ['authView', 'registerView', 'lobbyView', 'roomView'].forEach((id) => $(id).classList.add('hidden'));
  $(v).classList.remove('hidden');
}

function refreshAuthUI() {
  const badge = $('userBadge');
  const logoutTop = $('logoutBtnTop');
  if (state.token && state.username) {
    badge.classList.remove('hidden');
    logoutTop.classList.remove('hidden');
    badge.textContent = `已登录：${state.username}`;
    switchView('lobbyView');
    connectSocket();
    loadRooms();
  } else {
    badge.classList.add('hidden');
    logoutTop.classList.add('hidden');
    switchView('authView');
  }
}

function logout() {
  state.token = '';
  state.username = '';
  state.roomId = null;
  state.room = null;
  localStorage.removeItem('token');
  localStorage.removeItem('username');
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
  if (state.tickTimer) {
    clearInterval(state.tickTimer);
    state.tickTimer = null;
  }
  refreshAuthUI();
}

async function login(username, password) {
  const ret = await api('/api/login', 'POST', { username, password });
  state.token = ret.token;
  state.username = ret.username;
  localStorage.setItem('token', state.token);
  localStorage.setItem('username', state.username);
  refreshAuthUI();
}

async function register(username, password) {
  await api('/api/register', 'POST', { username, password });
  showToast('注册成功，请登录');
  switchView('authView');
}

function connectSocket() {
  if (state.socket) state.socket.disconnect();
  state.socket = io({ auth: { token: state.token } });
  state.socket.on('connect', () => state.socket.emit('list_rooms'));
  state.socket.on('rooms_update', renderRooms);
  state.socket.on('joined_room', ({ roomId, side, type }) => {
    state.roomId = roomId;
    state.side = side;
    state.selected = null;
    state.possible = [];
    switchView('roomView');
    $('roomTitle').textContent = `${type === 'ai' ? '人机' : '人人'}对战 - ${roomId}`;
  });
  state.socket.on('room_state', (room) => {
    state.room = room;
    renderRoom();
  });
  state.socket.on('left_room', ({ destroyed }) => {
    state.roomId = null;
    state.room = null;
    state.side = 'spectator';
    switchView('lobbyView');
    loadRooms();
    showToast(destroyed ? '已退出，房间已销毁' : '已退出房间');
  });
  state.socket.on('room_closed', (msg) => {
    showToast(msg || '房间已关闭');
    state.roomId = null;
    state.room = null;
    state.side = 'spectator';
    switchView('lobbyView');
    loadRooms();
  });
  state.socket.on('move_event', ({ capture, check }) => {
    playMoveSound();
    if (capture) speakCN('吃');
    if (check) setTimeout(() => speakCN('将军'), capture ? 380 : 0);
  });
  state.socket.on('error_msg', (m) => showToast(m));
}

async function loadRooms() {
  const [list, active] = await Promise.all([
    api('/api/rooms'),
    api('/api/my-active-room')
  ]);
  state.myActiveRoomId = active.roomId || null;
  renderResumeBar(active);
  renderRooms(list);
}

function renderResumeBar(active) {
  const bar = $('resumeBar');
  const text = $('resumeText');
  if (active?.roomId) {
    bar.classList.remove('hidden');
    text.textContent = `你有进行中的对局：${active.roomId}`;
  } else {
    bar.classList.add('hidden');
    text.textContent = '';
  }
}

function renderRooms(list) {
  const el = $('roomsList');
  el.innerHTML = '';
  if (!list || !list.length) {
    el.innerHTML = '<p class="muted">暂无房间，创建一个吧。</p>';
    return;
  }
  list.forEach((r) => {
    const item = document.createElement('div');
    item.className = 'room-item';
    item.innerHTML = `<div><b>${r.id}</b><div class="muted">状态:${r.status} | 玩家:${r.players}/2 | 观战:${r.spectators}</div></div>`;
    const ops = document.createElement('div');
    ops.className = 'ops';
    if (r.canBattle) {
      const b = document.createElement('button');
      b.textContent = '对战';
      b.onclick = () => state.socket.emit('join_room', { roomId: r.id, mode: 'play' });
      ops.appendChild(b);
    }
    if (r.canWatch) {
      const w = document.createElement('button');
      w.className = 'ghost';
      w.textContent = '观战';
      w.onclick = () => state.socket.emit('join_room', { roomId: r.id, mode: 'watch' });
      ops.appendChild(w);
    }
    item.appendChild(ops);
    el.appendChild(item);
  });
}

function charOf(p) { return pieceName[p.t][p.color]; }

function asViewPos(x, y) {
  if (state.side === 'b') return { x: 8 - x, y: 9 - y };
  return { x, y };
}
function fromViewPos(vx, vy) {
  if (state.side === 'b') return { x: 8 - vx, y: 9 - vy };
  return { x: vx, y: vy };
}

function canControlPiece(p) {
  return p && (state.side === 'r' || state.side === 'b') && p.color === state.side && state.room.turn === state.side && state.room.status === 'playing';
}

function possibleMovesFrom(from) {
  const ms = [];
  for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
    const p = state.room.board[y][x];
    if (!p || p.color !== state.side) continue;
    if (x !== from.x || y !== from.y) continue;
    for (let ty = 0; ty < 10; ty++) for (let tx = 0; tx < 9; tx++) {
      if (tx === x && ty === y) continue;
      ms.push({ from: { x, y }, to: { x: tx, y: ty } });
    }
  }
  return ms;
}

function renderCaptured() {
  const red = $('capturedRed');
  const black = $('capturedBlack');
  red.innerHTML = '';
  black.innerHTML = '';

  const redList = state.room.captured.r || [];
  const blackList = state.room.captured.b || [];

  redList.forEach((p) => {
    const s = document.createElement('span');
    s.className = `cap ${p.color}`;
    s.textContent = charOf(p);
    red.appendChild(s);
  });
  blackList.forEach((p) => {
    const s = document.createElement('span');
    s.className = `cap ${p.color}`;
    s.textContent = charOf(p);
    black.appendChild(s);
  });
}

function renderTimerInfo() {
  const el = $('timerInfo');
  const room = state.room;
  if (!room || !room.timeControl) {
    el.textContent = '';
    return;
  }

  if (!room.timeControl.enabled) {
    const mine = state.side === 'r' || state.side === 'b' ? room.timeControl.agreed?.[state.side] : null;
    const r = room.timeControl.agreed?.r || '-';
    const b = room.timeControl.agreed?.b || '-';
    el.textContent = `未生效：红方=${r} 分钟，黑方=${b} 分钟${mine ? `（你已选择 ${mine} 分钟）` : ''}`;
    return;
  }

  if (!room.timeControl.turnDeadline || room.status !== 'playing') {
    el.textContent = `每步 ${Math.floor((room.timeControl.perMoveSec || 0) / 60)} 分钟 ｜ 对局已结束`;
    return;
  }

  const sec = room.timeControl.perMoveSec || 0;
  const leftMs = Math.max(0, (room.timeControl.turnDeadline || 0) - Date.now());
  const left = Math.ceil(leftMs / 1000);
  const m = Math.floor(left / 60);
  const s = String(left % 60).padStart(2, '0');
  const sideTxt = room.turn === 'r' ? '红方' : '黑方';
  el.textContent = `每步 ${Math.floor(sec / 60)} 分钟 ｜ ${sideTxt}剩余：${m}:${s}`;
}

function renderRoom() {
  if (!state.room) return;
  const room = state.room;
  const sideTxt = state.side === 'spectator' ? '观战' : state.side === 'r' ? '红方' : '黑方';
  const turnTxt = room.turn === 'r' ? '红方' : '黑方';
  const statusTxt = room.status === 'waiting' ? '等待开始（请双方选择步时）' : room.status === 'playing' ? '对局中' : '已结束';
  $('roomStatus').textContent = `当前身份：${sideTxt} ｜ 当前行棋：${turnTxt} ｜ 状态：${statusTxt}${room.winner ? ` ｜ 结果：${room.winner === 'draw' ? '和棋' : room.winner === 'r' ? '红胜' : '黑胜'}` : ''}${room.endReason ? ` ｜ ${room.endReason}` : ''}`;

  renderTimerInfo();

  const boardEl = $('board');
  boardEl.innerHTML = '';

  const river = document.createElement('div');
  river.className = 'river';
  river.textContent = state.side === 'b' ? '汉界  楚河' : '楚河  汉界';
  boardEl.appendChild(river);

  for (let vy = 0; vy < 10; vy++) {
    for (let vx = 0; vx < 9; vx++) {
      const { x, y } = fromViewPos(vx, vy);
      const p = room.board[y][x];
      const cell = document.createElement('div');
      cell.className = `cell row${vy} col${vx}`;

      if (state.selected && state.selected.x === x && state.selected.y === y) cell.classList.add('sel');

      cell.onclick = () => {
        if (room.status !== 'playing') return;
        if (!state.selected) {
          if (canControlPiece(p)) {
            state.selected = { x, y };
            state.possible = possibleMovesFrom(state.selected);
            renderRoom();
          }
          return;
        }

        const from = state.selected;
        const to = { x, y };
        if (from.x === to.x && from.y === to.y) {
          state.selected = null;
          state.possible = [];
          renderRoom();
          return;
        }
        state.socket.emit('make_move', { roomId: state.roomId, from, to });
        state.selected = null;
        state.possible = [];
      };

      if (p) {
        const piece = document.createElement('div');
        piece.className = `piece ${p.color}`;
        piece.textContent = charOf(p);
        cell.appendChild(piece);
      }

      boardEl.appendChild(cell);
    }
  }

  renderCaptured();
}

$('toRegister').onclick = (e) => { e.preventDefault(); switchView('registerView'); };
$('toLogin').onclick = (e) => { e.preventDefault(); switchView('authView'); };

$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await login($('loginUser').value.trim(), $('loginPass').value.trim());
  } catch (err) { showToast(err.message); }
};

$('registerForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await register($('regUser').value.trim(), $('regPass').value.trim());
  } catch (err) { showToast(err.message); }
};

$('createRoomBtn').onclick = async () => {
  try {
    const { roomId } = await api('/api/rooms', 'POST');
    state.socket.emit('join_room', { roomId, mode: 'play' });
  } catch (err) { showToast(err.message); }
};

$('refreshRoomsBtn').onclick = () => loadRooms();

$('resumeBtn').onclick = () => {
  if (!state.myActiveRoomId) return;
  state.socket.emit('join_room', { roomId: state.myActiveRoomId, mode: 'play' });
};

Array.from(document.querySelectorAll('.aiLevelBtn')).forEach((b) => {
  b.onclick = async () => {
    try {
      const level = b.dataset.level;
      const { roomId } = await api('/api/ai-room', 'POST', { level });
      state.socket.emit('join_room', { roomId, mode: 'play' });
    } catch (err) { showToast(err.message); }
  };
});

$('undoBtn').onclick = () => {
  if (!state.roomId) return;
  state.socket.emit('undo', { roomId: state.roomId });
};

$('resignBtn').onclick = () => {
  if (!state.roomId) return;
  state.socket.emit('resign', { roomId: state.roomId });
};

$('leaveRoomBtn').onclick = () => {
  if (!state.roomId) return;
  state.socket.emit('leave_room', { roomId: state.roomId });
};

$('backLobbyBtn').onclick = () => {
  state.roomId = null;
  state.room = null;
  state.side = 'spectator';
  switchView('lobbyView');
  loadRooms();
};

$('logoutBtnTop').onclick = () => logout();

Array.from(document.querySelectorAll('.timeBtn')).forEach((btn) => {
  btn.onclick = () => {
    if (!state.roomId) return;
    const minutes = Number(btn.dataset.min);
    state.socket.emit('set_time_control', { roomId: state.roomId, minutes });
  };
});

state.tickTimer = setInterval(() => {
  if (state.room && !$('roomView').classList.contains('hidden')) renderTimerInfo();
}, 1000);

refreshAuthUI();
