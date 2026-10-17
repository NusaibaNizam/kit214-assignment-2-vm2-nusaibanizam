import pool from '../db.js';

const SIZE = 5;              // 5x5 hidden map
const MAX_ROUNDS = 15;       // the trail goes cold after this
const APPA_MOVES_EVERY = 3;  // Appa flies somewhere new every 3 rounds

const TERRAIN = {
    mountains: { emoji: '🏔', name: 'the Air Temple mountains', bg: '#dfe6ec' },
    bamboo: { emoji: '🎋', name: 'a bamboo forest', bg: '#d8ecd2' },
    swamp: { emoji: '🌫', name: 'the foggy swamp', bg: '#d9e0d4' },
    desert: { emoji: '🏜', name: 'the Si Wong desert', bg: '#f3e2b8' },
    river: { emoji: '🌊', name: 'a river', bg: '#cfe4f3' },
    village: { emoji: '🏘', name: 'an Earth Kingdom village', bg: '#ece0d0' },
    tundra: { emoji: '❄', name: 'the snowy tundra', bg: '#eef3f7' },
    volcano: { emoji: '🌋', name: 'a volcano', bg: '#f2cfc6' }
};

const ROLES = {
    aang: { name: 'Aang', emoji: '🌀', color: '#d98b17', target: 'appa', goal: 'Find Appa' },
    zuko: { name: 'Zuko', emoji: '🔥', color: '#c8452d', target: 'aang', goal: 'Capture the Avatar' },
    azula: { name: 'Azula', emoji: '⚡', color: '#3f6fd1', target: 'zuko', goal: 'Hunt down Zuko' }
};
const TURN_ORDER = ['aang', 'zuko', 'azula'];
const DIRS = { north: [-1, 0], south: [1, 0], west: [0, -1], east: [0, 1] };

export const BUTTONS = [
    { id: 'join_aang', name: '🌀 Join as Aang' },
    { id: 'join_zuko', name: '🔥 Join as Zuko' },
    { id: 'join_azula', name: '⚡ Join as Azula' },
    { id: 'start', name: 'Start chase' },
    { id: 'north', name: 'North' },
    { id: 'south', name: 'South' },
    { id: 'west', name: 'West' },
    { id: 'east', name: 'East' },
    { id: 'new', name: 'New chase' }
];

const rand = n => Math.floor(Math.random() * n);
const randomCell = () => ({ r: rand(SIZE), c: rand(SIZE) });
const inside = ({ r, c }) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;
const distance = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.c - b.c);
const esc = s => String(s).replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));   // usernames can't inject HTML

const joined = state => TURN_ORDER.filter(role => state.players[role]);
const roleOf = (state, userId) => TURN_ORDER.find(role => state.players[role]?.userId === userId) ?? null;
const targetOf = (state, role) => ROLES[role].target === 'appa' ? state.appa : state.players[ROLES[role].target];

function addLog(state, text) {
    state.log = [text, ...state.log].slice(0, 6);
}

export function newGame() {
    const keys = Object.keys(TERRAIN);
    return {
        map: Array.from({ length: SIZE }, () => Array.from({ length: SIZE }, () => keys[rand(keys.length)])),
        appa: randomCell(),
        players: {},
        turn: null,
        round: 1,
        status: 'waiting',   // waiting -> playing -> over
        winner: null,
        log: ['A new chase begins. Join as Aang, Zuko or Azula.']
    };
}

// ---------- saving (one row per booking) ----------

export async function loadGame(bookingId) {
    const [rows] = await pool.query('SELECT state FROM custom_games WHERE bookingId = ?', [bookingId]);
    return rows[0]?.state ?? newGame();
}

export async function saveGame(bookingId, state) {
    await pool.query(
        'INSERT INTO custom_games (bookingId, state) VALUES (?, ?) AS new ON DUPLICATE KEY UPDATE state = new.state',
        [bookingId, JSON.stringify(state)]
    );
}

// ---------- rules ----------

// Every hunter's target must be in the game: Aang + Zuko, or all three
function lineupProblem(state) {
    const roles = joined(state);
    if (roles.length < 2) return 'At least two players need to join.';
    for (const role of roles) {
        const target = ROLES[role].target;
        if (target !== 'appa' && !state.players[target])
            return `${ROLES[role].name} hunts ${ROLES[target].name}, so someone must play ${ROLES[target].name}.`;
    }
    return null;
}

// Random start spots: nobody too close to anyone, every hunter at least 3 steps from their target
function placeEveryone(state) {
    for (let attempt = 0; attempt < 500; attempt++) {
        const spots = { appa: randomCell() };
        for (const role of joined(state)) spots[role] = randomCell();
        const all = Object.values(spots);
        const apart = all.every((a, i) => all.every((b, j) => i === j || distance(a, b) >= 2));
        const fair = joined(state).every(role => distance(spots[role], spots[ROLES[role].target]) >= 3);
        if (apart && fair) {
            state.appa = spots.appa;
            for (const role of joined(state)) Object.assign(state.players[role], spots[role], { hint: null });
            return;
        }
    }
}

