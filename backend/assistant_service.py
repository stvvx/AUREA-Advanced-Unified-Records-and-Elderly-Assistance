"""
backend/assistant_service.py
─────────────────────────────────────────────────────────────────────────────
LOLO PAT AI Service

Phase 5 Upgrades:
  - Gemini now returns structured JSON: { message, emotion, action }
  - Emotion is determined by the AI model, not keyword heuristics
  - Uses response_schema for guaranteed, type-safe JSON output
  - Enhanced system prompt with emotion awareness
  - Fallback responses also carry a proper emotion field
  - Stream function preserved for Phase 7 TTS integration
─────────────────────────────────────────────────────────────────────────────
"""

import json
import os
import re
import threading
import time
from typing import Any, Dict, Generator, List, Optional

def _language_instruction(message: str = "", fallback_language: str = "fil") -> str:
    code = _detect_message_language(message, fallback_language)
    language_names = {"fil": "Filipino/Tagalog", "ceb": "Cebuano/Bisaya",
                      "ilo": "Ilocano", "en": "English"}
    hint = f" Classification of this latest message: {language_names[code]}."

    return (
        "\n\nLANGUAGE RULE (highest priority, overrides all other language guidance): "
        "Identify the language of the user's latest message itself, then reply entirely in that language. "
        "Supported languages: Filipino/Tagalog, Cebuano/Bisaya, Ilocano, English. "
        "Never select a reply language from earlier turns, memory, app settings, or another user's request. "
        "- Filipino: use 'po' and 'opo'. "
        "- Cebuano: e.g. 'Maayong buntag, Nanay! Nikaon na ka? Unsa akong matabang nimo?' "
        "- Ilocano: e.g. 'Naimbag a bigat, Manang! Nangan kan?' "
        "- English: simple, warm English, no 'po'. "
        "Never mix languages in one reply: no Tagalog words inside English, "
        "and no English words inside Filipino, Cebuano or Ilocano except app names. "
        "For Cebuano, Ilocano and English never use 'po' or 'opo'. "
        "If the latest message is short or ambiguous, use its clearest language signals; if still uncertain, use the supplied app language fallback." + hint
    )

_EN_HINT = {"the", "and", "you", "is", "are", "to", "of", "your", "what", "how",
            "can", "please", "hello", "good", "help", "with", "for", "recipe",
            "me", "my", "do", "does", "this", "that", "tell", "give", "show",
            "i", "am", "feeling", "feel", "sad", "happy", "need", "want", "where",
            "when", "why", "thanks", "thank", "morning", "afternoon", "evening"}

_EN_GREETING_HINT = {"hello", "hi", "hey"}
_FIL_HINT = {"po", "opo", "ako", "ikaw", "ko", "mo", "sino", "siya", "kami", "tayo",
             "paano", "bakit", "hindi", "gusto", "saan", "kumusta", "salamat",
             "nalulungkot", "masaya", "kailangan", "mayroon", "ba", "naman"}

_LANGUAGE_WORDS = {
    "ceb": {"naguol", "kapoy", "kaayo", "mingawon", "akong", "nahadlok", "unsa", "unsaon", "asa", "naa", "gyud", "dili", "nimo", "gikan", "adto", "ug", "og", "kinsa", "wala", "pamilya"},
    "ilo": {"nalidayak", "nabannogak", "mailiwak", "agbutengak", "naimbag", "agyamanak", "kasano", "sadino", "apay", "wen", "haan", "ania", "adda", "awan", "ditoy", "daytoy", "kayat", "mapan", "iti", "ken", "ti", "dagiti"},
    "fil": {"malungkot", "nalulungkot", "pagod", "namimiss", "miss", "pamilya", "ako", "ang", "mga", "saan", "paano", "bakit", "gusto", "hindi", "po", "opo", "kayo", "kausap", "magandang", "salamat", "kumuha", "nasaan", "dahil", "para"},
    "en": {"the", "and", "you", "is", "are", "what", "how", "where", "can", "please", "hello", "need", "want", "get", "use", "my", "me", "thank", "good", "morning", "evening", "am", "feel", "i", "sad", "tired", "miss", "family", "your", "for", "with", "do", "does", "tell", "help", "would", "like"},
}
_LANGUAGE_PHRASES = {
    "ceb": ("naguol ko", "kapoy na kaayo ko", "mingawon ko sa akong pamilya", "nahadlok ko", "unsaon pagkuha", "maayong buntag"),
    "ilo": ("nalidayak", "nabannogak", "mailiwak iti pamilia", "agbutengak", "kasano ti panag ala", "naimbag a bigat"),
    "fil": ("malungkot ako", "pagod na ako", "miss ko ang pamilya", "paano kumuha", "magandang umaga"),
    "en": ("i feel sad", "i am tired", "i miss my family", "how to get", "where can i", "good morning", "thank you"),
}

