import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { managementGet } from "../lib/management.js";
import { rememberBooking } from '../lib/chase.js';

const router = Router();

// POST /access: may this user enter this booking's room right now?
router.post("/", requireAuth, async (req, res) => {
  const { bookingId, roomId } = req.body ?? {};
  if (!bookingId || !roomId)
    return res
      .status(400)
      .json({ error: "bookingId and roomId are required." });

  // Ask VM3 for the booking (encodeURIComponent stops odd IDs changing the URL path)
  let result;
  try {
    result = await managementGet(`/bookings/${encodeURIComponent(bookingId)}`);
  } catch (err) {
    console.error("Management service unreachable:", err.message);
    return res
      .status(502)
      .json({ error: "Could not reach the management service." });
  }
  if (result.status === 404)
    return res.status(404).json({ error: "Booking not found." });
  if (result.status !== 200)
    return res
      .status(502)
      .json({ error: "The management service returned an error." });

  const booking = result.body;
  if (String(booking.roomId) !== String(roomId))
    return res
      .status(400)
      .json({ error: "This booking is not for this room." });
  if (
    booking.userId !== req.user.id &&
    !booking.invitedUserIds.includes(req.user.id)
  )
    return res
      .status(403)
      .json({ error: "You are not invited to this booking." });
  if (new Date(booking.endTime) <= new Date())
    return res.status(403).json({ error: "This booking has already ended." });

  rememberBooking(bookingId, req.user.id);
  res.json({ success: true, message: "Access granted.", userId: req.user.id });
});

export default router;
