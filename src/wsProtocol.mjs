/**
 * Minimal zero-dependency RFC 6455 WebSocket server & frame codec for Twilio ConversationRelay.
 */

import crypto from "node:crypto";

const WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/**
 * Compute Sec-WebSocket-Accept header per RFC 6455.
 * @param {string} key
 * @returns {string}
 */
export function computeAcceptKey(key) {
  return crypto.createHash("sha1").update(String(key) + WS_MAGIC).digest("base64");
}

/**
 * Encode a UTF-8 WebSocket frame (server -> client, unmasked, or client -> server masked).
 * @param {string|object} payload
 * @param {number} [opcode=0x1]
 * @param {boolean} [mask=false]
 * @returns {Buffer}
 */
export function encodeWsFrame(payload, opcode = 0x1, mask = false) {
  const body =
    typeof payload === "string"
      ? Buffer.from(payload, "utf8")
      : Buffer.isBuffer(payload)
        ? payload
        : Buffer.from(JSON.stringify(payload), "utf8");

  const len = body.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = (mask ? 0x80 : 0x00) | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = (mask ? 0x80 : 0x00) | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = (mask ? 0x80 : 0x00) | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  if (!mask) {
    return Buffer.concat([header, body]);
  }
  const maskKey = crypto.randomBytes(4);
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    masked[i] = body[i] ^ maskKey[i % 4];
  }
  return Buffer.concat([header, maskKey, masked]);
}

/**
 * Decode complete WebSocket frames from an incoming byte buffer.
 * Returns decoded frames plus unconsumed trailing bytes.
 * @param {Buffer} buffer
 * @returns {{ frames: Array<{ opcode: number, data: Buffer }>, rest: Buffer }}
 */
export function decodeWsFrames(buffer) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const opcode = b0 & 0x0f;
    const isMasked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }

    const maskOffset = isMasked ? 4 : 0;
    if (cursor + maskOffset + payloadLen > buffer.length) break;

    let payload = buffer.subarray(cursor + maskOffset, cursor + maskOffset + payloadLen);
    if (isMasked) {
      const maskKey = buffer.subarray(cursor, cursor + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ maskKey[i % 4];
      }
      payload = unmasked;
    }

    frames.push({ opcode, data: payload });
    offset = cursor + maskOffset + payloadLen;
  }

  return { frames, rest: buffer.subarray(offset) };
}

/**
 * Attach a minimal RFC 6455 message dispatcher onto a raw Node upgrade socket.
 * @param {import("node:net").Socket} socket
 * @param {string} wsKey
 * @param {(msg: string) => void} onText
 * @param {() => void} [onClose]
 */
export function acceptWsSocket(socket, wsKey, onText, onClose) {
  const accept = computeAcceptKey(wsKey);
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"),
  );

  let buf = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    const { frames, rest } = decodeWsFrames(buf);
    buf = rest;
    for (const f of frames) {
      if (f.opcode === 0x1) {
        onText(f.data.toString("utf8"));
      } else if (f.opcode === 0x9) {
        socket.write(encodeWsFrame(f.data, 0xA, false));
      } else if (f.opcode === 0x8) {
        socket.end(encodeWsFrame(Buffer.alloc(0), 0x8, false));
        onClose?.();
      }
    }
  });
  socket.on("close", () => onClose?.());
  return {
    sendJson(obj) {
      if (!socket.destroyed) {
        socket.write(encodeWsFrame(obj, 0x1, false));
      }
    },
  };
}
