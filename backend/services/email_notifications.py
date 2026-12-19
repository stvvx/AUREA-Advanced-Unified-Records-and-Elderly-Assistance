"""Send account and service notifications through the configured SMTP relay."""

import logging
import os
import re
import smtplib
import ssl
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from email.errors import MessageError
from email.utils import make_msgid
from html import escape
from pathlib import Path

import requests

from config import Config

ACTIVITY_LABELS = {
    "octogenarian_benefit_applications": "birthday benefit application",
    "birthday_benefit_applications": "birthday benefit application",
    "physical_id_applications": "physical ID application",
    "philhealth_applications": "PhilHealth application",
    "social_pension_applications": "social pension application",
    "purchase_booklet_applications": "purchase booklet application",
    "osca_transfer_applications": "OSCA transfer application",
    "financial_assistance_applications": "financial assistance application",
    "checkup_appointments": "checkup appointment",
    "emergency_reports": "emergency report",
    "movie_reservations": "movie reservation",
    "service_feedback": "service feedback",
    "issue_reports": "issue report",
    "community_posts": "community post",
    "community_comments": "community comment",
    "community_post_likes": "community reaction",
}
ACTIVITY_ACTIONS = {"POST": "Natanggap na", "PATCH": "Na-update na", "DELETE": "Na-remove na"}
# Community Forum activity should never generate email notifications.
STATUS_LABELS = {
    "Pending": "Naghihintay ng review", "Under Review": "Nire-review na",
    "Eligible": "Qualified", "Ineligible": "Hindi qualified", "Approved": "Approved na",
    "Rejected": "Hindi na-approve", "For Processing": "Para sa processing",
    "Released": "Na-release na", "Cancelled": "Na-cancel na", "Confirmed": "Confirmed na",
    "Returned": "Ibinalik para sa correction", "Endorsed": "Na-endorse na",
    "Ready for pickup": "Ready for pickup", "Completed": "Completed na",
    "Submitted": "Na-submit na", "Acknowledged": "Natanggap na ng staff",
    "In Progress": "Inaaksyunan na", "Referred": "Na-refer na", "Resolved": "Nalutas na",
    "Closed": "Closed na",
    "open": "Open", "in_progress": "Inaaksyunan na", "resolved": "Resolved na", "closed": "Closed na",
    "published": "Published", "hidden": "Naka-hide",
}
STATUS_FIELDS = {"validation_status": "Verification status", "benefit_status": "Benefit status", "status": "Status"}
DETAIL_FIELDS = {
    "benefit_amount": "Halaga ng benefit", "date_validated": "Petsa ng verification",
    "date_released": "Petsa ng release", "scheduled_at": "Schedule",
    "referred_to": "Referral destination",
}
NOTE_FIELDS = {"review_note", "findings_concerns_recommendations", "admin_note", "resolution_note"}
PROFILE_CHECKLIST = (
    "Kumpletuhin ang profile mo sa AUREA: buong pangalan, petsa ng kapanganakan, address at contact number.",
    "Para sa bagong Physical Senior Citizen ID, ihanda ang valid Philippine government-issued ID, PSA birth certificate, Barangay Certificate of Residency at recent ID photo. Maglagay din ng pirma sa Digital ID.",
    "Kung ibang serbisyo ang kailangan mo, buksan ang application form sa AUREA para makita ang checklist nito at doon mag-upload.",
)
REPRESENTATIVE_DOCUMENTS = "Kung immediate relative ang magsusumite para sa iyo, ihanda ang signed authorization at valid Philippine government-issued ID niya."
BIRTHDAY_REQUIREMENTS = (
    "I-check ang eligibility gamit ang birthday na naka-save sa profile mo sa AUREA.",
    "Ilagay ang permanent address, contact number at email address. Mag-upload ng full-body photo.",
)
SERVICE_REQUIREMENTS = {
    "octogenarian_benefit_applications": BIRTHDAY_REQUIREMENTS,
    "birthday_benefit_applications": BIRTHDAY_REQUIREMENTS,
    "philhealth_applications": (
        "Kumpletuhin at pirmahan ang PhilHealth Member Registration Form (PMRF).",
        "Ihanda ang Senior Citizen ID at valid Philippine government-issued ID.",
        REPRESENTATIVE_DOCUMENTS,
    ),
    "social_pension_applications": (
        "Kumpletuhin at pirmahan ang DSWD Social Pension intake form.",
        "Ihanda ang Barangay Certificate of Indigency at recent 1×1 ID photo.",
        "Kung kailangan pang mag-upload ng Senior Citizen ID, gumamit ng kopyang may tatlong specimen signatures o right thumbmark.",
    ),
    "purchase_booklet_applications": ("Ihanda ang Senior Citizen ID.", REPRESENTATIVE_DOCUMENTS),
    "osca_transfer_applications": (
        "Ihanda ang Senior Citizen ID at Barangay Certificate mula sa bagong barangay.",
        "Ilagay ang kumpletong bagong address, kasama ang barangay at lungsod o munisipalidad.",
        REPRESENTATIVE_DOCUMENTS,
    ),
    "checkup_appointments": (
        "Pumili ng health center at available na petsa at oras sa AUREA.",
        "Ilagay ang pangalan, kasarian, address, contact number, emergency contact at relasyon sa kanya, at dahilan ng check-up.",
    ),
    "emergency_reports": ("Ilagay ang uri ng emergency, eksaktong lokasyon, contact number at detalye ng nangyari.",),
    "movie_reservations": ("Pumili ng screening at available na seats sa AUREA.",),
}
ASSET_DIR = Path(__file__).resolve().parents[1] / "assets" / "email"
logger = logging.getLogger(__name__)


