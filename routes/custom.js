import { Router } from 'express';

const router = Router();

// Probe: log the first few requests to each endpoint, so we can see
// what the front-end sends (query, body, and whether a token is included)
const seen = {};
function logRequest(label) {
    return (req, res, next) => {
        seen[label] = (seen[label] ?? 0) + 1;
        if (seen[label] <= 3 || label === 'input') {
            console.log(`[${label}] query=${JSON.stringify(req.query)} body=${JSON.stringify(req.body ?? null)} token=${req.headers.authorization ? 'yes' : 'no'}`);
        }
        next();
    };
}

// Test HTML: each numbered line uses a different HTML/CSS feature
const TEST_HTML = `
<h2>Rendering test</h2>
<p>1. <b>Bold</b>, <i>italic</i>, <span style="font-size:28px">big text</span></p>
<div style="background:#c8452d;color:#fff;padding:12px;border-radius:12px">2. Coloured box with rounded corners</div>
<p>3. Emoji: 🏔 🎋 🌫 🏜 🌊 🏘 ❄ 🌋 🌀 🔥 ⚡ 🦬</p>
<table style="border-collapse:collapse">
  <tr><td style="background:#4fa3d9;width:40px;height:40px;text-align:center">4a</td>
      <td style="background:#6db36a;width:40px;height:40px;text-align:center">4b</td></tr>
  <tr><td style="background:#f2a93b;width:40px;height:40px;text-align:center">4c</td>
      <td style="background:#e4573d;width:40px;height:40px;text-align:center">4d</td></tr>
</table>
<div style="display:flex;gap:10px"><div style="background:#ddd;padding:8px">5a flex</div><div style="background:#bbb;padding:8px">5b flex</div></div>
<p style="text-align:center;opacity:0.6">6. Centred, faded text</p>
`;

router.get('/buttons', logRequest('buttons'), (req, res) => {
    res.json({
        buttons: [
            { id: 'north', name: 'North' },
            { id: 'south', name: 'South' },
            { id: 'west', name: 'West' },
            { id: 'east', name: 'East' }
        ]
    });
});

router.get('/custom', logRequest('custom'), (req, res) => {
    res.json({ bookingId: String(req.query.bookingId ?? ''), html: TEST_HTML });
});

router.post('/input', logRequest('input'), (req, res) => {
    const { x = null, y = null, buttonId = null } = req.body ?? {};
    res.json({ success: true, input: { x, y, buttonId, clickedAt: new Date().toISOString() } });
});

export default router;