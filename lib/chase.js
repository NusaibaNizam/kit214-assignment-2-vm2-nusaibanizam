import pool from '../db.js';

const SIZE = 5;              // 5x5 hidden map
const MAX_ROUNDS = 15;       // the trail goes cold after this
const APPA_MOVES_EVERY = 3;  // Appa flies somewhere new every 3 rounds

// Terrain types repeat across the map on purpose: "spotted near a volcano" narrows the search
// to every volcano square, instead of giving away one exact square.
const TERRAIN = {
    mountains: { emoji: '🏔', name: 'an Air Temple peak', short: 'peak', bg: '#dfe6ec' },
    bamboo: { emoji: '🎋', name: 'a bamboo forest', short: 'bamboo', bg: '#d8ecd2' },
    swamp: { emoji: '🌫', name: 'a foggy swamp', short: 'swamp', bg: '#d9e0d4' },
    desert: { emoji: '🏜', name: 'a desert dune', short: 'desert', bg: '#f3e2b8' },
    river: { emoji: '🌊', name: 'a river', short: 'river', bg: '#cfe4f3' },
    village: { emoji: '🏘', name: 'an Earth Kingdom village', short: 'village', bg: '#ece0d0' },
    tundra: { emoji: '❄', name: 'a Water Tribe snowfield', short: 'snow', bg: '#eef3f7' },
    volcano: { emoji: '🌋', name: 'a Fire Nation volcano', short: 'volcano', bg: '#f2cfc6' }
};

const ROLES = {
    aang: { name: 'Aang', emoji: '🌀', color: '#d98b17', target: 'appa', goal: 'Find Appa' },
    zuko: { name: 'Zuko', emoji: '🔥', color: '#c8452d', target: 'aang', goal: 'Capture the Avatar' },
    azula: { name: 'Azula', emoji: '⚡', color: '#3f6fd1', target: 'zuko', goal: 'Hunt down Zuko' }
};
const TURN_ORDER = ['aang', 'zuko', 'azula'];
const DIRS = { north: [-1, 0], south: [1, 0], west: [0, -1], east: [0, 1] };

// Every control the game has. GET /buttons only sends the ones that make sense right now.
export const BUTTONS = [
    { id: 'join_aang', name: '🌀 Join as Aang' },
    { id: 'join_zuko', name: '🔥 Join as Zuko' },
    { id: 'join_azula', name: '⚡ Join as Azula' },
    { id: 'start', name: 'Start chase' },
    { id: 'north', name: 'North' },
    { id: 'south', name: 'South' },
    { id: 'west', name: 'West' },
    { id: 'east', name: 'East' },
    { id: 'again', name: 'Play again' },
    { id: 'leave', name: 'Leave chase' },
    { id: 'refresh', name: 'Refresh' }
];
const pick = (...ids) => ids.map(id => BUTTONS.find(b => b.id === id));

const rand = n => Math.floor(Math.random() * n);
const randomCell = () => ({ r: rand(SIZE), c: rand(SIZE) });
const inside = ({ r, c }) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;
const distance = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.c - b.c);
const esc = s => String(s).replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));   // usernames can't inject HTML

const joined = state => TURN_ORDER.filter(role => state.players[role]);
const roleOf = (state, userId) => TURN_ORDER.find(role => state.players[role]?.userId === userId) ?? null;
const targetOf = (state, role) => ROLES[role].target === 'appa' ? state.appa : state.players[ROLES[role].target];
const whoseTurn = state => `${esc(state.players[state.turn].username)} (${ROLES[state.turn].name})`;

function addLog(state, text) {
    state.log = [text, ...state.log].slice(0, 6);
    state.logCount = (state.logCount ?? 0) + 1;   // lets the server console print only what is new
}

function freshBoard() {
    const keys = Object.keys(TERRAIN);
    return {
        map: Array.from({ length: SIZE }, () => Array.from({ length: SIZE }, () => keys[rand(keys.length)])),
        appa: randomCell(),
        turn: null,
        round: 1,
        status: 'waiting',   // waiting -> playing -> over
        winner: null
    };
}

