import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { getChat, saveMessage } from "../lib/chat.js";

const router = Router();

// GET /chat?bookingId=...
router.get("/", requireAuth, async (req, res) => {
  const bookingId = req.query.bookingId;
  if (!bookingId)
    return res.status(400).json({ error: "bookingId is required." });
  res.json({
    bookingId: String(bookingId),
    chat: await getChat(String(bookingId)),
  });
});

// POST /chat: the sender comes from the verified token, so nobody can post as someone else
router.post("/", requireAuth, async (req, res) => {
  const { bookingId, text } = req.body ?? {};
  if (!bookingId)
    return res.status(400).json({ error: "bookingId is required." });
  if (typeof text !== "string" || text.trim().length === 0)
    return res.status(400).json({ error: "Message text is required." });
  if (text.length > 1000)
    return res
      .status(400)
      .json({ error: "Messages can be at most 1000 characters." });

  const message = await saveMessage(
    String(bookingId),
    req.user.id,
    text.trim(),
  );
  res.json({ success: true, message });
});

export default router;
