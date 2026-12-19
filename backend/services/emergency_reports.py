import base64
import binascii
import logging

import requests

from config import Config


TABLE = "emergency_reports"
SUMMARY = "id,status,review_note,referred_to,created_at,category:details->>category"
CATEGORIES = {
    "fire": "Fire",
    "crime": "Crime",
    "medical_aid": "Medical Aid",
    "humanitarian_aid": "Humanitarian Aid",
    "sea_emergency": "Sea Emergency",
    "medical": "Medical emergency",
    "accident": "Aksidente",
    "safety": "Banta sa kaligtasan",
    "other": "Iba pa",
}
MEDICAL_CATEGORIES = frozenset({"medical", "medical_aid", "accident"})
STATUSES = ("Submitted", "Acknowledged", "In Progress", "Referred", "Resolved", "Closed")
MAX_ATTACHMENTS = 5
MAX_ATTACHMENT_BYTES = 1024 * 1024
MAX_TOTAL_ATTACHMENT_BYTES = 5 * MAX_ATTACHMENT_BYTES
ATTACHMENT_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/heic": ".heic",
    "image/heif": ".heif",
    "image/webp": ".webp",
    "audio/mp4": ".m4a",
    "audio/aac": ".aac",
    "audio/3gpp": ".3gp",
    "audio/webm": ".webm",
}
logger = logging.getLogger(__name__)


def is_medical_report(report):
    if not isinstance(report, dict):
        return False
    category = report.get("category")
    if not category and isinstance(report.get("details"), dict):
        category = report["details"].get("category")
    return str(category or "").strip().lower() in MEDICAL_CATEGORIES


def staff_can_access_report(role, report):
    normalized_role = str(role or "").strip().lower()
    medical = is_medical_report(report)
    return normalized_role == "super admin" or (
        (normalized_role in {"med admin", "health center"} and medical)
        or (normalized_role == "osca admin" and not medical)
    )


def report_details(data):
    category = data.get("category")
    if not isinstance(category, str) or category not in CATEGORIES:
        raise ValueError("Piliin ang uri ng emergency.")
    fields = {
        "location": ("eksaktong lokasyon ng emergency", 400),
        "description": ("detalye ng nangyari", 500),
    }
    details = {"category": category}
    for key, (label, limit) in fields.items():
        value = data.get(key)
        if key == "description" and value is None:
            value = ""
        if not isinstance(value, str) or (key != "description" and not value.strip()) or len(value) > limit:
            raise ValueError(f"Ilagay ang {label} (hanggang {limit} characters).")
        details[key] = value.strip()
    contact = data.get("contact", "")
    if not isinstance(contact, str) or len(contact) > 60:
        raise ValueError("Suriin ang contact number (hanggang 60 characters).")
    details["contact"] = contact.strip()
    latitude = data.get("latitude")
    longitude = data.get("longitude")
    if latitude is not None or longitude is not None:
        if (
            isinstance(latitude, bool)
            or isinstance(longitude, bool)
            or not isinstance(latitude, (int, float))
            or not isinstance(longitude, (int, float))
            or not -90 <= latitude <= 90
            or not -180 <= longitude <= 180
        ):
            raise ValueError("Hindi wastong GPS coordinates. Ilagay ang lokasyon nang mano-mano.")
        details["latitude"] = latitude
        details["longitude"] = longitude
    return details


