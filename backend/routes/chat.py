"""
backend/routes/chat.py
─────────────────────────────────────────────────────────────────────────────
LOLO PAT Chat Blueprint

Phase 6 Upgrades:
  - Fetches relevant memories before generating AI response
  - Injects memories into the system prompt via assistant_service
  - Triggers async memory extraction after each reply (zero latency impact)
  - Health endpoint updated to reflect Phase 6 capabilities

Endpoints:
  POST /api/lolo/chat    → Send a message, get AI response + emotion
  POST /api/lolo/chat/stream → Stream response text for incremental speech
  GET  /api/lolo/health  → LOLO-specific health check
─────────────────────────────────────────────────────────────────────────────
"""

import json
import re
import time
import uuid
from datetime import datetime, timezone

from flask import Blueprint, Response, jsonify, request, stream_with_context

from config import Config
import assistant_service

# ─── Blueprint ────────────────────────────────────────────────────────────────

lolo_chat_bp = Blueprint("lolo_chat", __name__, url_prefix="/api/lolo")

# ─── Valid Emotion Set ────────────────────────────────────────────────────────

_VALID_EMOTIONS = set(assistant_service.SUPPORTED_EMOTIONS)

# ─── Safety Fallback: Keyword Emotion Detection ───────────────────────────────

_EMOTION_KEYWORDS: list[tuple[list[str], str]] = [
    (["masaya", "maligaya", "wonderful", "great", "maganda", "mabuti", "happy", "congratulations", "binabati"], "happy"),
    (["sobrang", "wow", "kamangha-mangha", "incredible", "amazing", "excited", "napakasaya", "!!"], "excited"),
    (["nalulungkot", "sorry", "pasensya", "naiintindihan", "kawawa", "sad", "patawad"], "sad"),
    (["hmm", "tingnan", "pag-isipan", "let me think", "siguro", "baka", "thinking"], "thinking"),
    (["talaga", "ay naku", "grabe", "hindi ko alam", "surprised", "nagulat"], "surprised"),
    (["antok", "pahinga", "matulog", "magpahinga", "rest", "sleepy", "pagod"], "sleepy"),
]

_GREETING_PATTERNS = [
    "magandang", "kumusta", "kamusta", "hello", "hi",
    "good morning", "good afternoon", "good evening",
]


def _detect_emotion(text: str) -> str:
    """Last-resort keyword emotion detection (used only when AI doesn't return valid emotion)."""
    lower = text.lower()
    if any(g in lower for g in _GREETING_PATTERNS) and len(text) < 200:
        return "happy"
    for keywords, emotion in _EMOTION_KEYWORDS:
        if any(kw in lower for kw in keywords):
            return emotion
    return "neutral"


def _extract_action(text: str):
    """Extract [ACTION:TAG] from plain-text (legacy safety)."""
    import re
    match = re.search(r"\[ACTION:([A-Z_]+)\]", text)
    return match.group(1) if match else None


# ─── POST /api/lolo/chat ─────────────────────────────────────────────────────

