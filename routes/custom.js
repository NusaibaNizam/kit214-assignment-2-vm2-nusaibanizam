import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import { BUTTONS, loadGame, saveGame, applyAction, renderHtml } from '../lib/chase.js';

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

// Arrow keys (and WASD) work as well as the buttons
const KEYS = { ArrowUp: 'north', ArrowDown: 'south', ArrowLeft: 'west', ArrowRight: 'east', w: 'north', s: 'south', a: 'west', d: 'east' };

// GET /buttons: the shared controls
router.get('/buttons', (req, res) => {
    res.json({ buttons: BUTTONS });
});

// GET /custom?bookingId=...: each player gets their own view
router.get('/custom', async (req, res) => {
    const bookingId = req.query.bookingId;
    if (!bookingId) return res.status(400).json({ error: 'bookingId is required.' });
    const user = await identify(req);
    const state = await loadGame(String(bookingId));
    res.json({ bookingId: String(bookingId), html: renderHtml(state, user) });
});

// POST /input: a button press, key press, or board click
router.post('/input', async (req, res) => {
    const { bookingId, buttonId = null, key = null, x = null, y = null } = req.body ?? {};
    if (!bookingId) return res.status(400).json({ error: 'bookingId is required.' });

    const user = await identify(req);
    if (!user) return res.status(401).json({ error: 'Log in to play.' });

    const input = { x, y, buttonId, clickedAt: new Date().toISOString() };
    const action = buttonId ?? KEYS[key] ?? KEYS[String(key).toLowerCase()] ?? null;
    if (!action) return res.json({ success: true, input });   // board clicks are recorded but don't move anyone

    const problem = await queued(String(bookingId), async () => {
        const state = await loadGame(String(bookingId));
        const error = applyAction(state, user, action);
        if (!error) await saveGame(String(bookingId), state);
        return error;
    });
    if (problem) return res.status(400).json({ error: problem });
    res.json({ success: true, input });
});

export default router;