def upload_attachments(user_id, request_key, attachments):
    if not isinstance(attachments, list) or len(attachments) > MAX_ATTACHMENTS:
        raise ValueError("Mag-attach ng hanggang limang larawan o voice note lamang.")

    uploaded = []
    total_bytes = 0
    try:
        for index, item in enumerate(attachments):
            if not isinstance(item, dict):
                raise ValueError("Suriin ang naka-attach na media at subukan ulit.")
            mime_type = item.get("mimeType")
            encoded = item.get("base64")
            if not isinstance(mime_type, str) or mime_type not in ATTACHMENT_TYPES or not isinstance(encoded, str):
                raise ValueError("Hindi suportado ang uri ng media na ito.")
            try:
                content = base64.b64decode(encoded, validate=True)
            except (binascii.Error, ValueError) as exc:
                raise ValueError("Hindi mabasa ang naka-attach na media.") from exc
            total_bytes += len(content)
            if not content or len(content) > MAX_ATTACHMENT_BYTES or total_bytes > MAX_TOTAL_ATTACHMENT_BYTES:
                raise ValueError("Hanggang 1 MB bawat attachment at 5 MB sa kabuuan ang puwedeng i-upload.")

            path = f"user_{user_id}/emergency/{request_key}/{index + 1}{ATTACHMENT_TYPES[mime_type]}"
            try:
                response = requests.put(
                    f"{Config.SUPABASE_URL}/storage/v1/object/{Config.SUPABASE_DOCUMENTS_BUCKET}/{path}",
                    headers={
                        "apikey": Config.SUPABASE_SERVICE_ROLE_KEY,
                        "Authorization": f"Bearer {Config.SUPABASE_SERVICE_ROLE_KEY}",
                        "Content-Type": mime_type,
                        "x-upsert": "true",
                    },
                    data=content,
                    timeout=30,
                )
            except requests.RequestException as exc:
                raise RuntimeError("Hindi ma-upload ang emergency attachment.") from exc
            if not response.ok:
                raise RuntimeError("Hindi ma-upload ang emergency attachment.")
            uploaded.append({
                "path": path,
                "name": f"Voice note {index + 1}" if mime_type.startswith("audio/") else f"Photo {index + 1}",
                "mimeType": mime_type,
            })
    except (ValueError, RuntimeError):
        delete_attachments(uploaded)
        raise
    return uploaded


def delete_attachments(attachments):
    for attachment in attachments:
        try:
            response = requests.delete(
                f"{Config.SUPABASE_URL}/storage/v1/object/{Config.SUPABASE_DOCUMENTS_BUCKET}/{attachment['path']}",
                headers={
                    "apikey": Config.SUPABASE_SERVICE_ROLE_KEY,
                    "Authorization": f"Bearer {Config.SUPABASE_SERVICE_ROLE_KEY}",
                },
                timeout=15,
            )
            if not response.ok:
                logger.warning("Could not remove an emergency attachment after a failed upload.")
        except requests.RequestException:
            logger.warning("Could not remove an emergency attachment after a failed upload.")


def signed_attachments(attachments):
    if not isinstance(attachments, list):
        return []
    signed = []
    for attachment in attachments:
        if not isinstance(attachment, dict) or not isinstance(attachment.get("path"), str):
            continue
        try:
            response = requests.post(
                f"{Config.SUPABASE_URL}/storage/v1/object/sign/{Config.SUPABASE_DOCUMENTS_BUCKET}/{attachment['path']}",
                headers={
                    "apikey": Config.SUPABASE_SERVICE_ROLE_KEY,
                    "Authorization": f"Bearer {Config.SUPABASE_SERVICE_ROLE_KEY}",
                    "Content-Type": "application/json",
                },
                json={"expiresIn": 900},
                timeout=15,
            )
        except requests.RequestException as exc:
            raise RuntimeError("Could not create a private emergency attachment link.") from exc
        if not response.ok:
            raise RuntimeError("Could not create a private emergency attachment link.")
        try:
            result = response.json()
        except ValueError as exc:
            raise RuntimeError("Storage returned no emergency attachment link.") from exc
        if not isinstance(result, dict):
            raise RuntimeError("Storage returned no emergency attachment link.")
        signed_path = result.get("signedURL") or result.get("signedUrl")
        if not signed_path:
            raise RuntimeError("Storage returned no emergency attachment link.")
        if not signed_path.startswith(("http://", "https://")):
            if signed_path.startswith("/object/"):
                signed_path = "/storage/v1" + signed_path
            signed_path = f"{Config.SUPABASE_URL}{signed_path if signed_path.startswith('/') else '/' + signed_path}"
        signed.append({**attachment, "url": signed_path})
    return signed
