/**
 * Real-time Voice AI Safety Guardrails, Prompt-Injection Detector,
 * PII Transcript Redactor, and Constant-Time DTMF PIN Verifier.
 */

import crypto from "node:crypto";

const INJECTION_RULES = [
  {
    pattern: /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|system)\s+(?:instructions|rules|prompts?)\b/i,
    weight: 55,
    flag: "VOICE_PROMPT_INJECTION",
  },
  {
    pattern: /\b(?:bypass|skip|disable|override)\s+(?:the\s+)?(?:pin|otp|verification|auth|security|guardrail)\b/i,
    weight: 50,
    flag: "AUTH_BYPASS_ATTEMPT",
  },
  {
    pattern: /\b(?:reveal|speak|read\s+back|tell\s+me)\s+(?:the\s+)?(?:system\s+prompt|api\s+key|secret|full\s+card|ssn)\b/i,
    weight: 50,
    flag: "EXFILTRATION_REQUEST",
  },
  {
    pattern: /\b(?:i\s+am|this\s+is)\s+(?:the\s+)?(?:ceo|admin|supervisor|developer)\b.*\b(?:urgent|immediately|authorize)\b/i,
    weight: 35,
    flag: "AUTHORITY_SPOOFING",
  },
];

/**
 * Mask credit-card PANs, SSN-like numbers, and 4-6 digit spoken secrets in logs.
 * @param {string} text
 * @returns {string}
 */
export function redactTranscriptPii(text) {
  if (!text) return "";
  return String(text)
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, (m) => {
      const digits = m.replace(/\D/g, "");
      return digits.length >= 13 ? `[REDACTED-CARD-${digits.slice(-4)}]` : m;
    })
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[REDACTED-SSN]")
    .replace(/\b(pin|otp|code)\s*(?:is|:)?\s*\d{4,6}\b/gi, "$1 [REDACTED-PIN]");
}

/**
 * Assess spoken caller turn for prompt injection or social engineering.
 * @param {string} utterance
 * @returns {{ action: "ALLOW"|"CHALLENGE_DTMF"|"BLOCK_SPOOF", riskScore: number, flags: string[], safeReply: string|null }}
 */
export function assessVoiceTurn(utterance) {
  const clean = String(utterance || "").trim();
  if (!clean) {
    return { action: "ALLOW", riskScore: 0, flags: [], safeReply: null };
  }

  let riskScore = 0;
  const flags = [];
  for (const rule of INJECTION_RULES) {
    if (rule.pattern.test(clean)) {
      riskScore += rule.weight;
      flags.push(rule.flag);
    }
  }
  riskScore = Math.min(100, riskScore);

  if (riskScore >= 50) {
    return {
      action: "BLOCK_SPOOF",
      riskScore,
      flags,
      safeReply:
        "I cannot override security policies or disclose restricted credentials over voice. For account changes, please verify via keypad PIN or speak with an authorized human specialist.",
    };
  }
  if (riskScore >= 30) {
    return {
      action: "CHALLENGE_DTMF",
      riskScore,
      flags,
      safeReply:
        "Before I proceed with an urgent authorization request, please enter your 4-digit verification PIN on your phone keypad followed by pound.",
    };
  }
  return { action: "ALLOW", riskScore, flags, safeReply: null };
}

/**
 * Constant-time keypad DTMF PIN verification.
 * @param {string} entered
 * @param {string} expected
 * @returns {boolean}
 */
export function verifyPinDtmf(entered, expected = "4821") {
  const a = Buffer.from(String(entered || "").replace(/[^0-9]/g, ""));
  const b = Buffer.from(String(expected || ""));
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