export function newGame() {
    return { ...freshBoard(), players: {}, notices: {}, version: 0, log: ['A new chase begins. Join as Aang, Zuko or Azula.'] };
}

// ---------- which booking each user is in (GET /buttons has no bookingId) ----------

const lastBooking = new Map();
export const rememberBooking = (userId, bookingId) => lastBooking.set(userId, String(bookingId));
export const lastBookingOf = userId => lastBooking.get(userId) ?? null;

// ---------- saving (one row per booking) ----------

export async function loadGame(bookingId) {
    const [rows] = await pool.query('SELECT state FROM custom_games WHERE bookingId = ?', [bookingId]);
    const state = rows[0]?.state ?? newGame();
    state.notices ??= {};
    state.version ??= 0;
    return state;
}

export async function saveGame(bookingId, state) {
    await pool.query(
        'INSERT INTO custom_games (bookingId, state) VALUES (?, ?) AS new ON DUPLICATE KEY UPDATE state = new.state',
        [bookingId, JSON.stringify(state)]
    );
}

// Applies one input and remembers any problem as a message only that player sees
// ("Not your turn yet"). The message disappears as soon as anything happens in the game.
export function handleInput(state, user, action) {
    const problem = applyAction(state, user, action);
    if (problem) state.notices[user.id] = { text: problem, version: state.version };
    else if (action !== 'refresh') {
        state.version += 1;
        delete state.notices[user.id];
    }
    return problem;
}

// ---------- rules ----------

// Every hunter's target must be in the game: Aang + Zuko, or all three
function lineupProblem(state) {
    const roles = joined(state);
    if (roles.length < 2) return 'Waiting for at least one more player to join.';
    for (const role of roles) {
        const target = ROLES[role].target;
        if (target !== 'appa' && !state.players[target])
            return `${ROLES[role].name} hunts ${ROLES[target].name}, so someone must join as ${ROLES[target].name}.`;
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
            for (const role of joined(state)) Object.assign(state.players[role], spots[role], { hint: null, event: null });
            return;
        }
    }
}

// Appa flies to a new square (never onto Zuko or Azula). If he lands on Aang, Aang wins.
function relocateAppa(state) {
    const hunters = joined(state).filter(role => role !== 'aang').map(role => state.players[role]);
    for (let attempt = 0; attempt < 100; attempt++) {
        const spot = randomCell();
        if (distance(spot, state.appa) > 0 && hunters.every(p => distance(spot, p) > 0)) { state.appa = spot; break; }
    }
    const aang = state.players.aang;
    if (aang && distance(state.appa, aang) === 0) endChase(state, 'aang', 'Appa flew straight to Aang! Aang wins!');
}

function moveAppa(state) {
    addLog(state, 'Appa has flown somewhere new!');
    relocateAppa(state);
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
        if (state.status === 'over') return;    // Appa landed on Aang
    }
    state.turn = order[(index + 1) % order.length];
}

function move(state, user, dir) {
    if (state.status !== 'playing') return 'The chase has not started yet.';
    const role = roleOf(state, user.id);
    if (!role) return 'You are watching this chase.';
    if (state.turn !== role) return `Not your turn yet. Waiting for ${state.players[state.turn].username} (${ROLES[state.turn].name}).`;

    const me = state.players[role];
    const next = { r: me.r + DIRS[dir][0], c: me.c + DIRS[dir][1] };
    if (!inside(next)) return 'Cliffs block that way. Try another direction.';

    const before = distance(me, targetOf(state, role));
    me.r = next.r;
    me.c = next.c;
    me.event = null;
    const after = distance(me, targetOf(state, role));
    me.hint = after < before ? 'warmer' : after > before ? 'colder' : 'same';
    addLog(state, `${ROLES[role].name} moved ${dir}.`);

    // Landing on another player: whoever is the hunter of the pair wins,
    // even if the target walked straight into them
    for (const other of joined(state)) {
        if (other === role || distance(me, state.players[other]) !== 0) continue;
        if (ROLES[role].target === other) return endChase(state, role, `${ROLES[role].name} caught ${ROLES[other].name}!`);
        if (ROLES[other].target === role) return endChase(state, other, `${ROLES[role].name} ran straight into ${ROLES[other].name}! ${ROLES[other].name} wins!`);
    }

    if (distance(me, state.appa) === 0) {
        if (role === 'aang') return endChase(state, 'aang', 'Aang found Appa!');
        // Zuko or Azula startle Appa, who flies off somewhere new
        me.event = 'A huge shadow sweeps over you... it was Appa! The bison took fright and flew away.';
        addLog(state, 'Something startled Appa, and he flew somewhere new!');
        relocateAppa(state);
        if (state.status === 'over') return null;   // he landed on Aang
    }

    nextTurn(state);
    return null;
}

