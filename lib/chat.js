import { randomBytes } from "crypto";
import pool from "../db.js";

const toMessage = (row) => ({
  id: row.id,
  sender: row.sender,
  text: row.text,
  timestamp: row.timestamp.toISOString(),
});

// All messages for a booking, oldest first
export async function getChat(bookingId) {
  const [rows] = await pool.query(
    "SELECT id, sender, text, timestamp FROM chat_messages WHERE bookingId = ? ORDER BY seq",
    [bookingId],
  );
  return rows.map(toMessage);
}

// Stores a message and returns it in the spec's ChatMessage format
export async function saveMessage(bookingId, sender, text) {
  const message = {
    id: BigInt("0x" + randomBytes(8).toString("hex")).toString(36), // random base-36 id, as the spec describes
    sender,
    text,
    timestamp: new Date().toISOString(),
  };
  await pool.query(
    "INSERT INTO chat_messages (id, bookingId, sender, text, timestamp) VALUES (?, ?, ?, ?, ?)",
    [message.id, bookingId, sender, text, new Date(message.timestamp)],
  );
  return message;
}
