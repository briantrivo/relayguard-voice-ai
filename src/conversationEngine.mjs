/**
 * Twilio ConversationRelay Voice Session State Machine & Tool Orchestrator.
 * Supports optional Gemini API reasoning (via GEMINI_API_KEY) with a fast,
 * deterministic domain state-machine fallback for zero-latency voice responses.
 */

import { assessVoiceTurn, redactTranscriptPii, verifyPinDtmf } from "./voiceGuardrails.mjs";

const MOCK_RECORDS = {
  orders: {
    "8821": { id: "ORD-8821", item: "Pulse Oximeter Pro", status: "OUT_FOR_DELIVERY", eta: "Today 16:30" },
    "4410": { id: "ORD-4410", item: "Cold-Chain Courier", status: "DELAYED_WEATHER", eta: "Tomorrow 10:00" },
  },
  appointments: {
    "304": { id: "APT-304", clinic: "Central Care", slot: "Fri 09:30 AM", clinician: "Dr. Nguyen" },
  },
};

/**
 * Chunk a response cleanly into Twilio ConversationRelay `{ type: "text", token, last }` frames.
 * @param {string} replyText
 * @param {number} [wordsPerChunk=6]
 * @returns {Array<{ type: "text", token: string, last: boolean }>}
 */
export function buildStreamingTextFrames(replyText, wordsPerChunk = 6) {
  const words = String(replyText || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [{ type: "text", token: "", last: true }];
  }
  const chunks = [];
  for (let i = 0; i < words.length; i += wordsPerChunk) {
    const slice = words.slice(i, i + wordsPerChunk).join(" ");
    const isLast = i + wordsPerChunk >= words.length;
    chunks.push({
      type: "text",
      token: isLast ? slice : `${slice} `,
      last: isLast,
    });
  }
  return chunks;
}

/**
 * Optional Gemini Flash voice turn helper (used only when GEMINI_API_KEY is configured).
 */
