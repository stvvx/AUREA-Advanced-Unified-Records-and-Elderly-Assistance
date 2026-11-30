from datetime import date, datetime, timedelta, timezone


ELIGIBILITY_REQUIRED_MESSAGE = "Para mag-apply, kailangan ay edad 60 pataas at verified na ng OSCA ang profile mo."


def senior_service_eligibility_message(profile, rest_call):
    normalized_dob = str(profile.get("dob") or "").strip()
    try:
        try:
            birth_date = date.fromisoformat(normalized_dob[:10])
        except ValueError:
            birth_date = datetime.strptime(normalized_dob, "%m/%d/%Y").date()
    except (TypeError, ValueError):
        return "Pakilagay ang tamang petsa ng kapanganakan sa profile mo."

    today = datetime.now(timezone(timedelta(hours=8))).date()
    if birth_date > today:
        return "Pakilagay ang tamang petsa ng kapanganakan sa profile mo."

    age = today.year - birth_date.year - (
        (today.month, today.day) < (birth_date.month, birth_date.day)
    )
    if age < 60:
        return "Para sa edad 60 pataas ang mga senior citizen service."

    user_id = profile.get("id")
    if user_id is None:
        return ELIGIBILITY_REQUIRED_MESSAGE

    seniors = rest_call("GET", "seniors", params={
        "user_id": f"eq.{user_id}",
        "select": "is_verified",
        "limit": "1",
    }) or []
    if not seniors or seniors[0].get("is_verified") is not True:
        return "Ipa-verify muna ang profile mo sa OSCA bago mag-apply."

    return None