def service_requirements(table, request_type):
    if table == "physical_id_applications":
        common = ("Ihanda ang valid Philippine government-issued ID at recent ID photo. Maglagay ng pirma sa Digital ID.",)
        extra = {
            "new": ("Para sa bagong ID, ihanda ang PSA birth certificate at Barangay Certificate of Residency.",),
            "lost": ("Para sa nawalang ID, ihanda ang Affidavit of Loss.",),
        }
        return (*common, *extra.get(request_type, ()), REPRESENTATIVE_DOCUMENTS)
    if table == "financial_assistance_applications":
        common = ("Ihanda ang Barangay Indigency Clearance at valid ID ng claimant.",)
        if request_type == "burial":
            return (*common, "Ilagay ang buong pangalan ng yumao. Ihanda ang valid ID niya at Death Certificate na nakarehistro sa Local Civil Registry.")
        if request_type == "medical":
            return (*common, "Ihanda ang recent prescription o medical/clinical abstract at Voter’s ID o Certificate ng claimant at patient na nagpapakita ng Pateros residency.")
        return common
    return SERVICE_REQUIREMENTS.get(table, ())


def set_branded_content(message, subject, body, requirements, action_url=None, action_label=None):
    checklist_title = "Mga kailangang ihanda sa pag-submit"
    plain = f"{body}\n"
    checklist = ""
    if requirements:
        plain += f"\n{checklist_title}\n" + "\n".join(f"• {item}" for item in requirements) + "\n"
        items = "".join(f'<li style="margin:0 0 10px">{escape(item)}</li>' for item in requirements)
        checklist = f"""
          <div style="background:#fff7e2;border-left:4px solid #b47722;padding:16px;margin-top:24px;color:#342516">
            <h2 style="font-size:18px;margin:0 0 10px">{checklist_title}</h2>
            <ul style="margin:0;padding-left:22px">{items}</ul>
          </div>"""

    paragraphs = "".join(f'<p style="margin:0 0 8px">{escape(line)}</p>' for line in body.splitlines() if line)
    pateros_id, aurea_id = (make_msgid(domain="aurea.local") for _ in range(2))
    if action_url and action_label:
        plain += f"\n{action_label}: {action_url}\n"
    message.set_content(plain + "\n— AUREA | Municipality of Pateros\n")
    action = ""
    if action_url and action_label:
        action = f'''<p style="margin:24px 0"><a href="{escape(action_url, quote=True)}" style="display:inline-block;background:#174535;color:#fff;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:8px">{escape(action_label)}</a></p>'''
    message.add_alternative(f"""<!doctype html>
<html lang="fil"><body style="margin:0;background:#f4f1e9;font-family:Arial,sans-serif;color:#24362d">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f1e9">
  <tr><td align="center" style="padding:16px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background:#fff">
      <tr><td align="center" style="border-top:5px solid #b47722;background:#fff5dc;padding:16px">
        <table role="presentation" cellspacing="0" cellpadding="0">
          <tr>
            <td style="padding:0 12px"><img src="cid:{pateros_id[1:-1]}" width="64" alt="Municipality of Pateros" style="display:block;height:auto"></td>
            <td style="padding:0 12px"><img src="cid:{aurea_id[1:-1]}" width="96" alt="AUREA" style="display:block;height:auto"></td>
          </tr>
        </table>
      </td></tr>
      <tr><td style="padding:22px;background:#174535;color:#fff">
        <h1 style="margin:0;font-size:25px;line-height:1.25">{escape(subject)}</h1>
      </td></tr>
      <tr><td style="padding:22px;font-size:16px;line-height:1.55;color:#24362d">
        {paragraphs}{action}{checklist}
      </td></tr>
      <tr><td style="padding:14px 22px;background:#eaf0e9;color:#24362d;font-size:14px">
        AUREA · Municipality of Pateros
      </td></tr>
    </table>
  </td></tr>
</table></body></html>""", subtype="html")
    html_part = message.get_payload()[-1]
    for filename, content_id in (("pateros.png", pateros_id), ("aurea.png", aurea_id)):
        html_part.add_related((ASSET_DIR / filename).read_bytes(), maintype="image", subtype="png",
                              cid=content_id, disposition="inline")


