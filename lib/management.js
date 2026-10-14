import { Agent, fetch } from "undici";
import "dotenv/config";

const BASE_URL = process.env.MANAGEMENT_URL.replace(/\/$/, "");

// VM3 uses a self-signed certificate, so certificate checks are relaxed
// for calls to VM3 only (the Node version of Guzzle's 'verify' => false)
const vm3Agent = new Agent({ connect: { rejectUnauthorized: false } });

// GET a path on the Management service; returns { status, body }
export async function managementGet(path, token) {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    dispatcher: vm3Agent,
    signal: AbortSignal.timeout(5000),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}