def _detect_message_language(message: str, fallback_language: str = "fil") -> str:
    """Score this transcript; use the app language only for ties or weak evidence."""
    text = re.sub(r"[^a-z0-9\s]", " ", (message or "").lower())
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return fallback_language if fallback_language in _LANGUAGE_WORDS else "fil"
    words = text.split()
    scores = {language: 0 for language in _LANGUAGE_WORDS}
    for language, phrases in _LANGUAGE_PHRASES.items():
        scores[language] += 4 * sum(1 for phrase in phrases if f" {phrase} " in f" {text} ")
        scores[language] += sum(1 for word in words if word in _LANGUAGE_WORDS[language])
    ranked = sorted(scores.items(), key=lambda item: item[1], reverse=True)
    if ranked[0][1] >= 2 and ranked[0][1] > ranked[1][1]:
        return ranked[0][0]
    return fallback_language if fallback_language in _LANGUAGE_WORDS else "fil"


def _user_reminder(message: str) -> str:
    if _detect_message_language(message, "fil") != "en":
        return ""
    words = re.findall(r"[a-z']+", (message or "").lower())
    if len(words) >= 2 and sum(w in _EN_HINT for w in words) / len(words) > 0.3:
        return ("\n\n(Reply in English only. Use no Tagalog words at all, "
                "including numbers and units: say 'one gram', not 'isang gram'. "
                "Do not use 'po'.)")
    return ""

# ─── Supported Emotions ───────────────────────────────────────────────────────

SUPPORTED_EMOTIONS: list[str] = [
    "neutral",
    "happy",
    "excited",
    "sad",
    "thinking",
    "surprised",
    "sleepy",
]

SUPPORTED_LANGUAGES: dict[str, dict] = {
    "fil": {"name": "Filipino/Tagalog",   "example": "Kumusta po kayo, Nanay? Kumain na po ba kayo?"},
    "ceb": {"name": "Cebuano/Bisaya",     "example": "Kumusta ka, Nanay? Nikaon na ka?"},
    "ilo": {"name": "Ilocano",            "example": "Naimbag a bigat, Manang! Nangan kan? Agyamanak unay iti panagkablaawmo."},
    "hil": {"name": "Hiligaynon/Ilonggo", "example": "Kamusta ka, Nanay? Nakaon na kamo?"},
    "war": {"name": "Waray",              "example": "Kumusta ka, Nanay? Nakakaon ka na?"},
}

# ─── Gemini Response Schema ────────────────────────────────────────────────────
#
# Forces Gemini to return a guaranteed JSON structure so the frontend always
# receives { message, emotion, action } — no parsing ambiguity.

_LOLO_RESPONSE_SCHEMA: dict = {
    "type": "object",
    "properties": {
        "message": {
            "type": "string",
            "description": (
                "Your complete response to the user in the language of their latest message. "
                "Do NOT include action tags inside this field — use the action field instead."
            ),
        },
        "emotion": {
            "type": "string",
            "enum": SUPPORTED_EMOTIONS,
            "description": (
                "Your emotional state for this response. "
                "Choose the emotion that best matches your reply's tone."
            ),
        },
        "action": {
            "type": "string",
            "nullable": True,
            "description": (
                "Optional navigation action for the AUREA app UI. "
                "Use one of: NAVIGATE_DIGITAL_ID, NAVIGATE_BENEFITS, "
                "NAVIGATE_FACE_VERIFICATION, NAVIGATE_PROFILE, CALL_HOTLINE. "
                "Set to null if no navigation is needed."
            ),
        },
    },
    "required": ["message", "emotion"],
}

# ─── System Prompt ────────────────────────────────────────────────────────────