def notify_user(user_id, subject, body, *, email=None, requirements=(), action_url=None, action_label=None):
    host = os.getenv("SMTP_HOST", "").strip()
    if not host or not user_id:
        return False

    try:
        if email is None:
            response = requests.get(
                f"{Config.SUPABASE_URL}/rest/v1/{Config.SUPABASE_USERS_TABLE}",
                headers=Config.supabase_headers(),
                params={"id": f"eq.{user_id}", "select": "email", "limit": 1},
                timeout=(3, 5),
            )
            response.raise_for_status()
            rows = response.json()
            email = rows[0].get("email") if rows else None
        if not email:
            return False

        message = EmailMessage()
        message["From"] = os.getenv("SMTP_FROM", "").strip()
        message["To"] = email
        message["Subject"] = subject
        set_branded_content(message, subject, body, requirements, action_url, action_label)
        recipient = message["To"]
        sender = message["From"]
        for address in (recipient, sender):
            if address.defects or len(address.addresses) != 1 or not address.addresses[0].domain:
                raise ValueError("SMTP requires one valid sender and recipient.")

        security = os.getenv("SMTP_SECURITY", "starttls").strip().lower()
        if security not in {"starttls", "ssl"}:
            raise ValueError("SMTP_SECURITY must be starttls or ssl.")
        port = int(os.getenv("SMTP_PORT", "465" if security == "ssl" else "587"))
        username = os.getenv("SMTP_USERNAME", "")
        password = os.getenv("SMTP_PASSWORD", "")
        context = ssl.create_default_context()
        if security == "ssl":
            connection = smtplib.SMTP_SSL(host, port, timeout=5, context=context)
        else:
            connection = smtplib.SMTP(host, port, timeout=5)
        try:
            if security == "starttls":
                connection.starttls(context=context)
            if username:
                connection.login(username, password)
            connection.send_message(message, to_addrs=[recipient.addresses[0].addr_spec])
            logger.info("Email notification accepted by SMTP.")
            return True
        finally:
            connection.close()
    except (OSError, ValueError, MessageError, smtplib.SMTPException) as error:
        logger.warning("Could not send email notification (error=%s, smtp_code=%s)",
                       type(error).__name__, getattr(error, "smtp_code", None))
        return False