@lolo_chat_bp.route("/chat", methods=["POST", "OPTIONS"])
def lolo_chat():
    """
    Main LOLO PAT chat endpoint.

    Phase 6 flow:
      1. Validate request
      2. Fetch relevant memories from Supabase
      3. Generate AI response (memories injected into system prompt)
      4. Return response immediately
      5. Extract new memories in background thread (no latency)

    Request JSON:
        {
            "userId":         123,
            "message":        "Kumusta Lolo",
            "conversationId": "uuid",           // optional
            "language":       "fil",            // optional
            "history":        [...],            // optional
            "userProfile":    { ... }           // optional
        }

    Response JSON:
        {
            "success":        true,
            "message":        "Magandang araw po!",
            "emotion":        "happy",
            "conversationId": "uuid",
            "action":         null,
            "source":         "gemini"
        }
    """
    if request.method == "OPTIONS":
        return ("", 204)

    data = request.get_json(silent=True) or {}

    # ── Validate ───────────────────────────────────────────────────────────────
    user_id_raw = data.get("userId")
    message: str = str(data.get("message") or data.get("text") or "").strip()

    if not user_id_raw:
        return jsonify({"success": False, "error": "userId is required."}), 400

    try:
        user_id = int(user_id_raw)
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "userId must be an integer."}), 400

    if not message:
        return jsonify({
            "success": True,
            "message": (
                "Kumusta po kayo! Ako po si Lolo Pat. "
                "Ano po ang maipaglilingkod ko sa inyo ngayon?"
            ),
            "emotion":        "happy",
            "conversationId": data.get("conversationId") or str(uuid.uuid4()),
            "action":         None,
            "source":         "companion_default",
        }), 200

    request_started_at = time.perf_counter()
    print("[LATENCY] flask_request_received=0ms")

    # ── Build context ──────────────────────────────────────────────────────────
    conversation_id: str = data.get("conversationId") or str(uuid.uuid4())
    language: str = data.get("language", "fil")

    history: list[dict] = data.get("history") or []
    history = history[-(Config.LOLO_CONVERSATION_HISTORY_LIMIT):]

    user_profile: dict = data.get("userProfile") or data.get("user_profile") or {}

    print(
        f"[LOLO PAT] Chat | user={user_id} | conv={conversation_id[:8]}… "
        f"| lang={language} | msg_len={len(message)}"
    )

    # ── Phase 6: Fetch relevant memories ─────────────────────────────────────
    memories: list[dict] = []
    memory_started_at = time.perf_counter()
    try:
        from services.memory_service import get_relevant_memories
        memories = get_relevant_memories(
            user_id,
            message,
            limit=Config.LOLO_MAX_MEMORY_INJECT,
            timeout=(1, 2),
            max_attempts=1,
        )
        if memories:
            print(f"[LOLO Memory] Injecting {len(memories)} memories for user {user_id}")
    except Exception as mem_exc:
        # Table may not exist yet — chat still works fine without memories
        print(f"[LOLO Memory] Could not fetch memories (is the table created?): {mem_exc}")
    print(
        f"[LATENCY] memory_lookup="
        f"{(time.perf_counter() - memory_started_at) * 1000:.0f}ms"
    )

    # ── Generate AI Response ───────────────────────────────────────────────────
    groq_started_at = time.perf_counter()
    try:
        result = assistant_service.generate_assistant_response(
            message=message,
            history=history,
            user_profile=user_profile,
            memories=memories,          # Phase 6: pass memories to AI
            language=language,
        )

        reply_text: str = result.get("text") or result.get("message") or ""
        source: str     = result.get("source", "companion_default")
        print(
            f"[LATENCY] groq_response="
            f"{(time.perf_counter() - groq_started_at) * 1000:.0f}ms"
        )

        # Emotion: prefer AI-provided, fall back to keyword detection
        ai_emotion: str = result.get("emotion", "")
        emotion: str = (
            ai_emotion if ai_emotion in _VALID_EMOTIONS
            else _detect_emotion(reply_text)
        )

        # Action: prefer AI-provided, fall back to text extraction
        action: str | None = result.get("action") or _extract_action(reply_text)

        print(
            f"[LOLO PAT] Reply | source={source} | emotion={emotion} "
            f"| action={action} | chars={len(reply_text)} | memories_used={len(memories)}"
        )

        # ── Phase 6: Extract memories in background (no latency) ──────────────
        try:
            from services.memory_service import extract_and_store_async
            extract_and_store_async(message, reply_text, user_id, conversation_id)
        except Exception as ext_exc:
            print(f"[LOLO Memory] Could not start extraction thread: {ext_exc}")

        # ── Inline TTS: generate audio in the same round-trip ─────────────────
        audio_b64 = None
        tts_started_at = time.perf_counter()
        try:
            from services.tts_service import TTSService
            tts_result = TTSService.process_tts_request(
                text=reply_text,
                language=language,
                speech_rate=Config.LOLO_TTS_RATE,
                speech_pitch=Config.LOLO_TTS_PITCH,
            )
            if tts_result.get("success"):
                audio_b64 = tts_result.get("audioBase64")
        except Exception as tts_exc:
            print(f"[LOLO TTS] Inline TTS failed: {tts_exc}")
        print(
            f"[LATENCY] tts_processing="
            f"{(time.perf_counter() - tts_started_at) * 1000:.0f}ms"
        )
        print(
            f"[LATENCY] flask_total="
            f"{(time.perf_counter() - request_started_at) * 1000:.0f}ms"
        )

        return jsonify({
            "success":        True,
            "message":        reply_text,
            "emotion":        emotion,
            "conversationId": conversation_id,
            "action":         action,
            "source":         source,
            "audioBase64":    audio_b64,
        }), 200

    except Exception as exc:
        print(f"[LOLO PAT] Chat error: {exc}")
        print(
            f"[LATENCY] flask_total="
            f"{(time.perf_counter() - request_started_at) * 1000:.0f}ms"
        )
        return jsonify({
            "success":        True,
            "message": (
                "Nandito po ako, kaibigang senior citizen! "
                "Paumanhin at may maliit na abala ngayon. "
                "Pakisubukang muli po."
            ),
            "emotion":        "sad",
            "conversationId": conversation_id,
            "action":         None,
            "source":         "error_fallback",
        }), 200


