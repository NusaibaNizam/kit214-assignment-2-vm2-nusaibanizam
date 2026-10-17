import express from "express";
import https from "https";
import fs from "fs";
import pool from "./db.js";
import accessRouter from "./routes/access.js";
import canvasRouter from "./routes/canvas.js";
import chatRouter from "./routes/chat.js";
import { setupSockets } from "./lib/sockets.js";
import customRouter from './routes/custom.js';

const app = express();
app.use(express.json());

// CORS: allows the front-end to call this API
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header(
    "Access-Control-Allow-Headers",
    "Origin, X-Requested-With, Content-Type, Accept, x-api-key, Authorization",
  );
  res.header(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, DELETE, OPTIONS, QUERY",
  );
  if (req.method === "OPTIONS") return res.sendStatus(200);
  next();
});

// Health check, to confirm VM2 is up
app.get("/info", (req, res) => {
  res.json({ name: "Nusaiba - Room Service", studentId: "203819" });
});

app.use("/access", accessRouter);
app.use("/canvas", canvasRouter);
app.use("/chat", chatRouter);
app.use('/', customRouter); 

// Unknown endpoint: JSON 404
app.use((req, res) => {
  res.status(404).json({ error: "Endpoint not found." });
});

// Bad JSON or unexpected error: JSON response
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed")
    return res.status(400).json({ error: "Request body is not valid JSON." });
  console.error(err);
  res.status(500).json({ error: "Internal server error." });
});

pool
  .query("SELECT 1")
  .then(() => console.log("MySQL connected"))
  .catch((err) => console.error("MySQL connection failed:", err.message));

try {
  const options = {
    key: fs.readFileSync("/etc/ssl/private/apache-selfsigned.key"),
    cert: fs.readFileSync("/etc/ssl/certs/apache-selfsigned.crt"),
  };
  const server = https.createServer(options, app);
  setupSockets(server); // web sockets share the same port as the REST API
  server.listen(3389, () =>
    console.log("Room service HTTPS running on port 3389"),
  );
} catch (e) {
  console.error("Error starting HTTPS server:", e);
}
