"""Render a narrated 1080p demo video of RelayGuard Voice AI running live over Node WS."""

from __future__ import annotations

import asyncio
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DEMO_DIR = Path(__file__).resolve().parent
DEMO_DIR.mkdir(parents=True, exist_ok=True)


SCENES = [
    (
        "slide_01_order.png",
        "RelayGuard Voice AI connects live Twilio ConversationRelay calls over WebSockets, "
        "resolving real-time order lookups like Order 8821 in milliseconds.",
        ["btnOrder"],
    ),
    (
        "slide_02_spoof.png",
        "When a caller speaks a prompt injection attack or leaks credit card numbers, "
        "RelayGuard raises the risk score to 100, blocks bypasses, and redacts card digits from logs.",
        ["btnSpoof"],
    ),
    (
        "slide_03_interrupt.png",
        "Built-in barge-in handling processes Twilio interrupt events mid-sentence, "
        "halting audio playback cleanly while keeping session state synced.",
        ["btnInterrupt"],
    ),
    (
        "slide_04_pin_refund.png",
        "High-risk refunds stay gated until the caller enters a 4-digit keypad DTMF PIN, "
        "unlocking safe approval over standard ConversationRelay.",
        ["btnPinRefund"],
    ),
]


async def synth_audio(text: str, out_audio: Path) -> Path:
    import os
    import edge_tts

    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("HTTP_PROXY") or None
    try:
        comm = edge_tts.Communicate(text, "en-US-AndrewNeural", rate="+4%", proxy=proxy)
        await comm.save(str(out_audio))
        return out_audio
    except Exception:
        # Fallback to native Windows SAPI TTS (.wav) if edge-tts WebSocket is blocked
        wav_path = out_audio.with_suffix(".wav")
        safe_txt = text.replace("'", "''")
        ps_cmd = (
            "Add-Type -AssemblyName System.Speech; "
            "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
            f"$s.SetOutputToWaveFile('{wav_path}'); "
            f"$s.Speak('{safe_txt}'); "
            "$s.Dispose()"
        )
        subprocess.run(["powershell", "-NoProfile", "-Command", ps_cmd], check=True)
        return wav_path


def probe_duration(media: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(media),
        ],
        text=True,
    )
    return max(2.0, float(out.strip()))


def main() -> None:
    # 1. Start live Node server on ephemeral port 18891
    env = {"PORT": "18891"}
    import os

    full_env = os.environ.copy()
    full_env.update(env)
    srv = subprocess.Popen(["node", "src/server.mjs"], cwd=str(ROOT), env=full_env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    time.sleep(1.2)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 1920, "height": 1080})
            page.goto("http://127.0.0.1:18891/", wait_until="networkidle")
            page.wait_for_timeout(600)

            for fname, _, btn_ids in SCENES:
                for bid in btn_ids:
                    page.click(f"#{bid}")
                    page.wait_for_timeout(450)
                page.screenshot(path=str(DEMO_DIR / fname))
            browser.close()
    finally:
        srv.terminate()
        srv.wait(timeout=5)

    # 2. Generate TTS clips and build scene segments
    segments: list[Path] = []
    for idx, (fname, narration, _) in enumerate(SCENES, 1):
        audio_in = asyncio.run(synth_audio(narration, DEMO_DIR / f"scene_{idx:02d}.mp3"))
        dur = probe_duration(audio_in) + 0.6
        seg = DEMO_DIR / f"seg_{idx:02d}.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-loop",
                "1",
                "-i",
                str(DEMO_DIR / fname),
                "-i",
                str(audio_in),
                "-c:v",
                "libx264",
                "-tune",
                "stillimage",
                "-pix_fmt",
                "yuv420p",
                "-vf",
                "scale=1920:1080",
                "-r",
                "30",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-t",
                f"{dur:.2f}",
                str(seg),
            ],
            check=True,
            capture_output=True,
        )
        segments.append(seg)

    concat_txt = DEMO_DIR / "concat.txt"
    concat_txt.write_text("\n".join(f"file '{s.name}'" for s in segments), encoding="utf-8")
    out_mp4 = DEMO_DIR / "relayguard_demo_1080p.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_txt),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
            str(out_mp4),
        ],
        cwd=str(DEMO_DIR),
        check=True,
        capture_output=True,
    )

    for idx in range(1, len(SCENES) + 1):
        for ext in ("mp3", "mp4"):
            p = DEMO_DIR / (f"scene_{idx:02d}.mp3" if ext == "mp3" else f"seg_{idx:02d}.mp4")
            if p.exists():
                p.unlink()
    if concat_txt.exists():
        concat_txt.unlink()

    final_dur = probe_duration(out_mp4)
    print(f"[OK] Built {out_mp4} ({final_dur:.2f}s, {out_mp4.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