function endChase(state, winner, message) {
    state.status = 'over';
    state.winner = winner;
    addLog(state, message);
    return null;
}

function leave(state, user) {
    const role = roleOf(state, user.id);
    if (!role) return 'You are not in this chase.';
    if (state.status === 'playing' && state.turn === role) nextTurn(state);   // pass the turn on first
    delete state.players[role];
    addLog(state, `${user.username} (${ROLES[role].name}) left the chase.`);

    if (state.status === 'playing' && lineupProblem(state)) {
        state.status = 'over';
        state.winner = null;
        addLog(state, 'The chase ended early.');
    }
    if (state.status === 'over' && joined(state).length === 0) {   // everyone gone: open a new lobby
        const log = state.log;
        Object.assign(state, newGame(), { log });
        addLog(state, 'A new chase begins. Join as Aang, Zuko or Azula.');
    }
    return null;
}

// Applies one button press. Returns a message for the player, or null if it worked.
function applyAction(state, user, action) {
    if (action === 'refresh') return null;
    if (action === 'leave') return leave(state, user);

    if (action.startsWith('join_')) {
        const role = action.slice(5);
        if (!ROLES[role]) return 'Unknown role.';
        const current = roleOf(state, user.id);
        if (current) return `You are already ${ROLES[current].name}. Leave the chase to switch.`;
        if (state.status !== 'waiting') return 'This chase has already started.';
        if (state.players[role]) return `${ROLES[role].name} is already taken.`;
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

    if (action === 'again') {
        if (state.status !== 'over') return 'The chase is still running.';
        if (!roleOf(state, user.id)) return 'Only players can set up another chase.';
        Object.assign(state, freshBoard());       // new map, same players
        for (const role of joined(state)) {
            const { userId, username } = state.players[role];
            state.players[role] = { userId, username };
        }
        addLog(state, `${user.username} set up another chase. Press Start chase when ready.`);
        return null;
    }

    if (DIRS[action]) return move(state, user, action);
    return 'Unknown button.';
}

// The buttons this user should see right now
export function buttonsFor(state, user) {
    const role = roleOf(state, user.id);
    if (state.status === 'waiting') {
        if (role) return pick('start', 'leave');
        const open = TURN_ORDER.filter(r => !state.players[r]).map(r => `join_${r}`);
        return open.length ? pick(...open) : pick('refresh');
    }
    if (!role) return pick('refresh');
    if (state.status === 'playing') return pick('north', 'south', 'west', 'east', 'leave');
    return pick('again', 'leave');
}

// ---------- drawing (HTML returned by GET /custom) ----------

function header(state, myRole) {
    let line;
    if (state.status === 'waiting') line = `Waiting for players to join (${joined(state).length} of 3)`;
    else if (state.status === 'over') line = state.winner
        ? `${ROLES[state.winner].emoji} ${ROLES[state.winner].name} wins!`
        : 'The chase is over. Nobody wins.';
    else line = `Round ${state.round} of ${MAX_ROUNDS}: ${state.turn === myRole ? '<b>your turn</b>' : `waiting for ${whoseTurn(state)}`}`;

    return `<div style="background:#1f2a36;color:#fff;padding:14px 18px;border-radius:12px;margin-bottom:12px">
    <div style="font-size:26px;font-weight:bold">The Chase</div>
    <div style="font-size:16px;opacity:0.85;margin-top:4px">${line}</div></div>`;
}

function noticeBox(state, user) {
    const notice = state.notices[user.id];
    const text = notice?.version === state.version ? notice.text : null;
    return text ? `<div style="background:#fff4d6;color:#7a5200;border-radius:10px;padding:10px 14px;margin-bottom:12px"><b>${esc(text)}</b></div>` : '';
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
    const next = myRole
        ? `You are <b>${ROLES[myRole].name}</b>. Press Start chase when everyone is in.`
        : 'Pick a role to join. Aang and Zuko are needed; Azula is optional.';
    return `<div style="background:#fff;border-radius:12px;padding:12px 16px;margin-bottom:12px">
    <p style="margin:0 0 8px">Aang searches for Appa, Zuko hunts Aang, and Azula hunts Zuko.
    Nobody can see the map, only the scenery around them.</p>
    <table style="border-collapse:collapse">${rows}</table>
    <p style="margin:8px 0 0;color:#5b6a77">${next}</p></div>`;
}

function playerView(state, role) {
    const r = ROLES[role];
    const me = state.players[role];

    // kind: 'here' (your square), 'near' (one step away), 'far' (diagonal corners: seen faintly, two steps away)
    const cell = (row, col, kind) => {
        const fade = kind === 'far' ? 'opacity:0.55;' : '';
        if (!inside({ r: row, c: col }))
            return `<td style="width:120px;height:84px;text-align:center;background:#c9d1d8;border-radius:10px;color:#5b6a77;${fade}">⛰<br><small>cliffs</small></td>`;
        const t = TERRAIN[state.map[row][col]];
        const size = { here: 34, near: 26, far: 20 }[kind];
        return `<td style="width:120px;height:84px;text-align:center;background:${t.bg};border-radius:10px;${fade}${kind === 'here' ? `border:3px solid ${r.color};` : ''}">
      <span style="font-size:${size}px">${t.emoji}</span><br><small>${kind === 'here' ? `<b>You: ${t.name}</b>` : t.name}</small></td>`;
    };

    const target = targetOf(state, role);
    const seen = TERRAIN[state.map[target.r][target.c]];
    const targetName = r.target === 'appa' ? 'Appa' : ROLES[r.target].name;
    const hint = { warmer: 'Your trail is getting <b>warmer</b>.', colder: 'Your trail is getting <b>colder</b>.', same: 'No closer, no further.' }[me.hint]
        ?? 'Make your first move.';
    const hunter = TURN_ORDER.find(h => ROLES[h].target === role && state.players[h]);
    const danger = hunter && distance(me, state.players[hunter]) <= 1
        ? `<p style="margin:8px 0 0;color:#c8452d;font-weight:bold">${ROLES[hunter].emoji} You feel someone close behind you...</p>` : '';

    // Aang and Azula can share a square (she hunts Zuko, not Aang). Only Aang notices, and hides.
    const azula = state.players.azula;
    const meeting = role === 'aang' && azula && distance(me, azula) === 0
        ? `<p style="margin:8px 0 0;color:#3f6fd1;font-weight:bold">⚡ Azula is right here! Hide!</p>` : '';
    const event = me.event ? `<p style="margin:8px 0 0;color:#5b4a8a;font-weight:bold">🌑 ${esc(me.event)}</p>` : '';
    const turn = state.turn === role
        ? '<p style="margin:8px 0 0;font-weight:bold">Your move: North, South, West, East or the arrow keys.</p>'
        : `<p style="margin:8px 0 0;color:#5b6a77">Waiting for ${whoseTurn(state)} to move...</p>`;

    return `<div style="background:#fff;border-radius:12px;padding:12px 16px;margin-bottom:12px;border-left:6px solid ${r.color}">
    <div style="font-size:18px"><b style="color:${r.color}">${r.emoji} You are ${r.name}.</b> ${r.goal}.</div>
    <table style="border-collapse:separate;border-spacing:6px;margin:10px 0">
      <tr>${cell(me.r - 1, me.c - 1, 'far')}${cell(me.r - 1, me.c, 'near')}${cell(me.r - 1, me.c + 1, 'far')}</tr>
      <tr>${cell(me.r, me.c - 1, 'near')}${cell(me.r, me.c, 'here')}${cell(me.r, me.c + 1, 'near')}</tr>
      <tr>${cell(me.r + 1, me.c - 1, 'far')}${cell(me.r + 1, me.c, 'near')}${cell(me.r + 1, me.c + 1, 'far')}</tr>
    </table>
    <p style="margin:0">${seen.emoji} ${targetName} was spotted near <b>${seen.name}</b>.</p>
    <p style="margin:6px 0 0">${hint}</p>${event}${meeting}${danger}${turn}</div>`;
}

// Watchers never see positions while the chase is running, so nobody can cheat with a second account
function watcherView(state) {
    const rows = joined(state).map(role => `<div style="margin-top:4px">${ROLES[role].emoji}
    <b style="color:${ROLES[role].color}">${ROLES[role].name}</b>: ${esc(state.players[role].username)}</div>`).join('');
    return `<div style="background:#fff;border-radius:12px;padding:12px 16px;margin-bottom:12px">
    <b>You are watching this chase.</b>${rows}
    <p style="margin:8px 0 0;color:#5b6a77">The map stays hidden until the chase ends.</p></div>`;
}

// When the chase ends, everyone sees the whole map
function revealedMap(state) {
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
    <b>The map revealed</b>
    <table style="border-collapse:separate;border-spacing:4px;margin-top:8px">${rows}</table>
    <small style="color:#5b6a77">🌀 Aang &nbsp; 🔥 Zuko &nbsp; ⚡ Azula &nbsp; 🦬 Appa</small></div>`;
}

function logView(state) {
    return `<div style="background:#fff;border-radius:12px;padding:10px 16px"><b>Chase log</b>
    ${state.log.map(line => `<div style="color:#5b6a77;margin-top:4px">${esc(line)}</div>`).join('')}</div>`;
}

export function renderHtml(state, user) {
    const myRole = roleOf(state, user.id);
    const parts = [header(state, myRole), noticeBox(state, user)];
    if (state.status === 'waiting') parts.push(lobby(state, myRole));
    else if (state.status === 'playing') parts.push(myRole ? playerView(state, myRole) : watcherView(state));
    else parts.push(revealedMap(state));
    parts.push(logView(state));
    return `<div style="font-family:Helvetica,Arial,sans-serif;color:#1f2a36;max-width:720px">${parts.join('')}</div>`;
}

// ---------- server console (for demos): the whole 5x5 board after every move ----------

export function logBoard(bookingId, state, newEvents) {
    if (state.status === 'waiting') return;
    const where = {};
    const put = (pos, name) => { const k = `${pos.r},${pos.c}`; where[k] = [...(where[k] ?? []), name]; };
    put(state.appa, 'APPA');
    for (const role of joined(state)) if (state.players[role].r != null) put(state.players[role], ROLES[role].name.toUpperCase());

    const board = {};
    state.map.forEach((row, r) => {
        board[`row ${r + 1}`] = Object.fromEntries(row.map((key, c) => {
            const who = where[`${r},${c}`];
            return [`col ${c + 1}`, who ? `${TERRAIN[key].short}: ${who.join(' + ')}` : TERRAIN[key].short];
        }));
    });

    const status = state.status === 'over'
        ? `chase over: ${state.winner ? `${ROLES[state.winner].name} wins` : 'nobody wins'}`
        : `round ${state.round} of ${MAX_ROUNDS}, next: ${ROLES[state.turn].name} (${state.players[state.turn].username})`;
    console.log(`\n[chase] booking ${bookingId} | ${status}`);
    for (const line of state.log.slice(0, newEvents).reverse()) console.log(`  ${line}`);
    console.table(board);
}