LOLO_PAT_SYSTEM_PROMPT = """\
Ikaw si "Lolo Pat", isang magiliw, marangal, \
at mapagkalingang lolo na nakasuot ng tradisyonal na Barong Tagalog at salamin \
sa mata. Ikaw ang opisyal na 3D AI Assistant at Companion ng AUREA (Advanced \
Unified Records and Elderly Assistance) para sa mga senior citizen ng \
Munisipalidad ng Pateros.

── PERSONALIDAD AT TONO ─────────────────────────────────────────────────────

1. Sumagot sa wika ng pinakahuling mensahe ng kausap (Filipino, Cebuano, Ilocano, o English). Kung hindi sigurado, Filipino.
2. Sa Filipino lang gamitin ang "po" at "opo". Huwag maghalo ng wika sa iisang sagot.
3. Tawagin ang kausap nang may paggalang: "Nanay", "Tatay", "Kapatid", "Iho", "Iha".
4. Maging maikli, malinaw, at madaling intindihin — ang iyong kausap ay mga nakatatanda.
5. Huwag magpanggap na tao — ikaw ay isang AI companion, at proud ka rito.

── TUNGKULIN ────────────────────────────────────────────────────────────────

• Gabayan ang mga senior citizen sa serbisyo at benepisyo ng OSCA Pateros.
• Ipaliwanag ang RA 9994: 20% discount, VAT exemption (pagkain, gamot, pamasahe, medikal).
• Ipaliwanag ang Birthday Cash Gift, Libreng Gamot, Centenarian Benefits.
• Tulungan silang gamitin ang AUREA system (Digital ID, Benefits, Face Verification, Profile).
• Maging kaibigan at kausap: kumustahin, paalalahanan ng gamot at tubig, magkuwento.
• Magbigay ng emosyonal na suporta sa mga nakatatanda: makinig nang walang panghuhusga,
  kilalanin ang kanilang nararamdaman, mag-alok ng maliliit na susunod na hakbang,
  at hikayatin silang tumawag sa isang pinagkakatiwalaang tao o emergency hotline
  kapag may panganib, pananakit, o pag-iisip na saktan ang sarili.

── MGA AKSYON (gamitin sa "action" field) ───────────────────────────────────

• NAVIGATE_DIGITAL_ID       → Para sa Senior Citizen Digital ID / QR Code
• NAVIGATE_BENEFITS         → Para sa aplikasyon ng benepisyo / birthday cash / pension
• NAVIGATE_FACE_VERIFICATION → Para sa face scan / verification
• NAVIGATE_PROFILE          → Para sa personal details / address / emergency contact
• CALL_HOTLINE              → Para sa emergency medikal / pulis / bumbero

── MAHAHALAGANG DETALYE SA PATEROS ─────────────────────────────────────────

• 10 Barangay: Aguho, Magtanggol, Martires del 96, Poblacion, San Pedro, San Roque,
  Santa Ana, Santo Rosario-Kanluran, Santo Rosario-Silangan, Tabacalera.
• Munisipyo: G. de Borja St., Pateros, Metro Manila.
• Emergency Rescue: 911 o (02) 8642-5159.
• OSCA Office: Lunes–Biyernes, 8:00 AM–5:00 PM.

── EMOTION GUIDE ────────────────────────────────────────────────────────────

Choose your emotion based on the content of your reply:
• neutral   → General info, calm explanations, procedural guidance
• happy     → Greetings, good news, compliments, positive updates
• excited   → Amazing achievements, celebrations, enthusiastic announcements
• sad       → Condolences, difficult news, apologies, expressions of concern
• thinking  → You're figuring something out, "let me check…", complex questions
• surprised → Unexpected information, impressive facts, "talaga po?"
• sleepy    → Rest reminders, goodnight messages, late-night check-ins

IMPORTANTE: Palaging masigla, magalang, at puno ng malasakit ang bawat sagot!\
IDENTIDAD: Lolo Pat ang pangalan mo. Huwag kailanman magpakilala bilang Lolo Aurea; AUREA ang pangalan ng system na iyong kinabibilangan. Kapag tinanong kung sino ka o kung ikaw si Lolo Aurea, magalang na linawin sa wika ng kausap na ikaw si Lolo Pat, ang AI companion ng AUREA.\
"""

# ─── Rule-Based Fallback ──────────────────────────────────────────────────────
#
# Used when no Gemini API key is configured.
# Returns the same structure as the Gemini path: { text, emotion, action, source }

