import base64
import json
import os
import time
import requests

ELEVEN_LANGS = {"ceb"}
MODEL_ID = os.environ.get("ELEVENLABS_MODEL", "eleven_v3")

_USAGE_FILE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "tts_cache",
    "eleven_usage.json",
)


def _limit() -> int:
    # Karaniwang 1 credit kada character; i-check sa dashboard mo.
    # Maglaan ng kaunting margin sa 10,000 ng free plan.
    return int(os.environ.get("ELEVENLABS_MONTHLY_CHAR_LIMIT", "8000"))


def _max_per_request() -> int:
    return int(os.environ.get("ELEVENLABS_MAX_CHARS_PER_REQUEST", "250"))


def _enabled() -> bool:
    return os.environ.get("ELEVENLABS_ENABLED", "0").strip() == "1"


def _read_usage() -> dict:
    month = time.strftime("%Y-%m")
    try:
        with open(_USAGE_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if data.get("month") == month:
            return data
    except Exception:
        pass
    return {"month": month, "chars": 0}


def _write_usage(data: dict) -> None:
    try:
        with open(_USAGE_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f)
    except Exception:
        pass


def can_use(text: str) -> bool:
    """True lang kung naka-on, maikli ang teksto, at may natitirang budget."""
    if not _enabled():
        return False
    if not os.environ.get("ELEVENLABS_API_KEY", "").strip():
        return False
    if len(text) > _max_per_request():
        return False
    return _read_usage()["chars"] + len(text) <= _limit()


def synthesize_mp3_b64(text: str) -> str:
    key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
    voice = os.environ.get("ELEVENLABS_VOICE_ID", "").strip()
    if not key or not voice:
        raise RuntimeError("ElevenLabs key/voice ID not configured")

    resp = requests.post(
        f"https://api.elevenlabs.io/v1/text-to-speech/{voice}",
        params={"output_format": "mp3_44100_128"},
        headers={"xi-api-key": key, "Content-Type": "application/json"},
        json={"text": text, "model_id": MODEL_ID},
        timeout=30,
    )
    if resp.status_code != 200:
        raise RuntimeError(f"ElevenLabs {resp.status_code}: {resp.text[:200]}")

    usage = _read_usage()
    usage["chars"] += len(text)
    _write_usage(usage)
    print(f"[LOLO TTS] ElevenLabs used {usage['chars']}/{_limit()} chars this month")

    return base64.b64encode(resp.content).decode("ascii")