import { WebSocketServer, WebSocket } from "ws";
import { verifyToken } from "../middleware/auth.js";
import { managementGet } from "./management.js";
import { getCanvas, saveElement } from "./canvas.js";
import { saveMessage } from "./chat.js";

const rooms = new Map(); // bookingId -> Set of sockets currently in that room

function send(socket, type, payload) {
  if (socket.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify({ type, payload }));
}

// Send to everyone in a booking's room (optionally skipping one socket)
function broadcast(bookingId, type, payload, except = null) {
  for (const client of rooms.get(bookingId) ?? []) {
    if (client !== except) send(client, type, payload);
  }
}

function leaveRoom(socket) {
  const members = rooms.get(socket.bookingId);
  if (!members) return;
  members.delete(socket);
  if (members.size === 0) rooms.delete(socket.bookingId);
}

// Same rules as POST /access: invited (or owner) and the booking hasn't ended
async function canJoin(bookingId, user) {
  const { status, body } = await managementGet(
    `/bookings/${encodeURIComponent(bookingId)}`,
  );
  if (status !== 200) return false;
  const invited =
    body.userId === user.id || body.invitedUserIds.includes(user.id);
  return invited && new Date(body.endTime) > new Date();
}

const handlers = {
  async join_room(socket, { bookingId } = {}) {
    if (!bookingId || !(await canJoin(String(bookingId), socket.user)))
      return socket.close(1008, "Not allowed in this room");

    leaveRoom(socket);
    socket.bookingId = String(bookingId);
    if (!rooms.has(socket.bookingId)) rooms.set(socket.bookingId, new Set());
    rooms.get(socket.bookingId).add(socket);

    // Send the saved canvas as a list, which replaces whatever the client has
    send(socket, "canvas:updated", await getCanvas(socket.bookingId));
    console.log(
      `WS ${socket.user.username} joined ${socket.bookingId} (${rooms.get(socket.bookingId).size} in room)`,
    );
  },

  async draw_element(socket, payload = {}) {
    if (!socket.bookingId) return;
    const { username, userId, ...element } = payload; // keep only the element's own fields
    if (element.id == null || element.id === "") return;
    const saved = await saveElement(socket.bookingId, element);
    broadcast(socket.bookingId, "canvas:updated", saved, socket); // the sender already shows it
  },

  async chat_message(socket, payload = {}) {
    if (!socket.bookingId) return;
    const text = typeof payload.text === "string" ? payload.text.trim() : "";
    if (!text || text.length > 1000) return;
    // The sender comes from the verified token, never from the message itself
    const message = await saveMessage(
      socket.bookingId,
      socket.user.username,
      text,
    );
    broadcast(socket.bookingId, "chat:received", {
      sender: message.sender,
      text: message.text,
      timestamp: message.timestamp,
    }); // to everyone, including the sender
  },
};

export function setupSockets(server) {
  const wss = new WebSocketServer({ server, path: "/ws/room" });

  wss.on("connection", (socket, req) => {
    const token = new URL(req.url, "https://localhost").searchParams.get(
      "token",
    );

    // Messages are handled one at a time, in order, and only after the token check finishes
    socket.queue = (token ? verifyToken(token) : Promise.resolve(null))
      .catch((err) => {
        console.error("WS token check failed:", err.message);
        return null;
      })
      .then((user) => {
        if (!user) return socket.close(1008, "Invalid or missing token");
        socket.user = user;
        console.log(`WS connected: ${user.username}`);
      });

    socket.on("message", (raw) => {
      socket.queue = socket.queue.then(async () => {
        if (!socket.user) return;
        let message;
        try {
          message = JSON.parse(raw.toString());
        } catch {
          return;
        }
        const handler = handlers[message?.type];
        if (!handler)
          return console.log("WS unknown message type:", message?.type);
        try {
          await handler(socket, message.payload);
        } catch (err) {
          console.error(`WS ${message.type} failed:`, err.message);
        }
      });
    });

    socket.on("close", () => {
      leaveRoom(socket);
      console.log(`WS closed: ${socket.user?.username ?? "unknown"}`);
    });
  });
}