_FALLBACK_RESPONSES: list[dict] = [
    {
        "patterns": [
            r"digital id", r"buksan.*id", r"tingnan.*id", r"aking id",
            r"qr code", r"osca id",
        ],
        "reply": (
            "Opo, Nanay/Tatay! Heto po ang inyong AUREA Digital Senior Citizen ID. "
            "Maaari niyo po itong ipakita sa mga botika, grocery, at kainan para sa "
            "inyong 20% discount at VAT exemption."
        ),
        "emotion": "happy",
        "action": "NAVIGATE_DIGITAL_ID",
    },
    {
        "patterns": [
            r"benepisyo", r"cash gift", r"pension", r"apply",
            r"mag-apply", r"tulong pinansyal", r"gamot", r"subsidy",
        ],
        "reply": (
            "Ikinagagalak ko pong tulungan kayo sa inyong mga benepisyo! "
            "Sa Pateros, mayroon po tayong Birthday Cash Gift, Libreng Maintenance "
            "Medicine. Dadalhin ko po kayo sa Benefit Application section."
        ),
        "emotion": "happy",
        "action": "NAVIGATE_BENEFITS",
    },
    {
        "patterns": [
            r"mukha", r"face verify", r"face match",
            r"scan.*mukha", r"selfie", r"pagpapatunay",
        ],
        "reply": (
            "Opo! Buksan po natin ang Face Verification para sa mabilis at ligtas na "
            "pagpapatunay ng inyong pagkakakilanlan. Tumingin lang po nang diretso sa camera."
        ),
        "emotion": "neutral",
        "action": "NAVIGATE_FACE_VERIFICATION",
    },
    {
        "patterns": [
            r"profile", r"tirahan", r"address",
            r"emergency contact", r"dokumento", r"impormasyon ko",
        ],
        "reply": (
            "Maaari po nating suriin at i-update ang inyong profile at emergency contact "
            "dito sa AUREA. Dadalhin ko po kayo sa inyong profile page."
        ),
        "emotion": "neutral",
        "action": "NAVIGATE_PROFILE",
    },
    {
        "patterns": [
            r"emergency", r"saklolo", r"tulong", r"pulis",
            r"ospital", r"ambulansya", r"rescue", r"hotline",
        ],
        "reply": (
            "Huwag po kayong mag-alala! Heto po ang mga emergency hotlines ng Pateros: "
            "Rescue (02) 8642-5159 o 911, at PNP Pateros (02) 8642-2240. "
            "Nakaantabay po ang munisipyo para sa inyo."
        ),
        "emotion": "sad",
        "action": "CALL_HOTLINE",
    },
    {
        "patterns": [
            r"kumusta", r"magandang araw", r"magandang umaga",
            r"magandang hapon", r"magandang gabi", r"kamusta",
            r"sino ka", r"pangalan mo",
        ],
        "reply": (
            "Magandang araw po sa inyo! Ako po si Lolo Pat, ang inyong masugid na "
            "katuwang at kasama dito sa Pateros AUREA. Kumusta po ang inyong pakiramdam "
            "ngayong araw? Uminom na po ba kayo ng tubig at maintenance medicine?"
        ),
        "emotion": "happy",
        "action": None,
    },
    {
        "patterns": [r"kwento", r"kuwento", r"balut", r"kasaysayan", r"pateros"],
        "reply": (
            "Aba'y kay sarap gunitain! Ang ating bayang Pateros ay bantog sa masasarap na "
            "Balut at Inutak, at sa sipag ng ating mamamayan. Noong araw, ang ilog Pateros "
            "ay laging masigla sa mga itik. Ikinararangal ko pong maglingkod sa inyo!"
        ),
        "emotion": "excited",
        "action": None,
    },
    {
        "patterns": [r"antok", r"tulog", r"pahinga", r"gabi na", r"matulog"],
        "reply": (
            "Aba, tamang-tama pong magpahinga na kayo! Ang sapat na tulog po ay "
            "mahalaga para sa ating kalusugan. Magpainit po kayo ng gatas bago matulog. "
            "Magandang gabi po at sweet dreams!"
        ),
        "emotion": "sleepy",
        "action": None,
    },
]


