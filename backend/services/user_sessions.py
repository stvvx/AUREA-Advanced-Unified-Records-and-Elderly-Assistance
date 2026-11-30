from datetime import datetime, timezone


def authenticated_user_from_token(token, rest_call):
    if not isinstance(token, str) or not 32 <= len(token) <= 256:
        return None, ("Mag-log in ulit para magpatuloy.", 401)

    users = rest_call("GET", "users", params={
        "token": f"eq.{token}",
        "select": "*",
        "limit": "1",
    }) or []
    if not users:
        return None, ("Hindi valid ang session mo. Mag-log in ulit.", 401)

    user = users[0]
    try:
        expires = datetime.fromisoformat(str(user.get("token_expires_at") or "").replace("Z", "+00:00"))
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=timezone.utc)
        if expires <= datetime.now(timezone.utc):
            raise ValueError()
    except (TypeError, ValueError):
        return None, ("Nag-expire na ang session mo. Mag-log in ulit.", 401)

    return user, None
