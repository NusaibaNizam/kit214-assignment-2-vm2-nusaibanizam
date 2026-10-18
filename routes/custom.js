import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import {
    BUTTONS, loadGame, saveGame, handleInput, buttonsFor, renderHtml,
    rememberBooking, lastBookingOf, logBoard
} from '../lib/chase.js';

const router = Router();

// Who is asking? Returns { id, username } from a valid token, or null
async function identify(req) {
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) return null;
    try { return await verifyToken(token); } catch { return null; }
}

// Handle one input at a time per booking, so two quick presses can't overwrite each other
const queues = new Map();
function queued(bookingId, task) {
    const run = (queues.get(bookingId) ?? Promise.resolve()).then(task, task);
    queues.set(bookingId, run.catch(() => { }));
    return run;
}

// Arrow keys work as well as the buttons ("ArrowUp", "Arrow Up" and "up" all count)
const KEYS = {
    arrowup: 'north', up: 'north', arrowdown: 'south', down: 'south',
    arrowleft: 'west', left: 'west', arrowright: 'east', right: 'east'
};
const keyAction = key => KEYS[String(key ?? '').toLowerCase().replace(/[^a-z]/g, '')] ?? null;

// GET /buttons: only the controls that make sense for this player right now
router.get('/buttons', async (req, res) => {
    const user = await identify(req);
    if (req.headers.authorization && !user) return res.status(401).json({ error: 'Invalid or expired token.' });

    const bookingId = req.query.bookingId ?? (user && lastBookingOf(user.id));
    if (!user || !bookingId) return res.json({ buttons: BUTTONS });   // no player context: the full list

    const state = await loadGame(String(bookingId));
    res.json({ buttons: buttonsFor(state, user) });
});

// GET /custom?bookingId=...: each player gets their own view
router.get('/custom', async (req, res) => {
    const bookingId = req.query.bookingId;
    if (!bookingId) return res.status(400).json({ error: 'bookingId is required.' });
    const user = await identify(req);
    if (!user) return res.status(401).json({ error: 'Log in to view this room.' });

    rememberBooking(user.id, bookingId);
    const state = await loadGame(String(bookingId));
    res.json({ bookingId: String(bookingId), html: renderHtml(state, user) });
});

// POST /input: a button press, key press, or board click
router.post('/input', async (req, res) => {
    const { bookingId, buttonId = null, key = null, x = null, y = null } = req.body ?? {};
    if (!bookingId) return res.status(400).json({ error: 'bookingId is required.' });
    if ((x == null) !== (y == null)) return res.status(400).json({ error: 'Send x and y together.' });
    if (!buttonId && !key && x == null) return res.status(400).json({ error: 'Send a buttonId, a key, or x and y.' });

    const user = await identify(req);
    if (!user) return res.status(401).json({ error: 'Log in to play.' });
    rememberBooking(user.id, bookingId);

    const input = { x, y, buttonId, clickedAt: new Date().toISOString() };
    const action = buttonId || keyAction(key);
    if (!action) return res.json({ success: true, input });   // board clicks are recorded but don't move anyone

    // The input is always recorded. If the game rules don't allow it (wrong turn, cliffs),
    // the reason is shown to that player inside the game instead of failing the request.
    await queued(String(bookingId), async () => {
        const state = await loadGame(String(bookingId));
        const eventsBefore = state.logCount ?? 0;
        const problem = handleInput(state, user, action);
        await saveGame(String(bookingId), state);
        if (!problem && action !== 'refresh') logBoard(String(bookingId), state, (state.logCount ?? 0) - eventsBefore);   // full board in the VM2 terminal
    });
    res.json({ success: true, input });
});

export default router;