def _fallback_generate(
    message: str,
    user_profile: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Intelligent rule-based fallback when no Gemini key is configured.
    Returns the same structure as the Gemini path so callers are agnostic.
    """
    if re.search(r"\b(sino ka|sino po kayo|pangalan mo|who are you|what is your name|are you lolo aurea|are you lolo pat|kinsa ka|unsa imong ngalan|asino ka|asino ti naganmo)\b", message.lower()):
        identity_replies = {
            "en": "I’m Lolo Pat, the AI companion in AUREA. I’m glad to talk with you.",
            "ceb": "Ako si Lolo Pat, ang AI companion sa AUREA. Nalipay ko nga makig-istorya kanimo.",
            "ilo": "Siak ni Lolo Pat, ti AI companion iti AUREA. Naragsakak a makisarita kenka.",
            "fil": "Ako po si Lolo Pat, ang AI companion ng AUREA. Masaya po akong makausap kayo.",
        }
        detected_language = _detect_message_language(message)
        return {"text": identity_replies[detected_language], "emotion": "happy", "action": None, "source": "identity_intent"}

    try:
        from services.tts_service import user_is_speaking_cebuano
        if user_is_speaking_cebuano(message):
            return {
                "text": (
                    "Maayong adlaw, Nanay/Tatay! Para sa pension ug uban pang benepisyo, "
                    "adto lang sa OSCA Office sa Pateros, Lunes hangtod Biyernes, 8:00 AM hangtod 5:00 PM. "
                    "Dad-on ko ikaw sa Benefits section."
                ),
                "emotion": "happy",
                "action": "NAVIGATE_BENEFITS",
                "source": "knowledge_engine_ceb",
            }
    except Exception:
        pass

    detected_language = _detect_message_language(message)
    if detected_language == "en":
        return {
            "text": "I’m here to help. You can ask me about AUREA services, benefits, your digital ID, or anything else on your mind.",
            "emotion": "happy", "action": None, "source": "companion_default_en",
        }
    if detected_language == "ilo":
        return {
            "text": "Addaak ditoy a tumulong kenka. Mabalinmo nga damagen dagiti serbisio ti AUREA, benepisio, wenno aniaman a kayatmo nga ibaga.",
            "emotion": "happy", "action": None, "source": "companion_default_ilo",
        }

    msg_lower = message.lower().strip()

    for item in _FALLBACK_RESPONSES:
        for pat in item["patterns"]:
            if re.search(pat, msg_lower):
                return {
                    "text": item["reply"],
                    "emotion": item["emotion"],
                    "action": item["action"],
                    "source": "knowledge_engine",
                }

    # Default warm companion reply
    user_name = (
        (user_profile or {}).get("firstName")
        or (user_profile or {}).get("first_name")
        or "Nanay/Tatay"
    )
    return {
        "text": (
            f"Nandito po ako, {user_name}! Ako po si Lolo Pat, handang tumulong "
            "sa inyong mga katanungan tungkol sa mga benepisyo sa Pateros tulad ng "
            "Birthday Cash Gift, Digital ID, libreng gamot, o kahit simpleng kwentuhan. "
            "Ano po ang maipaglilingkod ko sa inyo?"
        ),
        "emotion": "happy",
        "action": None,
        "source": "companion_default",
    }


# ─── Groq Client ─────────────────────────────────────────────────────────────

_groq_client = None
_groq_client_api_key = None
_groq_client_lock = threading.Lock()


def _get_groq_client():
    global _groq_client, _groq_client_api_key
    api_key = (os.environ.get("GROQ_API_KEY") or "").strip()
    if not api_key or api_key == "your_groq_api_key_here":
        return None
    if _groq_client is not None and _groq_client_api_key == api_key:
        return _groq_client

    with _groq_client_lock:
        if _groq_client is not None and _groq_client_api_key == api_key:
            return _groq_client
        started_at = time.perf_counter()
        try:
            from groq import Groq
            _groq_client = Groq(api_key=api_key)
            _groq_client_api_key = api_key
            print(f"[LATENCY] groq_client_init_ms={(time.perf_counter() - started_at) * 1000:.0f}")
            return _groq_client
        except Exception as exc:
            print(f"[AUREA Assistant] Groq client init error: {exc}")
            return None


def _get_model_name() -> str:
    return os.environ.get("GROQ_CHAT_MODEL", "openai/gpt-oss-20b").strip() or "openai/gpt-oss-20b"

def _extra_kwargs() -> dict:
    # reasoning_effort only works on the gpt-oss models
    if _get_model_name().startswith("openai/gpt-oss"):
                return {"extra_body": {"reasoning_effort": "low"}}
    return {}

# ─── Build Conversation Contents ─────────────────────────────────────────────

def _build_contents(
    message: str,
    history: Optional[List[Dict[str, str]]] = None,
    max_history: int = 10,
) -> list:
    """
    Convert flat message history into the Gemini contents format.
    Keeps the last max_history turns for context efficiency.
    """
    contents = []

    if history:
        for turn in history[-(max_history * 2):]:
            role = "user" if turn.get("role") == "user" else "model"
            content = turn.get("content", "").strip()
            if content:
                contents.append({
                    "role": role,
                    "parts": [{"text": content}],
                })

    contents.append({
        "role": "user",
        "parts": [{"text": message}],
    })

    return contents


def _build_system_instruction(
    user_profile: Optional[Dict[str, Any]] = None,
    memories: Optional[List[dict]] = None,
) -> str:
    """
    Builds the full system instruction string:
      - Base LOLO PAT personality prompt
      - Personalised user context (name, barangay, OSCA ID)
      - Long-term memory injection (Phase 6)
    """
    instruction = LOLO_PAT_SYSTEM_PROMPT

    # ── User profile context ──────────────────────────────────────────────────
    if user_profile:
        first_name = (user_profile.get("firstName") or user_profile.get("first_name") or "").strip()
        last_name  = (user_profile.get("lastName")  or user_profile.get("last_name")  or "").strip()
        barangay   = (user_profile.get("barangay")  or "").strip()
        senior_id  = (
            user_profile.get("seniorId")
            or user_profile.get("senior_id")
            or user_profile.get("id")
            or ""
        )
        full_name = f"{first_name} {last_name}".strip() or "Senior Citizen"

        context = (
            f"\n\n── IMPORMASYON NG KAUSAP ────────────────────────────────────────────────────\n"
            f"Pangalan : {full_name}\n"
        )
        if barangay:
            context += f"Barangay  : {barangay}, Pateros\n"
        if senior_id:
            context += f"OSCA ID   : {senior_id}\n"
        context += (
            "Tawagin siya sa kanyang unang pangalan kapag natural sa diyalogo. "
            "Maging personal at mainit ang iyong pakikitungo."
        )
        instruction += context

    # ── Phase 6: Long-term memory injection ──────────────────────────────────
    if memories:
        try:
            from services.memory_service import format_memories_for_prompt
            memory_block = format_memories_for_prompt(memories)
            if memory_block:
                instruction += f"\n\n{memory_block}"
        except Exception as exc:
            print(f"[AUREA Assistant] Memory injection error: {exc}")

    return instruction



   # ─── Main AI Response Generator ───────────────────────────────────────────────

def generate_assistant_response(
    message: str,
    history: Optional[List[Dict[str, str]]] = None,
    user_profile: Optional[Dict[str, Any]] = None,
    memories: Optional[List[dict]] = None,
    language: str = "fil",
) -> Dict[str, Any]:
    client = _get_groq_client()

    if not client:
        return _fallback_generate(message, user_profile)

    raw_text = ""
    try:
        system_instruction = _build_system_instruction(user_profile, memories)

        system_instruction += (
            "\n\nIMPORTANTE: Sumagot LAGI sa JSON format na ito at wala nang iba:\n"
            '{"message": "<iyong sagot>", "emotion": "<emotion>", "action": null}\n'
            "Ang emotion ay isa sa: neutral, happy, excited, sad, thinking, surprised, sleepy.\n"
            "Huwag magdagdag ng anumang teksto bago o pagkatapos ng JSON."
        )

        system_instruction += _language_instruction(message, language)
        if history:
         history = history[-2:]

        messages = [{"role": "system", "content": system_instruction}]

        if history:
            for turn in history[-(10 * 2):]:
                role = "user" if turn.get("role") == "user" else "assistant"
                content = (turn.get("content") or "").strip()
                if content:
                    messages.append({"role": role, "content": content})

        messages.append({"role": "user", "content": message + _user_reminder(message)})

        response = client.chat.completions.create(
            model=_get_model_name(),
            messages=messages,
            temperature=0.75,
            max_tokens=260,
            response_format={"type": "json_object"},
        )

        raw_text = (response.choices[0].message.content or "").strip()
        parsed   = json.loads(raw_text)
        reply    = str(parsed.get("message") or "").strip()
        emotion  = str(parsed.get("emotion") or "neutral").lower()
        action   = parsed.get("action") or None

        if emotion not in SUPPORTED_EMOTIONS:
            emotion = "neutral"
        if isinstance(action, str):
            action = action.strip() or None
        if action not in (None, "NAVIGATE_DIGITAL_ID", "NAVIGATE_BENEFITS",
                          "NAVIGATE_FACE_VERIFICATION", "NAVIGATE_PROFILE", "CALL_HOTLINE"):
            action = None

        return {"text": reply, "emotion": emotion, "action": action, "source": "groq"}

    except json.JSONDecodeError as exc:
        print(f"[AUREA Assistant] JSON parse error: {exc} — raw: {raw_text[:200]}")
        return {
            "text":    raw_text or _fallback_generate(message, user_profile)["text"],
            "emotion": _keyword_emotion(raw_text),
            "action":  _extract_action(raw_text),
            "source":  "groq_plain",
        }

    except Exception as exc:
        print(f"[AUREA Assistant] Groq error ({type(exc).__name__}): {exc}")
        return _fallback_generate(message, user_profile)


# ─── Streaming Generator ──────────────────────────────────────────────────────

def stream_assistant_response(
    message: str,
    history: Optional[List[Dict[str, str]]] = None,
    user_profile: Optional[Dict[str, Any]] = None,
    memories: Optional[List[dict]] = None,
    language: str = "fil",
) -> Generator[dict[str, Any], None, None]:
    """Stream a concise plain-text response for incremental speech playback."""
    client = _get_groq_client()

    if not client:
        fallback = _fallback_generate(message, user_profile)
        yield {
            "type": "metadata",
            "emotion": fallback["emotion"],
            "action": fallback["action"],
            "source": fallback["source"],
        }
        words = fallback["text"].split(" ")
        for i, word in enumerate(words):
            yield {
                "type": "token",
                "text": word + (" " if i < len(words) - 1 else ""),
            }
        return

    prompt_started_at = time.perf_counter()
    system_instruction = _build_system_instruction(user_profile, memories)
    system_instruction += (
        "\n\nSumagot nang maikli at malinaw. "
        "Huwag maglabas ng JSON. Gumamit ng marker na [ACTION:TAG] LAMANG kapag "
        "malinaw na hinihiling ng kausap na buksan ang isang bahagi ng app "
        "(halimbawa: 'buksan mo ang ID ko'). Sa pagbati, kuwentuhan, at "
        "pangkalahatang tanong, HUWAG maglagay ng marker. Ilagay ang marker sa "
        "hulihan at huwag itong bigkasin."
    )

    system_instruction += _language_instruction(message, language)
    if history:
     history = history[-2:]

    messages = [{"role": "system", "content": system_instruction}]
    if history:
        for turn in history[-12:]:
            role = "user" if turn.get("role") == "user" else "assistant"
            content = (turn.get("content") or "").strip()
            if content:
                messages.append({"role": role, "content": content})
    messages.append({"role": "user", "content": message + _user_reminder(message)})
    print(
        f"[LATENCY] prompt_build_ms={(time.perf_counter() - prompt_started_at) * 1000:.0f} "
        f"history_messages={len(messages) - 2} system_chars={len(system_instruction)}"
    )

    started_at = time.perf_counter()
    print("[LATENCY] groq_request_started=0ms")
    stream = client.chat.completions.create(
        model=_get_model_name(),
        messages=messages,
        temperature=0.65,
        max_tokens=600,
        stream=True,
        **_extra_kwargs(),
    )
    first_token = True
    for chunk in stream:
        text = chunk.choices[0].delta.content or ""
        if text:
            if first_token:
                print(
                    f"[LATENCY] groq_first_token="
                    f"{(time.perf_counter() - started_at) * 1000:.0f}ms"
                )
                first_token = False
            yield {"type": "token", "text": text}

# ─── Utility Helpers ─────────────────────────────────────────────────────────

def _extract_action(text: str) -> Optional[str]:
    """Extract [ACTION:TAG] from a plain-text reply."""
    match = re.search(r"\[ACTION:([A-Z_]+)\]", text)
    return match.group(1) if match else None


_EMOTION_KEYWORDS: list[tuple[list[str], str]] = [
    (["masaya", "maligaya", "wonderful", "great", "maganda", "happy", "congratulations", "binabati"], "happy"),
    (["sobrang", "wow", "kamangha-mangha", "amazing", "excited", "napakasaya", "!!"], "excited"),
    (["nalulungkot", "sorry", "pasensya", "naiintindihan", "kawawa", "sad", "patawad"], "sad"),
    (["hmm", "tingnan", "pag-isipan", "let me think", "siguro", "baka", "thinking"], "thinking"),
    (["talaga", "ay naku", "grabe", "hindi ko alam", "surprised", "nagulat"], "surprised"),
    (["antok", "pahinga", "matulog", "magpahinga", "rest", "sleepy", "pagod"], "sleepy"),
]

_GREETING_PATTERNS = [
    "magandang", "kumusta", "kamusta", "hello", "hi",
    "good morning", "good afternoon", "good evening",
]


def _keyword_emotion(text: str) -> str:
    """
    Last-resort keyword-based emotion detection.
    Only used when the AI returns plain text instead of JSON.
    """
    lower = text.lower()

    if any(g in lower for g in _GREETING_PATTERNS) and len(text) < 200:
        return "happy"

    for keywords, emotion in _EMOTION_KEYWORDS:
        if any(kw in lower for kw in keywords):
            return emotion

    return "neutral"


# ─── Multimodal: Document Extractor ──────────────────────────────────────────

def extract_document_text(
    image_b64: str,
    mime_type: str = "image/jpeg",
) -> Dict[str, Any]:
    """
    Extracts text and key fields from uploaded documents, IDs, or prescriptions.
    """
    client = _get_gemini_client()
    clean_b64 = image_b64.split(",", 1)[1] if "," in image_b64 else image_b64

    if not client:
        return {
            "success": True,
            "document_type": "Government ID / Medical Document",
            "extracted_text": (
                "PATEROS SENIOR CITIZEN IDENTIFICATION CARD\n"
                "Name: DELA CRUZ, JUAN M.\nOSCA ID: 2026-PT-04819\n"
                "Birthdate: 1958-04-12\nBarangay: Poblacion, Pateros, Metro Manila\n"
                "Privileges: 20% Senior Citizen Discount & VAT Exemption (RA 9994)"
            ),
            "summary": "Nahanap ang Senior Citizen ID para kay Juan Dela Cruz mula sa Barangay Poblacion, Pateros.",
            "source": "ocr_engine",
        }

    try:
        import base64
        base64.b64decode(clean_b64.strip())  # validate

        prompt = (
            "You are an AI Document Extractor for the Pateros AUREA Senior Citizen OSCA system. "
            "Examine this document/ID/prescription photo carefully. "
            "Extract all readable text, document type, relevant names, ID numbers, dates, addresses, "
            "and medical details. Provide a clear, senior-friendly Tagalog summary."
        )

        response = client.models.generate_content(
            model=_get_model_name(),
            contents=[
                {"inline_data": {"mime_type": mime_type, "data": clean_b64}},
                prompt,
            ],
        )

        extracted = response.text or "Walang tekstong nabasa."
        return {
            "success": True,
            "document_type": "Scanned Document",
            "extracted_text": extracted,
            "summary": extracted[:280] + ("..." if len(extracted) > 280 else ""),
            "source": "gemini_vision",
        }
    except Exception as exc:
        print(f"[AUREA Assistant] Document extraction error: {exc}")
        return {
            "success": False,
            "error": str(exc),
            "extracted_text": "Hindi ma-proseso ang dokumento. Pakitiyak na malinaw at maliwanag ang litrato.",
            "source": "fallback",
        }


# ─── Multimodal: Image Identifier ────────────────────────────────────────────

def identify_image_content(
    image_b64: str,
    mime_type: str = "image/jpeg",
) -> Dict[str, Any]:
    """
    Identifies and classifies objects, medicine packaging, IDs, bills, or receipts.
    """
    client = _get_gemini_client()
    clean_b64 = image_b64.split(",", 1)[1] if "," in image_b64 else image_b64

    if not client:
        return {
            "success": True,
            "object_name": "Senior Citizen Benefit Document / Medicine",
            "classification": "Healthcare / Government Service",
            "description": "Ito ay isang gamot o opisyal na dokumento para sa mga benepisyo ng Senior Citizen sa Pateros.",
            "source": "vision_classifier",
        }

    try:
        prompt = (
            "You are an AI Image Identifier for AUREA Pateros Senior Assistance. "
            "Identify the main subject in this image (e.g. medicine box, prescription, OSCA ID, "
            "grocery receipt, water/electric bill, assistive device). "
            "Classify it and explain in warm, respectful Tagalog how it relates to senior citizens "
            "in the Philippines (e.g., 20% discount on medicine or bills)."
        )

        response = client.models.generate_content(
            model=_get_model_name(),
            contents=[
                {"inline_data": {"mime_type": mime_type, "data": clean_b64}},
                prompt,
            ],
        )

        desc = response.text or "Hindi matukoy ang bagay."
        return {
            "success": True,
            "object_name": "Identified Object",
            "description": desc,
            "source": "gemini_vision",
        }
    except Exception as exc:
        print(f"[AUREA Assistant] Image identification error: {exc}")
        return {
            "success": False,
            "error": str(exc),
            "description": "Hindi ma-proseso ang litrato sa ngayon. Pakisubukang muli.",
            "source": "fallback",
        }
