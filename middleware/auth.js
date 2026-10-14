import { managementGet } from "../lib/management.js";

// Tokens VM3 has already confirmed, cached for 60 seconds so the
// front-end's frequent polling doesn't call VM3 on every request
const verified = new Map();
const CACHE_MS = 60 * 1000;

// Asks VM3 whether a token is valid. Returns { id, username } or null.
// Also used later by the web sockets.
export async function verifyToken(token) {
  const cached = verified.get(token);
  if (cached && cached.expires > Date.now()) return cached.user;

  const result = await managementGet("/verify", token);
  if (result.status !== 200) {
    verified.delete(token);
    return null;
  }
  const user = { id: result.body.userId, username: result.body.username };
  verified.set(token, { user, expires: Date.now() + CACHE_MS });
  return user;
}

export async function requireAuth(req, res, next) {
  const [scheme, token] = (req.headers.authorization ?? "").split(" ");
  if (scheme !== "Bearer" || !token)
    return res
      .status(401)
      .json({ error: "Authentication required. Please log in." });

  let user;
  try {
    user = await verifyToken(token);
  } catch (err) {
    console.error("Management service unreachable:", err.message);
    return res
      .status(502)
      .json({
        error: "Could not reach the management service to check your login.",
      });
  }
  if (!user)
    return res
      .status(401)
      .json({ error: "Invalid or expired token. Please log in again." });

  req.user = user;
  next();
}
