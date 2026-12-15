"""
backend/routes/osca_chat.py
─────────────────────────────────────────────────────────────────────────────
OSCA Real-Time Chat Blueprint
Connects Senior Citizens with OSCA Administrators for live inquiries,
support, follow-ups, and municipal announcements.

Features:
  - Connects with Supabase `osca_chat_messages` table.
  - Automatically falls back to a persistent local SQLite store if
    the Supabase table has not been created yet in the SQL Editor.
  - Live unread message tracking and instant background read receipt updating.

Endpoints:
  GET  /api/chat/messages      → Fetch conversation for a senior citizen thread
  POST /api/chat/messages      → Send message from user or OSCA admin
  GET  /api/chat/threads       → List senior citizen conversation threads (Admin)
  GET  /api/chat/unread-count  → Fetch badge count of unread messages
─────────────────────────────────────────────────────────────────────────────
"""

from datetime import datetime, timezone
from pathlib import Path
import sqlite3
import uuid
from flask import Blueprint, jsonify, request
import requests

from config import Config
from services.memory_service import _supabase
from services.user_sessions import authenticated_user_from_token
from services.text_moderation import mask_bad_words

osca_chat_bp = Blueprint("osca_chat", __name__, url_prefix="/api/chat")

TABLE_NAME = "osca_chat_messages"
DB_PATH = Path(__file__).resolve().parent.parent / "osca_chat.db"
CHAT_ADMIN_ROLES = {"osca admin", "super admin"}
RESIDENT_ROLES = {"user", "senior", "senior citizen"}


def _authenticated_user():
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer":
        token = ""
    try:
        user, error = authenticated_user_from_token(token, _supabase)
    except Exception:
        return None, (jsonify({"message": "Could not verify your session. Please try again."}), 503)
    if error:
        message, status = error
        return None, (jsonify({"message": message}), status)
    return user, None


def _is_chat_admin(user):
    return str(user.get("role") or "user").strip().lower() in CHAT_ADMIN_ROLES


def _positive_int(value):
    try:
        parsed = int(value)
        return parsed if parsed > 0 else None
    except (TypeError, ValueError):
        return None


def _get_local_db():
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn


def _init_local_db():
    with _get_local_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS osca_chat_messages (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                sender_id INTEGER NOT NULL,
                sender_role TEXT NOT NULL DEFAULT 'user',
                sender_name TEXT NOT NULL DEFAULT '',
                message TEXT NOT NULL,
                read INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_local_chat_user ON osca_chat_messages(user_id, created_at)")
        conn.commit()


# Initialize on import
_init_local_db()


def _serialize_message(row: dict | sqlite3.Row) -> dict:
    if isinstance(row, sqlite3.Row):
        row = dict(row)
    return {
        "id": str(row.get("id")),
        "userId": row.get("user_id"),
        "senderId": row.get("sender_id"),
        "senderRole": row.get("sender_role") or "user",
        "senderName": row.get("sender_name") or "",
        # Apply moderation at the API boundary as well as when storing new
        # messages, so older messages are censored for both chat participants.
        "message": mask_bad_words(row.get("message") or ""),
        "read": bool(row.get("read")),
        "createdAt": row.get("created_at") or "",
    }


def _mark_as_read(user_id: int, sender_role_condition: str):
    """Marks messages as read in Supabase or local DB in background."""
    try:
        url = f"{Config.SUPABASE_URL}/rest/v1/{TABLE_NAME}"
        headers = Config.supabase_headers()
        params = {
            "user_id": f"eq.{user_id}",
            "read": "eq.false",
        }
        if sender_role_condition == "admin_inbound":
            params["sender_role"] = "eq.user"
        else:
            params["sender_role"] = "neq.user"

        res = requests.patch(url, headers=headers, params=params, json={"read": True}, timeout=4)
        if res.ok:
            return
    except Exception:
        pass

    # Fallback to local DB
    try:
        with _get_local_db() as conn:
            if sender_role_condition == "admin_inbound":
                conn.execute(
                    "UPDATE osca_chat_messages SET read = 1 WHERE user_id = ? AND sender_role = 'user' AND read = 0",
                    (user_id,),
                )
            else:
                conn.execute(
                    "UPDATE osca_chat_messages SET read = 1 WHERE user_id = ? AND sender_role != 'user' AND read = 0",
                    (user_id,),
                )
            conn.commit()
    except Exception:
        pass


@osca_chat_bp.route("/messages", methods=["GET", "POST", "OPTIONS"])
def messages():
    if request.method == "OPTIONS":
        return ("", 204)

    requester, auth_error = _authenticated_user()
    if auth_error:
        return auth_error
    is_admin = _is_chat_admin(requester)
    requester_role = str(requester.get("role") or "user").strip().lower()
    if not is_admin and requester_role not in RESIDENT_ROLES:
        return jsonify({"message": "You do not have permission to use OSCA chat."}), 403

    # ── GET: Fetch messages for a specific user thread ──────────────────────
    if request.method == "GET":
        user_id_raw = request.args.get("userId")
        if not user_id_raw:
            return jsonify({"message": "userId query parameter is required."}), 400

        user_id = _positive_int(user_id_raw)
        if user_id is None:
            return jsonify({"message": "Invalid userId."}), 400
        if not is_admin and user_id != int(requester["id"]):
            return jsonify({"message": "You can only access your own conversation."}), 403

        # Try Supabase first
        data = None
        try:
            rows = _supabase(
                "GET",
                TABLE_NAME,
                params={
                    "user_id": f"eq.{user_id}",
                    "order": "created_at.asc",
                    "select": "*",
                },
            )
            if isinstance(rows, list):
                data = [_serialize_message(r) for r in rows]
        except Exception:
            data = None

        # Fallback to local SQLite if Supabase table is not yet created
        if data is None:
            with _get_local_db() as conn:
                cursor = conn.execute(
                    "SELECT * FROM osca_chat_messages WHERE user_id = ? ORDER BY created_at ASC",
                    (user_id,),
                )
                data = [_serialize_message(r) for r in cursor.fetchall()]

        # Trigger background read receipt marking
        if is_admin:
            _mark_as_read(user_id, "admin_inbound")
        else:
            _mark_as_read(user_id, "user_inbound")

        return jsonify({"messages": data}), 200

    # ── POST: Send a new message ────────────────────────────────────────────
    body = request.get_json(silent=True) or {}
    user_id = _positive_int(body.get("userId"))
    message_text = body.get("message")
    if user_id is None or not isinstance(message_text, str) or not message_text.strip():
        return jsonify({"message": "A valid userId and message are required."}), 400
    message_text = mask_bad_words(message_text.strip())
    if len(message_text) > 4000:
        return jsonify({"message": "Messages must be 4,000 characters or fewer."}), 400
    if not is_admin and user_id != int(requester["id"]):
        return jsonify({"message": "You can only message OSCA in your own conversation."}), 403

    sender_id = int(requester["id"])
    sender_role = "osca admin" if is_admin else "user"
    sender_name = " ".join(filter(None, [requester.get("first_name"), requester.get("last_name")]))
    if not sender_name:
        sender_name = "OSCA Admin" if is_admin else "Senior Citizen"

    msg_id = str(uuid.uuid4())
    created_at = datetime.now(timezone.utc).isoformat()
    payload = {
        "id": msg_id,
        "user_id": user_id,
        "sender_id": sender_id,
        "sender_role": sender_role,
        "sender_name": sender_name,
        "message": message_text,
        "read": False,
        "created_at": created_at,
    }

    # Try Supabase first
    sent = None
    try:
        result = _supabase("POST", TABLE_NAME, payload=payload)
        if isinstance(result, list) and result:
            sent = _serialize_message(result[0])
    except Exception:
        sent = None

    # Always persist to local SQLite as well or as fallback
    with _get_local_db() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO osca_chat_messages
            (id, user_id, sender_id, sender_role, sender_name, message, read, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (msg_id, user_id, sender_id, sender_role, sender_name, message_text, 0, created_at),
        )
        conn.commit()

    if sent is None:
        sent = _serialize_message(payload)

    return jsonify({"message": sent}), 201


@osca_chat_bp.route("/threads", methods=["GET", "OPTIONS"])
def threads():
    """Returns conversation summaries grouped by senior citizen for OSCA Admin."""
    if request.method == "OPTIONS":
        return ("", 204)

    requester, auth_error = _authenticated_user()
    if auth_error:
        return auth_error
    if not _is_chat_admin(requester):
        return jsonify({"message": "Administrator access is required."}), 403

    rows = None
    try:
        res = _supabase(
            "GET",
            TABLE_NAME,
            params={
                "order": "created_at.desc",
                "select": "*",
                "limit": "500",
            },
        )
        if isinstance(res, list):
            rows = [dict(r) for r in res]
    except Exception:
        rows = None

    if rows is None:
        with _get_local_db() as conn:
            cursor = conn.execute("SELECT * FROM osca_chat_messages ORDER BY created_at DESC LIMIT 500")
            rows = [dict(r) for r in cursor.fetchall()]

    threads_map: dict[int, dict] = {}
    for r in rows:
        uid = r.get("user_id")
        if not uid:
            continue
        if uid not in threads_map:
            threads_map[uid] = {
                "userId": uid,
                "userName": f"Senior Citizen #{uid}",
                "avatarUrl": None,
                "lastMessage": mask_bad_words(r.get("message", "")),
                "lastMessageAt": r.get("created_at", ""),
                "lastSenderRole": r.get("sender_role", "user"),
                "lastSenderName": r.get("sender_name", ""),
                "unreadCount": 0,
            }
        if r.get("sender_role") == "user" and not r.get("read"):
            threads_map[uid]["unreadCount"] += 1

    # Enrich with senior citizen user profile details
    user_ids = list(threads_map.keys())
    if user_ids:
        try:
            users_res = _supabase(
                "GET",
                Config.SUPABASE_USERS_TABLE,
                params={
                    "id": f"in.({','.join(map(str, user_ids))})",
                    "select": "id,first_name,last_name,avatar_url,contact",
                },
            )
            if isinstance(users_res, list):
                for u in users_res:
                    uid = u.get("id")
                    if uid in threads_map:
                        first = (u.get("first_name") or "").strip()
                        last = (u.get("last_name") or "").strip()
                        full = f"{first} {last}".strip()
                        if full:
                            threads_map[uid]["userName"] = full
                        threads_map[uid]["avatarUrl"] = u.get("avatar_url")
                        threads_map[uid]["contact"] = u.get("contact")
        except Exception:
            pass

    sorted_threads = sorted(
        threads_map.values(),
        key=lambda t: t.get("lastMessageAt") or "",
        reverse=True,
    )

    return jsonify({"threads": sorted_threads}), 200


@osca_chat_bp.route("/contacts", methods=["GET", "OPTIONS"])
def contacts():
    """Returns searchable senior profiles so staff can start new conversations."""
    if request.method == "OPTIONS":
        return ("", 204)

    requester, auth_error = _authenticated_user()
    if auth_error:
        return auth_error
    if not _is_chat_admin(requester):
        return jsonify({"message": "Administrator access is required."}), 403

    try:
        rows = []
        page_size = 500
        while True:
            page = _supabase(
                "GET",
                "seniors",
                params={
                    "select": "user_id,first_name,middle_name,last_name,avatar_url,contact,is_active",
                    "order": "user_id.asc",
                    "limit": str(page_size),
                    "offset": str(len(rows)),
                },
            ) or []
            rows.extend(page)
            if len(page) < page_size:
                break

        senior_contacts = []
        for row in rows:
            user_id = row.get("user_id")
            if not user_id or row.get("is_active") is False:
                continue
            name = " ".join(
                str(row.get(key) or "").strip()
                for key in ("first_name", "middle_name", "last_name")
                if str(row.get(key) or "").strip()
            ) or f"Senior Citizen #{user_id}"
            senior_contacts.append({
                "userId": user_id,
                "userName": name,
                "avatarUrl": row.get("avatar_url"),
                "contact": row.get("contact") or "",
            })
        senior_contacts.sort(key=lambda item: item["userName"].casefold())
        response = jsonify({"contacts": senior_contacts})
        response.headers["Cache-Control"] = "no-store"
        return response, 200
    except Exception:
        return jsonify({"message": "Could not load the senior directory. Please try again."}), 503


@osca_chat_bp.route("/unread-count", methods=["GET", "OPTIONS"])
def unread_count():
    """Returns badge count of unread messages."""
    if request.method == "OPTIONS":
        return ("", 204)

    requester, auth_error = _authenticated_user()
    if auth_error:
        return auth_error
    is_admin = _is_chat_admin(requester)
    requester_role = str(requester.get("role") or "user").strip().lower()
    if not is_admin and requester_role not in RESIDENT_ROLES:
        return jsonify({"message": "You do not have permission to use OSCA chat."}), 403

    user_id = int(requester["id"])

    # Try Supabase first
    try:
        params: dict = {
            "read": "eq.false",
            "select": "id",
        }
        if is_admin:
            params["sender_role"] = "eq.user"
        else:
            params["user_id"] = f"eq.{user_id}"
            params["sender_role"] = "neq.user"

        rows = _supabase("GET", TABLE_NAME, params=params)
        if isinstance(rows, list):
            return jsonify({"unreadCount": len(rows)}), 200
    except Exception:
        pass

    # Fallback to local DB
    try:
        with _get_local_db() as conn:
            if is_admin:
                cursor = conn.execute("SELECT COUNT(*) FROM osca_chat_messages WHERE sender_role = 'user' AND read = 0")
            else:
                cursor = conn.execute(
                    "SELECT COUNT(*) FROM osca_chat_messages WHERE user_id = ? AND sender_role != 'user' AND read = 0",
                    (user_id,),
                )
            count = cursor.fetchone()[0]
            return jsonify({"unreadCount": count}), 200
    except Exception:
        return jsonify({"unreadCount": 0}), 200
