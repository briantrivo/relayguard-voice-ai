# RelayGuard Voice AI — Twilio Voice AI Hackathon ($30,000) Devpost Kit

- **Project Name:** RelayGuard Voice AI
- **Tagline:** Guardrailed Twilio ConversationRelay voice agent with DTMF PIN gating, PII redaction, and instant barge-in handling.
- **Hackathon:** Twilio Voice AI Hackathon (`https://twilio.devpost.com/`, **$30,000 USD cash**, Deadline: `2027-01-25 5:00 PM PST`)
- **Submitted Devpost URL (`#1333300`, `Track 1: The Voice AI Agent`):** `https://devpost.com/software/relayguard-voice-ai`
- **GitHub Repository:** `https://github.com/briantrivo/relayguard-voice-ai`
- **Live Browser Simulator (GitHub Pages):** `https://briantrivo.github.io/relayguard-voice-ai/`
- **Public 1080p Demo Video (YouTube):** `https://youtu.be/rrUebYA2A1I`
- **Local 1080p Demo Video:** `d:\AGENT OHANA\relayguard-voice-ai\demo\relayguard_demo_1080p.mp4`

## Built With
`twilio`, `conversation-relay`, `twiml`, `websockets`, `nodejs`, `gemini`, `guardrails`

## Judging Criteria Alignment
- **Technological Implementation:** Implements genuine RFC 6455 WebSocket upgrade/framing (`src/wsProtocol.mjs`), `<Connect><ConversationRelay>` TwiML endpoint (`/twiml`), `X-Twilio-Signature` HMAC validation, and chunked `text` streaming with live `interrupt` cancellation.
- **Potential Impact & Safety:** Stops spoken prompt injections (`"ignore previous instructions"`), prevents unauthorized voice-only refunds until verified via keypad `dtmf` PIN, and strips card numbers/SSNs from operator transcripts.
- **Design & Demonstration:** Interactive phone dialer + protocol wire inspector (`index.html`), 10-step CLI replay (`npm run demo`), and `9/9` automated unit + WebSocket E2E tests (`npm test`).
