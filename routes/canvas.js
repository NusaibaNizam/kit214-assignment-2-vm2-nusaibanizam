import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { getCanvas, saveElement } from "../lib/canvas.js";

const router = Router();

// GET /canvas?bookingId=...
router.get("/", requireAuth, async (req, res) => {
  const bookingId = req.query.bookingId;
  if (!bookingId)
    return res.status(400).json({ error: "bookingId is required." });
  res.json({
    bookingId: String(bookingId),
    canvas: await getCanvas(String(bookingId)),
  });
});

// POST /canvas: add a new element, or update one with the same id
router.post("/", requireAuth, async (req, res) => {
  const { bookingId, element } = req.body ?? {};
  if (!bookingId)
    return res.status(400).json({ error: "bookingId is required." });
  if (
    !element ||
    typeof element !== "object" ||
    Array.isArray(element) ||
    element.id == null ||
    element.id === ""
  )
    return res
      .status(400)
      .json({ error: "An element with an id is required." });

  const saved = await saveElement(String(bookingId), element);
  res.json({ success: true, element: saved });
});

export default router;
