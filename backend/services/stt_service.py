"""
backend/services/stt_service.py
─────────────────────────────────────────────────────────────────────────────
Speech-to-Text service using Groq Whisper.

Dialects (Cebuano, Ilocano, Hiligaynon, Waray) are not supported by Whisper,
so we force "tl" and add a hint containing dialect words. The chat AI then
identifies the real language from the text.
─────────────────────────────────────────────────────────────────────────────
"""

import base64
from io import BytesIO
import time
from typing import Dict, Any
from config import Config

_groq_client = None

# Mga wikang tanggap ng Whisper
_WHISPER_LANG = {"fil": "tl", "tl": "tl", "en": "en"}

# Mga wikang dialect / auto: pinipilit sa "tl" at nilalagyan ng hint
_DIALECT_CODES = ("auto", "ceb", "ilo", "hil", "war")

# Ipasuri sa native speaker
_ALL_DIALECT_HINT = (
    "Kumusta, Lolo? Gikapoy na ko karon, unsa'y buhaton nako? "
    "Nabannogak ita, ania ti aramidek? "
    "Gabay-an na ako, ano ang himuon ko? "
    "Naruruyag ako yana, ano an akon buruhaton?"
)


def _get_groq_client():
    global _groq_client
    if _groq_client is not None:
        return _groq_client
    if not Config.GROQ_API_KEY:
        return None
    try:
        from groq import Groq
        _groq_client = Groq(api_key=Config.GROQ_API_KEY)
        return _groq_client
    except Exception as exc:
        print(f"[LOLO STT] Failed to initialize Groq client: {exc}")
        return None


class STTService:

    @staticmethod
    def transcribe_audio(
        audio_b64: str,
        mime_type: str = "audio/m4a",
        language: str = "fil",
    ) -> Dict[str, Any]:
        request_started_at = time.perf_counter()
        if not audio_b64:
            return {"success": False, "error": "audio_b64 is required."}

        # Strip data URL prefix if present
        if "," in audio_b64:
            audio_b64 = audio_b64.split(",", 1)[1]

        decode_started_at = time.perf_counter()
        try:
            audio_bytes = base64.b64decode(audio_b64)
        except Exception as exc:
            return {"success": False, "error": f"Invalid base64 audio: {exc}"}
        print(f"[LATENCY] stt_base64_decode_ms={(time.perf_counter() - decode_started_at) * 1000:.0f} bytes={len(audio_bytes)}")

        if len(audio_bytes) < 100:
            return {"success": False, "error": "Audio recording is too short or empty."}

        client = _get_groq_client()
        if not client:
            return {"success": False, "error": "stt_unavailable", "text": ""}

        ext = "m4a"
        if "wav" in mime_type:
            ext = "wav"
        elif "mp3" in mime_type or "mpeg" in mime_type:
            ext = "mp3"
        elif "webm" in mime_type:
            ext = "webm"
        elif "ogg" in mime_type:
            ext = "ogg"
        elif "flac" in mime_type:
            ext = "flac"

        # ── Language selection ───────────────────────────────────────────────
        base_lang = (language or "fil").split("-")[0].lower()
        if base_lang in _DIALECT_CODES:
            iso_lang = "tl"
            hint = _ALL_DIALECT_HINT
        else:
            iso_lang = _WHISPER_LANG.get(base_lang, "tl")
            hint = None

        upload_started_at = time.perf_counter()
        audio_file = BytesIO(audio_bytes)
        try:
            kwargs = {
                "model": Config.GROQ_STT_MODEL,
                "file": (f"audio.{ext}", audio_file, mime_type),
                "response_format": "text",
                "language": iso_lang,
            }
            if hint:
                kwargs["prompt"] = hint

            print(f"[LATENCY] stt_upload_prepare_ms={(time.perf_counter() - upload_started_at) * 1000:.0f}")
            whisper_started_at = time.perf_counter()
            transcription = client.audio.transcriptions.create(**kwargs)
            print(f"[LATENCY] whisper_inference_ms={(time.perf_counter() - whisper_started_at) * 1000:.0f}")

            text = (transcription if isinstance(transcription, str) else str(transcription)).strip()

            if not text or len(text) < 2:
                return {"success": False, "text": "", "error": "no_speech", "language": language}

            return {
                "success": True,
                "text": text,
                "confidence": 0.95,
                "language": language,
                "source": "groq_whisper",
            }

        except Exception as exc:
            err_str = str(exc)
            if "429" in err_str or "rate_limit" in err_str.lower():
                print("[LOLO STT] Groq rate limit hit.")
                return {"success": False, "text": "", "error": "quota_exceeded", "language": language}
            print(f"[LOLO STT] Groq transcription error: {exc}")
            return {"success": False, "text": "", "error": str(exc), "language": language}

        finally:
            audio_file.close()
            print(f"[LATENCY] stt_service_total_ms={(time.perf_counter() - request_started_at) * 1000:.0f}")
            audio_file.close()