function moveAppa(state) {
    const aang = state.players.aang;
    for (let attempt = 0; attempt < 100; attempt++) {
        const spot = randomCell();
        if (distance(spot, aang) >= 2) { state.appa = spot; break; }
    }
    addLog(state, 'Appa has flown somewhere new!');
}

function nextTurn(state) {
    const order = joined(state);
    const index = order.indexOf(state.turn);
    if (index === order.length - 1) {          // everyone has moved: new round
        state.round += 1;
        if (state.round > MAX_ROUNDS) {
            state.status = 'over';
            addLog(state, 'The trail went cold. Nobody caught their target.');
            return;
        }
        if ((state.round - 1) % APPA_MOVES_EVERY === 0) moveAppa(state);
    }
    state.turn = order[(index + 1) % order.length];
}

function move(state, user, dir) {
    if (state.status !== 'playing') return 'The chase has not started yet.';
    const role = roleOf(state, user.id);
    if (!role) return 'You are watching this chase.';
    if (state.turn !== role) return `It is ${ROLES[state.turn].name}'s turn.`;

    const me = state.players[role];
    const next = { r: me.r + DIRS[dir][0], c: me.c + DIRS[dir][1] };
    if (!inside(next)) return 'Cliffs block that way. Try another direction.';

    const before = distance(me, targetOf(state, role));
    me.r = next.r;
    me.c = next.c;
    const after = distance(me, targetOf(state, role));
    me.hint = after < before ? 'warmer' : after > before ? 'colder' : 'same';
    addLog(state, `${ROLES[role].name} moved ${dir}.`);

    if (after === 0) {
        state.status = 'over';
        state.winner = role;
        addLog(state, role === 'aang' ? 'Aang found Appa!' : `${ROLES[role].name} caught ${ROLES[ROLES[role].target].name}!`);
        return null;
    }
    nextTurn(state);
    return null;
}

// Applies one button press. Returns an error message, or null if it worked.
export function applyAction(state, user, action) {
    if (action === 'new') {
        if (state.status === 'playing' && !roleOf(state, user.id)) return 'Only players can restart a running chase.';
        for (const key of Object.keys(state)) delete state[key];
        Object.assign(state, newGame());
        return null;
    }

    if (action.startsWith('join_')) {
        const role = action.slice(5);
        if (!ROLES[role]) return 'Unknown role.';
        if (state.status !== 'waiting') return 'The chase has already started. Press New chase to play again.';
        if (state.players[role] && state.players[role].userId !== user.id) return `${ROLES[role].name} is already taken.`;
        const current = roleOf(state, user.id);
        if (current) delete state.players[current];      // switching roles
        state.players[role] = { userId: user.id, username: user.username };
        addLog(state, `${user.username} joined as ${ROLES[role].name}.`);
        return null;
    }

    if (action === 'start') {
        if (state.status !== 'waiting') return 'The chase is already running.';
        if (!roleOf(state, user.id)) return 'Join a role first.';
        const problem = lineupProblem(state);
        if (problem) return problem;
        placeEveryone(state);
        state.status = 'playing';
        state.round = 1;
        state.turn = joined(state)[0];
        addLog(state, 'The chase is on!');
        return null;
    }

    if (DIRS[action]) return move(state, user, action);
    return 'Unknown button.';
}

// ---------- drawing (HTML returned by GET /custom) ----------

function header(state, myRole) {
    let line;
    if (state.status === 'waiting') line = 'Waiting for players to join';
    else if (state.status === 'over') line = state.winner
        ? `${ROLES[state.winner].emoji} ${ROLES[state.winner].name} wins!`
        : 'The trail went cold. Nobody wins.';
    else line = `Round ${state.round} of ${MAX_ROUNDS}: ${state.turn === myRole
        ? '<b>your turn</b>'
        : `${esc(state.players[state.turn].username)}'s turn (${ROLES[state.turn].name})`}`;

    return `<div style="background:#1f2a36;color:#fff;padding:14px 18px;border-radius:12px;margin-bottom:12px">
    <div style="font-size:26px;font-weight:bold">The Chase</div>
    <div style="font-size:16px;opacity:0.85;margin-top:4px">${line}</div></div>`;
}

function lobby(state, myRole) {
    const rows = TURN_ORDER.map(role => {
        const r = ROLES[role];
        const p = state.players[role];
        return `<tr>
      <td style="padding:8px 12px;font-size:22px">${r.emoji}</td>
      <td style="padding:8px 12px;font-weight:bold;color:${r.color}">${r.name}</td>
      <td style="padding:8px 12px;color:#5b6a77">${r.goal}</td>
      <td style="padding:8px 12px">${p ? esc(p.username) + (role === myRole ? ' (you)' : '') : '<i>open</i>'}</td></tr>`;
    }).join('');
    return `<div style="background:#fff;border-radius:12px;padding:12px 16px;margin-bottom:12px">
    <p style="margin:0 0 8px">Aang searches for Appa, Zuko hunts Aang, and Azula hunts Zuko.
    Nobody can see the map, only the scenery around them.</p>
    <table style="border-collapse:collapse">${rows}</table>
    <p style="margin:8px 0 0;color:#5b6a77">Join a role, then press Start chase. Aang and Zuko are needed; Azula is optional.</p></div>`;
}