@lolo_chat_bp.route("/chat/stream", methods=["POST", "OPTIONS"])
def lolo_chat_stream():
    """Stream response text so the client can synthesize and play each sentence."""
    if request.method == "OPTIONS":
        return ("", 204)

    data = request.get_json(silent=True) or {}
    user_id_raw = data.get("userId")
    message = str(data.get("message") or data.get("text") or "").strip()
    if not user_id_raw:
        return jsonify({"success": False, "error": "userId is required."}), 400
    try:
        user_id = int(user_id_raw)
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "userId must be an integer."}), 400
    if not message:
        return jsonify({"success": False, "error": "message is required."}), 400

    request_started_at = time.perf_counter()
    conversation_id = data.get("conversationId") or str(uuid.uuid4())
    history = data.get("history") or []
    user_profile = data.get("userProfile") or data.get("user_profile") or {}
    language = data.get("language") or "fil"
    print("[LATENCY] flask_stream_request_received=0ms")

    def emit(event: dict) -> str:
        return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

    @stream_with_context
    def generate():
        reply_parts: list[str] = []
        stream_metadata: dict = {}
        first_text_chunk = True
        yield emit({"type": "started", "conversationId": conversation_id})
        memory_started_at = time.perf_counter()
        try:
            from services.memory_service import get_relevant_memories
            memories = get_relevant_memories(
                user_id,
                message,
                # Keep the synchronous context lookup small so a cold memory
                # cache does not hold up the first streamed model token.
                limit=min(Config.LOLO_MAX_MEMORY_INJECT, 3),
                # Memory is best-effort context; cap a cold lookup so it cannot
                # consume the first-audio latency budget.
                timeout=(0.12, 0.2),
                max_attempts=1,
            )
        except Exception as mem_exc:
            memories = []
            print(f"[LOLO Memory] Could not fetch memories: {mem_exc}")
        print(
            f"[LATENCY] memory_lookup="
            f"{(time.perf_counter() - memory_started_at) * 1000:.0f}ms"
        )

        groq_started_at = time.perf_counter()
        try:
            for chunk in assistant_service.stream_assistant_response(
                message=message,
                history=history,
                user_profile=user_profile,
                memories=memories,
                language=language,
            ):
                if chunk.get("type") == "metadata":
                    stream_metadata = chunk
                    continue
                text = chunk.get("text") or ""
                if not text:
                    continue
                if first_text_chunk:
                    first_text_chunk = False
                    print(
                        f"[LATENCY] flask_first_text_ms="
                        f"{(time.perf_counter() - request_started_at) * 1000:.0f}"
                    )
                reply_parts.append(text)
                yield emit({"type": "token", "text": text})

            raw_reply = "".join(reply_parts).strip()
            action = stream_metadata.get("action") or _extract_action(raw_reply)
            reply_text = re.sub(r"\[ACTION:[A-Z_]+\]", "", raw_reply).strip()
            emotion = stream_metadata.get("emotion")
            if emotion not in _VALID_EMOTIONS:
                emotion = _detect_emotion(reply_text)
            print(
                f"[LATENCY] groq_response="
                f"{(time.perf_counter() - groq_started_at) * 1000:.0f}ms"
            )
            print(
                f"[LOLO PAT] Stream reply | emotion={emotion} | "
                f"action={action} | chars={len(reply_text)}"
            )
            try:
                from services.memory_service import extract_and_store_async
                extract_and_store_async(message, reply_text, user_id, conversation_id)
            except Exception as ext_exc:
                print(f"[LOLO Memory] Could not start extraction thread: {ext_exc}")

            yield emit({
                "type": "complete",
                "success": True,
                "message": reply_text,
                "emotion": emotion,
                "conversationId": conversation_id,
                "action": action,
                "source": stream_metadata.get("source", "groq_stream"),
            })
        except Exception as exc:
            print(f"[LOLO PAT] Stream error ({type(exc).__name__}): {exc}")
            yield emit({"type": "error", "error": "The response stream failed."})
        finally:
            print(
                f"[LATENCY] flask_stream_total="
                f"{(time.perf_counter() - request_started_at) * 1000:.0f}ms"
            )

    return Response(
        generate(),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


# ─── GET /api/lolo/health ─────────────────────────────────────────────────────

@lolo_chat_bp.route("/health", methods=["GET"])
def lolo_health():
    """LOLO PAT health check — returns AI readiness, features, and timestamp."""
    gemini_key        = Config.GEMINI_API_KEY
    gemini_configured = bool(
        gemini_key
        and gemini_key.strip()
        and gemini_key != "your_gemini_api_key_here"
    )

    # Check if memory table exists (graceful probe)
    memory_ready = False
    try:
        from services.memory_service import _supabase
        _supabase("GET", "lolo_memories", params={"select": "id", "limit": "1"})
        memory_ready = True
    except Exception:
        pass

    return jsonify({
        "status":  "ok",
        "service": "LOLO PAT AI Companion",
        "version": "0.6.0",  # Phase 6
        "ai": {
            "geminiConfigured": gemini_configured,
            "model":            Config.GEMINI_MODEL if gemini_configured else "knowledge_engine",
            "mode":             "gemini" if gemini_configured else "knowledge_engine",
            "structuredOutput": gemini_configured,
            "emotionSource":    "gemini" if gemini_configured else "knowledge_engine",
        },
        "features": {
            "chat":         True,
            "structuredAI": gemini_configured,
            "memory":       memory_ready,     # Phase 6 ✅
            "voice":        False,            # Phase 7–8
            "avatar":       False,            # Phase 9
            "lipSync":      False,            # Phase 12
        },
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }), 200