def notify_profile(user_id, *, email=None):
    subject = "Na-update ang AUREA profile mo"
    body = "Na-save na ang changes sa profile mo. Buksan ang AUREA para i-check ang details."
    notify_in_app(user_id, "profile_update", subject, body, link="/profile")
    notify_user(user_id, subject, body, email=email)
    notify_push_and_sms(user_id, "Na-update ang AUREA profile mo",
                        "Na-save na ang changes sa profile mo.")


def notify_in_app(user_id, kind, title, body, *, link=None):
    """Persist an in-app notification using the backend's Supabase service key."""
    if not user_id or not Config.SUPABASE_URL:
        return
    try:
        response = requests.post(
            f"{Config.SUPABASE_URL}/rest/v1/app_notifications",
            headers=Config.supabase_headers(),
            json={"user_id": user_id, "kind": kind, "title": title, "body": body, "link": link},
            timeout=(3, 5),
        )
        response.raise_for_status()
    except requests.RequestException as error:
        logger.warning("Could not save in-app notification (error=%s)", type(error).__name__)


def notify_announcement_in_app(announcement):
    """Create an in-app announcement notice for every account."""
    announcement_id = str(announcement.get("id") or "").strip()
    title = " ".join(str(announcement.get("title") or "").split())
    body = " ".join(str(announcement.get("body") or "").split())
    if not announcement_id or not title or not body:
        return
    offset = 0
    page_size = 500
    while True:
        try:
            response = requests.get(
                f"{Config.SUPABASE_URL}/rest/v1/{Config.SUPABASE_USERS_TABLE}",
                headers=Config.supabase_headers(),
                params={"select": "id", "order": "id.asc", "limit": str(page_size), "offset": str(offset)},
                timeout=(3, 5),
            )
            response.raise_for_status()
            users = response.json()
            if not isinstance(users, list):
                raise ValueError("Supabase returned an invalid user list.")
            if not users:
                break
            created_at = announcement.get("created_at") or datetime.now(timezone.utc).isoformat()
            notices = [
                {
                    "user_id": account["id"],
                    "kind": "announcement",
                    "title": title,
                    "body": body,
                    "link": f"/announcement/{announcement_id}",
                    "created_at": created_at,
                }
                for account in users if isinstance(account, dict) and account.get("id") is not None
            ]
            if notices:
                saved = requests.post(
                    f"{Config.SUPABASE_URL}/rest/v1/app_notifications",
                    headers=Config.supabase_headers(),
                    json=notices,
                    timeout=(3, 8),
                )
                saved.raise_for_status()
            if len(users) < page_size:
                break
            offset += len(users)
        except (requests.RequestException, ValueError, KeyError, TypeError) as error:
            logger.warning("Could not save in-app announcement notifications (%s)", type(error).__name__)
            break