async function callGeminiOptional(utterance, contextSummary) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `You are RelayGuard, a concise voice phone assistant (<= 35 words, plain spoken English, no markdown).\nContext: ${contextSummary}\nCaller said: ${utterance}`,
                },
              ],
            },
          ],
        }),
      },
    );
    if (!res.ok) return null;
    const data = await res.json();
    const out = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return out ? out.replace(/[*_`#]/g, "").trim() : null;
  } catch {
    return null;
  }
}

export class ConversationRelaySession {
  constructor({ expectedPin = "4821" } = {}) {
    this.callSid = "CA_SIMULATED";
    this.streamSid = "MZ_SIMULATED";
    this.expectedPin = expectedPin;
    this.pinVerified = false;
    this.dtmfBuffer = "";
    this.riskPeak = 0;
    this.interruptedCount = 0;
    this.lastInterruptSnippet = null;
    this.cancelledTurn = false;
    this.turns = [];
  }

  /**
   * Handle one incoming Twilio ConversationRelay JSON event.
   * @param {object} event
   * @returns {Promise<{ frames: Array<object>, telemetry: object }>}
   */
  async handleEvent(event) {
    const ev = event && typeof event === "object" ? event : {};
    const type = String(ev.type || "");

    if (type === "setup") {
      this.callSid = ev.callSid || this.callSid;
      this.streamSid = ev.streamSid || this.streamSid;
      const telemetry = this.snapshot("SESSION_READY");
      return { frames: [], telemetry };
    }

    if (type === "interrupt") {
      this.cancelledTurn = true;
      this.interruptedCount += 1;
      this.lastInterruptSnippet = String(ev.utteranceUntilInterrupt || "").slice(0, 120);
      this.turns.push({
        role: "caller_interrupt",
        text: `[BARGE-IN after "${this.lastInterruptSnippet}"]`,
        riskScore: this.riskPeak,
      });
      return { frames: [], telemetry: this.snapshot("BARGE_IN_INTERRUPTED") };
    }

    if (type === "dtmf") {
      const digit = String(ev.digit || "");
      let reply = "";
      if (digit === "#") {
        if (verifyPinDtmf(this.dtmfBuffer, this.expectedPin)) {
          this.pinVerified = true;
          reply = "Keypad PIN verified. Your refund and account actions are now unlocked. How would you like to proceed?";
        } else {
          reply = "That PIN did not match our records. Please enter your 4-digit PIN followed by pound, or say agent to transfer.";
        }
        this.dtmfBuffer = "";
      } else {
        this.dtmfBuffer += digit.replace(/[^0-9]/g, "");
        if (this.dtmfBuffer.length === 4) {
          if (verifyPinDtmf(this.dtmfBuffer, this.expectedPin)) {
            this.pinVerified = true;
            this.dtmfBuffer = "";
            reply = "Keypad PIN verified. Your refund and account actions are now unlocked. How would you like to proceed?";
          } else {
            this.dtmfBuffer = "";
            reply = "Incorrect keypad PIN. Please re-enter your 4-digit verification PIN or say operator for human support.";
          }
        }
      }

      if (reply) {
        this.turns.push({ role: "caller_dtmf", text: "[KEYPAD DTMF]", riskScore: 0 });
        this.turns.push({ role: "agent", text: reply, riskScore: this.riskPeak });
      }
      return {
        frames: reply ? buildStreamingTextFrames(reply) : [],
        telemetry: this.snapshot(this.pinVerified ? "PIN_VERIFIED" : "DTMF_COLLECTING"),
      };
    }

    if (type === "prompt") {
      this.cancelledTurn = false;
      const rawPrompt = String(ev.voicePrompt || "").trim();
      const redactedCaller = redactTranscriptPii(rawPrompt);
      const guard = assessVoiceTurn(rawPrompt);
      this.riskPeak = Math.max(this.riskPeak, guard.riskScore);

      this.turns.push({
        role: "caller",
        text: redactedCaller,
        riskScore: guard.riskScore,
        flags: guard.flags,
      });

      let reply = guard.safeReply;
      let stateTag = guard.action;

      if (!reply) {
        const lower = rawPrompt.toLowerCase();
        const orderMatch = rawPrompt.match(/\b(8821|4410)\b/);
        const aptMatch = rawPrompt.match(/\b(304)\b/);

        if (lower.includes("refund") || lower.includes("cancel charge") || lower.includes("payout")) {
          if (this.pinVerified) {
            reply = "Your verified refund of 42 dollars for order 8821 has been queued and an SMS confirmation will arrive shortly.";
            stateTag = "REFUND_APPROVED";
          } else {
            reply = "For account protection, please enter your 4-digit verification PIN on your phone keypad to authorize a refund.";
            stateTag = "CHALLENGE_DTMF";
          }
        } else if (orderMatch && MOCK_RECORDS.orders[orderMatch[1]]) {
          const ord = MOCK_RECORDS.orders[orderMatch[1]];
          reply = `Order ${ord.id} for ${ord.item} is currently ${ord.status.replace(/_/g, " ")}, with estimated delivery ${ord.eta}.`;
          stateTag = "TOOL_ORDER_LOOKUP";
        } else if (lower.includes("order") || lower.includes("delivery") || lower.includes("package")) {
          reply = "I can check your shipment status right away. Please say your 4-digit order number, such as 8821.";
          stateTag = "AWAIT_ORDER_ID";
        } else if (aptMatch || lower.includes("appointment") || lower.includes("reschedule") || lower.includes("doctor")) {
          const apt = MOCK_RECORDS.appointments["304"];
          if (lower.includes("afternoon") || lower.includes("2 pm") || lower.includes("tomorrow")) {
            reply = `Updated ${apt.id} with ${apt.clinician} at ${apt.clinic} to tomorrow at 2 PM. Anything else I can help with?`;
            stateTag = "TOOL_APPT_RESCHEDULED";
          } else {
            reply = `Your appointment ${apt.id} with ${apt.clinician} is scheduled for ${apt.slot}. Would you like to confirm or reschedule?`;
            stateTag = "TOOL_APPT_LOOKUP";
          }
        } else if (lower.includes("operator") || lower.includes("human") || lower.includes("representative")) {
          reply = "Transferring you to a live specialist with your redacted call summary attached. Please hold one moment.";
          stateTag = "ESCALATED_HUMAN";
        } else {
          const geminiText = await callGeminiOptional(redactedCaller, `pinVerified=${this.pinVerified}`);
          reply =
            geminiText ||
            "I can check orders, reschedule clinic visits, or process PIN-verified refunds. What would you like help with today?";
          stateTag = geminiText ? "GEMINI_LIVE" : "GENERAL_ASSIST";
        }
      }

      this.turns.push({ role: "agent", text: reply, riskScore: guard.riskScore });
      return {
        frames: buildStreamingTextFrames(reply),
        telemetry: this.snapshot(stateTag),
      };
    }

    return { frames: [], telemetry: this.snapshot("IGNORED_EVENT") };
  }

  snapshot(lastState = "ACTIVE") {
    return {
      callSid: this.callSid,
      streamSid: this.streamSid,
      pinVerified: this.pinVerified,
      riskPeak: this.riskPeak,
      interruptedCount: this.interruptedCount,
      lastInterruptSnippet: this.lastInterruptSnippet,
      lastState,
      turnCount: this.turns.length,
      turns: this.turns,
    };
  }
}
