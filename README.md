# RelayGuard Voice AI — Twilio ConversationRelay Security & Barge-In Agent

Built for the **Twilio Voice AI Hackathon** (`https://twilio.devpost.com/`, **$30,000 USD**, Dec 1, 2026 – Jan 25, 2027).

**RelayGuard Voice AI** is a zero-dependency Node.js (`v20+` / `v24`) **Twilio ConversationRelay** server and browser phone cockpit that protects AI voice agents against spoken prompt injection, social-engineering refund fraud, PII leaks in logs, and awkward barge-in audio collisions.

## Live Demo & Media
- **Devpost Submission (`Track 1: The Voice AI Agent`):** `https://devpost.com/software/relayguard-voice-ai`
- **Live Interactive Web Simulator (GitHub Pages):** `https://briantrivo.github.io/relayguard-voice-ai/`
- **Public 1080p YouTube Demo:** `https://youtu.be/rrUebYA2A1I`
- **GitHub Repository:** `https://github.com/briantrivo/relayguard-voice-ai`
- **Local Narrated 1080p Demo:** `demo/relayguard_demo_1080p.mp4`

## Key Features (Twilio ConversationRelay Native)
1. **Official `<ConversationRelay>` TwiML Webhook (`POST/GET /twiml`):** Emits valid XML with `dtmfDetection="true"`, `interruptible="true"`, `turnDetection="true"`, plus optional HMAC-SHA1 `X-Twilio-Signature` verification (`verifyTwilioSignature`).
2. **Pure RFC 6455 WebSocket Engine (`WS /ws`):** Handles `setup`, `prompt`, `dtmf`, and `interrupt` client events while streaming chunked `{ type: "text", token, last }` TTS payloads—halting immediately when `interrupt` fires (`utteranceUntilInterrupt`).
3. **Real-Time Voice Safety Guardrails (`src/voiceGuardrails.mjs`):**
   - Scores and blocks spoken prompt-injection & auth-bypass phrases (`BLOCK_SPOOF`).
   - Enforces constant-time **4-digit keypad DTMF PIN (`4821`)** verification before high-risk refunds (`CHALLENGE_DTMF` -> `REFUND_APPROVED`).
   - Masks credit-card PANs, SSNs, and spoken PINs cleanly (`redactTranscriptPii`).
4. **Dual-Mode Intelligence:** Uses live **Gemini 2.5 Flash** when `GEMINI_API_KEY` is set, with a fast deterministic tool fallback (`ORD-8821`, `APT-304`, refund gate) for zero-key local evaluation.

## Run Locally & Test (`0` External Installs Required)
```bash
npm test       # 9/9 unit, TwiML, HMAC & live RFC 6455 WebSocket E2E tests PASS
npm run demo   # Run deterministic 10-step ConversationRelay CLI walkthrough
npm start      # Start HTTP + TwiML (/twiml) + WebSocket (/ws) server on :8080
```