def notify_push_and_sms(user_id, subject, body):
    """Send automatic profile-number SMS and optional Expo push notifications."""
    if not user_id:
        return
    try:
        response = requests.get(
            f"{Config.SUPABASE_URL}/rest/v1/notification_preferences",
            headers=Config.supabase_headers(),
            params={"user_id": f"eq.{user_id}", "select": "push_enabled,push_token", "limit": 1},
            timeout=(3, 5),
        )
        response.raise_for_status()
        preferences = (response.json() or [{}])[0]
    except requests.RequestException:
        preferences = {}

    api_key = os.getenv("UNISMS_API_KEY", "").strip()
    sender_id = os.getenv("UNISMS_SENDER_ID", "").strip()
    phone_number = None
    try:
        profile_response = requests.get(
            f"{Config.SUPABASE_URL}/rest/v1/{Config.SUPABASE_USERS_TABLE}",
            headers=Config.supabase_headers(),
            params={"id": f"eq.{user_id}", "select": "contact", "limit": 1},
            timeout=(3, 5),
        )
        profile_response.raise_for_status()
        profiles = profile_response.json() or []
        phone_number = _normalize_ph_phone(profiles[0].get("contact")) if profiles else None
    except (requests.RequestException, ValueError, TypeError):
        logger.warning("Could not load the profile phone number for SMS notification.")

    if not api_key or not sender_id:
        logger.warning("UniSMS notification skipped: API key or sender ID is not configured.")
    elif not phone_number:
        logger.warning("UniSMS notification skipped: profile contact is missing or is not a valid Philippine mobile number.")
    else:
        try:
            response = requests.post(
                "https://unismsapi.com/api/sms",
                auth=(api_key, ""),
                json={
                    "recipient": phone_number,
                    "content": f"{subject}\n{body}",
                    "sender_id": sender_id,
                },
                timeout=10,
            )
            response.raise_for_status()
            result = response.json()
            if isinstance(result, dict) and (result.get("error") or result.get("errors")):
                logger.warning("UniSMS rejected an SMS notification.")
            else:
                message_result = result.get("message", result) if isinstance(result, dict) else {}
                logger.info(
                    "UniSMS accepted an SMS notification (status=%s, reference_id=%s).",
                    message_result.get("status", "accepted") if isinstance(message_result, dict) else "accepted",
                    message_result.get("reference_id") if isinstance(message_result, dict) else None,
                )
        except requests.RequestException as error:
            status_code = error.response.status_code if error.response is not None else None
            logger.warning("Could not queue UniSMS notification (error=%s, http_status=%s)",
                           type(error).__name__, status_code)
        except ValueError:
            logger.warning("UniSMS returned an unreadable SMS response.")

    if preferences.get("push_enabled") and preferences.get("push_token"):
        try:
            requests.post(
                "https://exp.host/--/api/v2/push/send",
                json={"to": preferences["push_token"], "title": subject, "body": body, "sound": "default"},
                timeout=10,
            )
        except requests.RequestException:
            logger.warning("Could not send push notification.")


def _normalize_ph_phone(value):
    """Return a profile contact number in +63 E.164 form for UniSMS."""
    if not isinstance(value, str):
        return None
    digits = re.sub(r"\D", "", value)
    if digits.startswith("63") and len(digits) == 12:
        return f"+{digits}"
    if digits.startswith("0") and len(digits) == 11:
        return f"+63{digits[1:]}"
    if len(digits) == 10 and digits.startswith("9"):
        return f"+63{digits}"
    return None


def send_sms_to_phone(phone_number, body):
    """Send a transactional SMS through the configured UniSMS account."""
    api_key = os.getenv("UNISMS_API_KEY", "").strip()
    sender_id = os.getenv("UNISMS_SENDER_ID", "").strip()
    recipient = _normalize_ph_phone(phone_number)
    if not api_key or not sender_id or not recipient:
        logger.warning("Transactional SMS skipped because UniSMS is not configured or the phone number is invalid.")
        return False
    try:
        response = requests.post(
            "https://unismsapi.com/api/sms",
            auth=(api_key, ""),
            json={"recipient": recipient, "content": str(body), "sender_id": sender_id},
            timeout=10,
        )
        response.raise_for_status()
        result = response.json()
        if isinstance(result, dict) and (result.get("error") or result.get("errors")):
            logger.warning("UniSMS rejected a transactional SMS.")
            return False
        return True
    except (requests.RequestException, ValueError) as error:
        logger.warning("Could not send transactional SMS (error=%s).", type(error).__name__)
        return False


def notify_emergency_push(user_ids, subject, body):
    """Send an emergency push alert to staff with push notifications enabled."""
    recipients = sorted({str(user_id) for user_id in user_ids if user_id is not None})
    if not recipients:
        return
    try:
        response = requests.get(
            f"{Config.SUPABASE_URL}/rest/v1/notification_preferences",
            headers=Config.supabase_headers(),
            params={
                "user_id": f"in.({','.join(recipients)})",
                "select": "user_id,push_enabled,push_token",
            },
            timeout=(3, 5),
        )
        response.raise_for_status()
        preferences = response.json() or []
    except requests.RequestException:
        logger.warning("Could not load emergency alert push preferences.")
        return

    for preference in preferences:
        if not preference.get("push_enabled") or not preference.get("push_token"):
            continue
        try:
            response = requests.post(
                "https://exp.host/--/api/v2/push/send",
                json={
                    "to": preference["push_token"],
                    "title": subject,
                    "body": body,
                    "sound": "default",
                    "priority": "high",
                },
                timeout=10,
            )
            response.raise_for_status()
            result = response.json()
            if isinstance(result, dict):
                result_data = result.get("data")
                if isinstance(result_data, dict) and result_data.get("status") == "error":
                    logger.warning("Expo rejected emergency alert push notification.")
        except requests.RequestException:
            logger.warning("Could not send emergency alert push notification.")


