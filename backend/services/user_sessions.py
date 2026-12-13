
from datetime import datetime, timezone

from config import Config


def authenticated_user_from_token(token, rest_call):
    if not isinstance(token, str) or not 32 <= len(token) <= 256:
        return None, ("Mag-log in ulit para magpatuloy.", 401)

    # Preserve the fast path for legacy tokens while also accepting the
    # independent per-device tokens issued by the current session system.
    users = rest_call("GET", Config.SUPABASE_USERS_TABLE, params={
        "token": f"eq.{token}",
        "select": "*",
        "limit": "1",
    }) or []
    session_expiry = users[0].get("token_expires_at") if users else None

    if not users:
        session_expiry = None
        sessions = []
        try:
            sessions = rest_call("GET", "user_sessions", params={
                "token": f"eq.{token}",
                "select": "user_id,token_expires_at",
                "limit": "1",
            }) or []
        except Exception as exc:
            message = str(exc).lower()
            missing_session_table = "user_sessions" in message and any(
                hint in message for hint in ("does not exist", "schema cache", "404")
            )
            if not missing_session_table:
                raise
            # Keep support for deployments that have not applied the session-table migration yet.
            sessions = []

        if sessions:
            session = sessions[0]
            users = rest_call("GET", Config.SUPABASE_USERS_TABLE, params={
                "id": f"eq.{session.get('user_id')}",
                "select": "*",
                "limit": "1",
            }) or []
            session_expiry = session.get("token_expires_at")

    if not users:
        return None, ("Hindi valid ang session mo. Mag-log in ulit.", 401)

    user = users[0]
    try:
        expires = datetime.fromisoformat(
            str(session_expiry or user.get("token_expires_at") or "").replace("Z", "+00:00")
        )
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=timezone.utc)
        if expires <= datetime.now(timezone.utc):
            raise ValueError()
    except (TypeError, ValueError):
        return None, ("Nag-expire na ang session mo. Mag-log in ulit.", 401)

    return user, None