function playerView(state, role) {
    const r = ROLES[role];
    const me = state.players[role];

    const cell = (row, col, here = false) => {
        if (!inside({ r: row, c: col }))
            return `<td style="width:120px;height:84px;text-align:center;background:#c9d1d8;border-radius:10px;color:#5b6a77">⛰<br><small>cliffs</small></td>`;
        const t = TERRAIN[state.map[row][col]];
        return `<td style="width:120px;height:84px;text-align:center;background:${t.bg};border-radius:10px;${here ? `border:3px solid ${r.color};` : ''}">
      <span style="font-size:${here ? 34 : 26}px">${t.emoji}</span><br><small>${here ? `<b>You: ${t.name}</b>` : t.name}</small></td>`;
    };

    const target = targetOf(state, role);
    const seen = TERRAIN[state.map[target.r][target.c]];
    const targetName = r.target === 'appa' ? 'Appa' : ROLES[r.target].name;
    const hint = { warmer: 'Your trail is getting <b>warmer</b>.', colder: 'Your trail is getting <b>colder</b>.', same: 'No closer, no further.' }[me.hint]
        ?? 'Make your first move.';
    const hunter = TURN_ORDER.find(h => ROLES[h].target === role && state.players[h]);
    const danger = hunter && distance(me, state.players[hunter]) <= 1
        ? `<p style="margin:8px 0 0;color:#c8452d;font-weight:bold">${ROLES[hunter].emoji} You feel someone close behind you...</p>` : '';

    return `<div style="background:#fff;border-radius:12px;padding:12px 16px;margin-bottom:12px;border-left:6px solid ${r.color}">
    <div style="font-size:18px"><b style="color:${r.color}">${r.emoji} You are ${r.name}.</b> ${r.goal}.</div>
    <table style="border-collapse:separate;border-spacing:6px;margin:10px 0">
      <tr><td></td>${cell(me.r - 1, me.c)}<td></td></tr>
      <tr>${cell(me.r, me.c - 1)}${cell(me.r, me.c, true)}${cell(me.r, me.c + 1)}</tr>
      <tr><td></td>${cell(me.r + 1, me.c)}<td></td></tr>
    </table>
    <p style="margin:0">${seen.emoji} ${targetName} was spotted near <b>${seen.name}</b>.</p>
    <p style="margin:6px 0 0">${hint}</p>${danger}</div>`;
}

// Spectators see everything; at the end, everyone sees the map revealed
function fullMap(state) {
    const occupants = {};
    const put = (pos, emoji) => { occupants[`${pos.r},${pos.c}`] = (occupants[`${pos.r},${pos.c}`] ?? '') + emoji; };
    put(state.appa, '🦬');
    for (const role of joined(state)) if (state.players[role].r != null) put(state.players[role], ROLES[role].emoji);

    const rows = state.map.map((row, r) => `<tr>${row.map((key, c) => {
        const who = occupants[`${r},${c}`];
        return `<td style="width:64px;height:64px;text-align:center;background:${TERRAIN[key].bg};border-radius:8px">
      ${who ? `<span style="font-size:28px">${who}</span>` : `<span style="font-size:22px;opacity:0.5">${TERRAIN[key].emoji}</span>`}</td>`;
    }).join('')}</tr>`).join('');

    return `<div style="background:#fff;border-radius:12px;padding:12px 16px;margin-bottom:12px">
    <b>${state.status === 'over' ? 'The map revealed' : 'Spectator view: the whole map'}</b>
    <table style="border-collapse:separate;border-spacing:4px;margin-top:8px">${rows}</table>
    <small style="color:#5b6a77">🌀 Aang &nbsp; 🔥 Zuko &nbsp; ⚡ Azula &nbsp; 🦬 Appa</small></div>`;
}

function logView(state) {
    return `<div style="background:#fff;border-radius:12px;padding:10px 16px"><b>Chase log</b>
    ${state.log.map(line => `<div style="color:#5b6a77;margin-top:4px">${esc(line)}</div>`).join('')}</div>`;
}

export function renderHtml(state, user) {
    const myRole = user ? roleOf(state, user.id) : null;
    const parts = [header(state, myRole)];
    if (state.status === 'waiting') parts.push(lobby(state, myRole));
    else if (state.status === 'playing' && myRole) parts.push(playerView(state, myRole));
    else parts.push(fullMap(state));
    parts.push(logView(state));
    return `<div style="font-family:Helvetica,Arial,sans-serif;color:#1f2a36;max-width:720px">${parts.join('')}</div>`;
}