def is_expo_push_token(token):
    return bool(
        isinstance(token, str)
        and re.fullmatch(
            r"(?:Expo|Exponent)PushToken\[[^\]\s]{1,512}\]",
            token,
        )
    )


def _deactivate_expo_push_token(preference):
    token = preference.get("push_token")
    user_id = preference.get("user_id")
    if not token or user_id is None:
        return
    try:
        headers = Config.supabase_headers()
        headers["Prefer"] = "return=minimal"
        response = requests.patch(
            f"{Config.SUPABASE_URL}/rest/v1/notification_preferences",
            headers=headers,
            params={
                "user_id": f"eq.{user_id}",
                "push_token": f"eq.{token}",
            },
            json={"push_token": None, "updated_at": datetime.now(timezone.utc).isoformat()},
            timeout=(3, 5),
        )
        response.raise_for_status()
    except requests.RequestException:
        logger.warning("Could not deactivate an invalid Expo push token.")


def notify_announcement_push(announcement):
    """Save a published announcement in-app and send Expo pushes where enabled."""
    announcement_id = str(announcement.get("id") or "").strip()
    title = " ".join(str(announcement.get("title") or "").split())
    body = " ".join(str(announcement.get("body") or "").split())
    if not announcement_id or not title or not body:
        logger.warning("Skipped announcement push because required announcement fields were missing.")
        return {"sent": 0, "failed": 0, "invalid": 0}

    notify_announcement_in_app({**announcement, "id": announcement_id, "title": title, "body": body})

    try:
        response = requests.get(
            f"{Config.SUPABASE_URL}/rest/v1/notification_preferences",
            headers=Config.supabase_headers(),
            params={
                "select": "user_id,push_token",
                "push_enabled": "eq.true",
                "push_token": "not.is.null",
            },
            timeout=(3, 5),
        )
        response.raise_for_status()
        preferences = response.json()
    except (requests.RequestException, ValueError):
        logger.warning("Could not load announcement push recipients.")
        return {"sent": 0, "failed": 0, "invalid": 0}

    if not isinstance(preferences, list):
        logger.warning("Announcement push recipients response was invalid.")
        return {"sent": 0, "failed": 0, "invalid": 0}

    recipients = []
    invalid_count = 0
    for preference in preferences:
        if not isinstance(preference, dict):
            continue
        token = preference.get("push_token")
        if not is_expo_push_token(token):
            if token:
                _deactivate_expo_push_token(preference)
                invalid_count += 1
            continue
        recipients.append((preference, token))

    if not recipients:
        return {"sent": 0, "failed": 0, "invalid": invalid_count}

    preview = body if len(body) <= 140 else f"{body[:137].rstrip()}..."
    messages = [
        {
            "to": token,
            "title": "New Announcement from Lolo Pat",
            "body": f"{title}: {preview}",
            "sound": "default",
            "channelId": "announcements",
            "data": {
                "type": "announcement",
                "announcementId": announcement_id,
                "url": f"/announcement/{announcement_id}",
            },
        }
        for _, token in recipients
    ]

    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if Config.EXPO_ACCESS_TOKEN:
        headers["Authorization"] = f"Bearer {Config.EXPO_ACCESS_TOKEN}"

    sent_count = 0
    failed_count = 0
    for offset in range(0, len(messages), 100):
        batch = messages[offset:offset + 100]
        batch_recipients = recipients[offset:offset + 100]
        try:
            response = requests.post(
                "https://exp.host/--/api/v2/push/send",
                headers=headers,
                json=batch,
                timeout=(3, 8),
            )
            response.raise_for_status()
            result = response.json()
        except (requests.RequestException, ValueError):
            logger.warning(
                "Expo push request failed for announcement %s (batch size %s).",
                announcement_id,
                len(batch),
            )
            failed_count += len(batch)
            continue

        tickets = result.get("data") if isinstance(result, dict) else None
        if not isinstance(tickets, list):
            logger.warning("Expo returned an invalid ticket response for announcement %s.", announcement_id)
            failed_count += len(batch)
            continue

        for index, (_, ticket) in enumerate(zip(batch_recipients, tickets)):
            if not isinstance(ticket, dict) or ticket.get("status") == "error":
                failed_count += 1
                details = ticket.get("details") if isinstance(ticket, dict) else {}
                if isinstance(details, dict) and details.get("error") == "DeviceNotRegistered":
                    _deactivate_expo_push_token(batch_recipients[index][0])
                    invalid_count += 1
            else:
                sent_count += 1
        if len(tickets) < len(batch):
            failed_count += len(batch) - len(tickets)

    logger.info(
        "Announcement push dispatch completed for %s: accepted=%s failed=%s invalid=%s.",
        announcement_id,
        sent_count,
        failed_count,
        invalid_count,
    )
    return {"sent": sent_count, "failed": failed_count, "invalid": invalid_count}


