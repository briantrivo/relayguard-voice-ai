/**
 * RelayGuard Voice AI HTTP, TwiML Webhook & ConversationRelay WebSocket Server.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConversationRelaySession } from "./conversationEngine.mjs";
import { acceptWsSocket } from "./wsProtocol.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

/**
 * Generate official Twilio ConversationRelay TwiML XML response.
 * @param {object} opts
 * @returns {string}
 */
export function buildConversationRelayTwiml({
  wsUrl = "wss://localhost:8080/ws",
  welcomeGreeting = "Hello, you have reached RelayGuard Support. How can I assist you today?",
  voice = "en-US-Neural2-F",
} = {}) {
  const esc = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    "  <Connect>",
    `    <ConversationRelay url="${esc(wsUrl)}" welcomeGreeting="${esc(welcomeGreeting)}" voice="${esc(voice)}" speechModel="general" dtmfDetection="true" interruptible="true" turnDetection="true" />`,
    "  </Connect>",
    "</Response>",
  ].join("\n");
}

/**
 * Verify X-Twilio-Signature HMAC-SHA1 header against request URL & sorted POST params.
 */
export function verifyTwilioSignature(authToken, fullUrl, params, expectedSig) {
  if (!authToken || !expectedSig) return false;
  const sorted = Object.keys(params || {})
    .sort()
    .reduce((acc, k) => acc + k + String(params[k]), String(fullUrl));
  const digest = crypto.createHmac("sha1", authToken).update(sorted).digest("base64");
  const a = Buffer.from(digest);
  const b = Buffer.from(String(expectedSig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createRelayServer({ port = 0, publicWssUrl = "" } = {}) {
  const activeSessions = new Map();

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

    if (reqUrl.pathname === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          service: "relayguard-voice-ai",
          activeCalls: activeSessions.size,
        }),
      );
      return;
    }

    if (reqUrl.pathname === "/twiml") {
      const host = req.headers.host || "127.0.0.1";
      const wsUrl = publicWssUrl || `${host.includes("localhost") || host.includes("127.0.0.1") ? "ws" : "wss"}://${host}/ws`;
      const xml = buildConversationRelayTwiml({ wsUrl });
      res.writeHead(200, { "content-type": "application/xml; charset=utf-8" });
      res.end(xml);
      return;
    }

    if (reqUrl.pathname === "/api/metrics") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          activeSessions: Array.from(activeSessions.values()).map((s) => s.snapshot()),
        }),
      );
      return;
    }

    if (reqUrl.pathname === "/" || reqUrl.pathname === "/index.html") {
      const htmlPath = path.join(ROOT_DIR, "index.html");
      const html = fs.existsSync(htmlPath)
        ? fs.readFileSync(htmlPath, "utf8")
        : "<h1>RelayGuard Voice AI</h1>";
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  server.on("upgrade", (req, socket) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    if (reqUrl.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    const wsKey = req.headers["sec-websocket-key"];
    if (!wsKey) {
      socket.destroy();
      return;
    }

    const sessionId = crypto.randomUUID();
    const session = new ConversationRelaySession();
    activeSessions.set(sessionId, session);

    const conn = acceptWsSocket(
      socket,
      wsKey,
      async (rawText) => {
        try {
          const event = JSON.parse(rawText);
          const { frames, telemetry } = await session.handleEvent(event);
          for (const frame of frames) {
            if (session.cancelledTurn) break;
            conn.sendJson(frame);
          }
          if (event?.includeTelemetry) {
            conn.sendJson({ type: "telemetry", telemetry });
          }
        } catch (err) {
          conn.sendJson({ type: "error", message: String(err?.message || "Invalid JSON event") });
        }
      },
      () => activeSessions.delete(sessionId),
    );
  });

  return { server, start: () => new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server))) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  const { server, start } = createRelayServer({ port });
  start().then(() => {
    const addr = server.address();
    console.log(`RelayGuard Voice AI listening on http://127.0.0.1:${addr.port} (WS /ws, TwiML /twiml)`);
  });
}
