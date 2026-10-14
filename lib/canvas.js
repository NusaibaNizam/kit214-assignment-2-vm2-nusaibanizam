import pool from "../db.js";

// All elements for a booking, in the order they were first added
export async function getCanvas(bookingId) {
  const [rows] = await pool.query(
    "SELECT data FROM canvas_elements WHERE bookingId = ? ORDER BY seq",
    [bookingId],
  );
  return rows.map((row) => row.data); // mysql2 turns JSON columns back into objects
}

// Saves an element: merges into an existing element with the same id,
// otherwise appends it as a new element. Returns the stored element.
export async function saveElement(bookingId, element) {
  const elementId = String(element.id);
  const [rows] = await pool.query(
    "SELECT data FROM canvas_elements WHERE bookingId = ? AND elementId = ?",
    [bookingId, elementId],
  );

  if (rows.length > 0) {
    const merged = { ...rows[0].data, ...element }; // new fields overwrite old ones
    await pool.query(
      "UPDATE canvas_elements SET data = ? WHERE bookingId = ? AND elementId = ?",
      [JSON.stringify(merged), bookingId, elementId],
    );
    return merged;
  }

  await pool.query(
    "INSERT INTO canvas_elements (bookingId, elementId, data) VALUES (?, ?, ?)",
    [bookingId, elementId, JSON.stringify(element)],
  );
  return element;
}