def transaction_update(row, changes, previous):
    fields = {key for key in changes if key in row and (previous is None or row[key] != previous.get(key))}
    details = []
    headlines = []
    for key, label in STATUS_FIELDS.items():
        if key not in fields or row[key] not in STATUS_LABELS:
            continue
        status = STATUS_LABELS[row[key]]
        old_status = STATUS_LABELS.get(previous.get(key)) if previous is not None else None
        headlines.append(status)
        details.append(f"{label}: {old_status} → {status}" if old_status else f"{label}: {status}")
    for key, label in DETAIL_FIELDS.items():
        show_amount = key == "benefit_amount" and "benefit_status" in fields and row.get("benefit_status") in {"Approved", "Released"}
        if key not in fields and not (show_amount and row.get(key) is not None):
            continue
        value = row[key]
        try:
            if key == "benefit_amount" and value is not None:
                value = f"₱{float(value):,.2f}"
            elif key == "scheduled_at" and isinstance(value, str):
                value = datetime.fromisoformat(value).astimezone(timezone(timedelta(hours=8))).strftime("%d %b %Y, %I:%M %p (Manila)")
        except (ValueError, TypeError, OverflowError):
            continue
        details.append(f"{label}: {value if value is not None else 'Inalis'}")
    if fields & NOTE_FIELDS:
        details.append("May update sa review notes. Makikita ang note sa AUREA.")
    return headlines, details


def notify_activity(method, table, rows, *, owner_id=None, changes=None, previous=None):
    label = ACTIVITY_LABELS.get(table)
    action = ACTIVITY_ACTIONS.get(method)
    if not label or not action:
        return
    if isinstance(rows, dict):
        rows = [rows]
    if not isinstance(rows, list):
        return
    for row in rows:
        subject = f"{action} ang {label} mo"
        lines = [f"{subject}."]
        if method == "PATCH" and changes:
            headlines, details = transaction_update(row, changes, previous)
            if table in {"community_posts", "community_comments"} and "body" in changes:
                details.append("Na-edit ang text. Makikita ang bagong version sa AUREA.")
            if previous is not None and not details:
                continue
            if headlines:
                subject = f"{label.capitalize()}: {' / '.join(dict.fromkeys(headlines))}"
            if details:
                lines = [f"May update sa {label} mo.", *details]
        if row.get("id") and method != "DELETE":
            lines.append(f"Reference: {row['id']}")
        lines.append("Buksan ang AUREA para makita ang buong details.")
        notify_in_app(row.get("user_id") or owner_id, table, subject, "\n".join(lines),
                      link="/forum" if table.startswith("community_") else "/service-history")
        if not table.startswith("community_"):
            notify_user(row.get("user_id") or owner_id, subject, "\n".join(lines),
                        requirements=service_requirements(table, row.get("request_type")) if method != "DELETE" else ())
        notify_push_and_sms(row.get("user_id") or owner_id, subject, "\n".join(lines))
