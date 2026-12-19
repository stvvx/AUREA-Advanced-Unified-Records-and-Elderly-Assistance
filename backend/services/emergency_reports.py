import base64
import binascii
import logging
import re

import requests

from config import Config
from services.checkup_appointments import LEGACY_CENTERS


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


def address_is_near_center(address, center_name, center_address=None):
    """Match a resident address against a center's physical address and catchment."""
    name = str(center_name or "").strip().casefold()
    name_aliases = {
        "aguho health center": "quintin de borja health center",
        "san pedro health center": "mayor moises r. flores health center",
        "santa ana health center": "mayor juan r. sanchez health center",
    }
    name = name_aliases.get(name, name)
    center = next((
        (key, value) for key, value in LEGACY_CENTERS.items()
        if value[0].strip().casefold() == name
    ), None)
    if not center:
        return False
    center_key, (_, area) = center

    def normalize(value):
        value = re.sub(r"\bsta\.?\s+", "santa ", str(value or "").casefold())
        value = re.sub(r"\bsto\.?\s+", "santo ", value)
        return re.sub(r"[^a-z0-9]+", " ", value).strip()

    normalized_address = normalize(address)
    padded_address = f" {normalized_address} "
    if not normalized_address:
        return False

    # Require the stored facility address to agree with the center's Pateros
    # locality before using either its street or its known catchment.
    expected_locality = {
        "sanchez": "santa ana",
        "masikap": "santa ana",
        "de-borja": "aguho",
        "flores": "san pedro",
        "salonga": "santo rosario",
    }.get(center_key)
    normalized_center_address = normalize(center_address)
    if expected_locality and expected_locality not in normalized_center_address:
        return False

    # Prefer a direct match to the facility's street, using health_centers.address
    # as the reference. This also covers nearby residents whose address includes
    # the street but not a barangay zone.
    street = str(center_address or "").split(",", 1)[0]
    normalized_street = normalize(street)
    street_tokens = [
        token for token in normalized_street.split()
        if token not in {"st", "street", "ave", "avenue", "road", "rd", "p", "g"}
        and not token.isdigit()
    ]
    if street_tokens and f" {' '.join(street_tokens)} " in padded_address:
        return True

    # Use the established barangay/zone catchment when the resident address
    # does not include the facility street itself.
    area_parts = [part.strip() for part in area.split(",") if part.strip()]
    for part in area_parts:
        normalized_part = normalize(part)
        zone_range = re.search(r"zones?\s*(\d+)\D+(\d+)", part, re.IGNORECASE)
        if zone_range:
            barangay = normalize(re.split(r"\bzones?\b", part, flags=re.IGNORECASE)[0])
            if f" {barangay} " not in padded_address:
                continue
            requested_zone = re.search(r"\bzones?\s*(\d+)\b", normalized_address)
            if not requested_zone:
                return True
            low, high = sorted((int(zone_range.group(1)), int(zone_range.group(2))))
            if low <= int(requested_zone.group(1)) <= high:
                return True
            continue
        if normalized_part and f" {normalized_part} " in padded_address:
            return True
        if center_key == "salonga" and normalized_part.startswith("santo rosario"):
            if " santo rosario " in padded_address:
                return True
    return False


def nearest_health_center(address, centers):
    """Route by Pateros' published health-center catchment areas.

    Zone-specific Sta. Ana addresses resolve to the published center for that
    zone. If the address only says Sta. Ana, use the first published Sta. Ana
    catchment (Sanchez) as the deterministic tie-breaker.
    """
    candidates = [center for center in centers or [] if isinstance(center, dict) and center.get("id")]
    if not str(address or "").strip():
        return None

    # Prefer the exact facility street if the resident's address includes it.
    def normalize(value):
        value = re.sub(r"\bsta\.?\s+", "santa ", str(value or "").casefold())
        value = re.sub(r"\bsto\.?\s+", "santo ", value)
        return re.sub(r"[^a-z0-9]+", " ", value).strip()

    normalized_address = f" {normalize(address)} "
    exact_street = []
    for center in candidates:
        street = normalize(str(center.get("address") or "").split(",", 1)[0])
        tokens = [token for token in street.split() if token not in {"st", "street", "ave", "avenue", "road", "rd", "p", "g"} and not token.isdigit()]
        if tokens and f" {' '.join(tokens)} " in normalized_address:
            exact_street.append(center)
    if len(exact_street) == 1:
        return exact_street[0]

    # This order mirrors the Municipality's published catchment table; it also
    # makes a Sta. Ana address without a zone route consistently to Sanchez.
    aliases = {
        "aguho health center": "quintin de borja health center",
        "san pedro health center": "mayor moises r. flores health center",
        "santa ana health center": "mayor juan r. sanchez health center",
    }
    by_name = {
        str(center.get("name") or "").strip().casefold(): center
        for center in candidates
    }
    ordered_keys = ("sanchez", "masikap", "de-borja", "flores", "salonga")
    for key in ordered_keys:
        center_name = LEGACY_CENTERS[key][0].casefold()
        center = by_name.get(center_name)
        if not center:
            continue
        if address_is_near_center(address, center.get("name"), center.get("address")):
            # If Sta. Ana has an explicit zone, do not accept the other
            # facility's broad barangay match.
            zone = re.search(r"\bzone\s*(\d+)\b", normalize(address))
            if zone and key in {"sanchez", "masikap"}:
                zone_number = int(zone.group(1))
                if (key == "sanchez") != (zone_number <= 4):
                    continue
            if key == "masikap" and " san roque " in normalized_address:
                return center
            return center

    # Legacy short labels may still be present in health_centers.
    for alias, canonical in aliases.items():
        center = by_name.get(canonical)
        if center and address_is_near_center(address, alias, center.get("address")):
            return center
    return None


def report_is_for_assigned_center(report, center_id, center_name, center_address=None):
    details = report.get("details") if isinstance(report, dict) else None
    if not isinstance(details, dict):
        return False
    report_center_id = str(details.get("healthCenterId") or "")
    if report_center_id:
        return report_center_id == str(center_id or "")
    address = details.get("registered_address")
    resident = report.get("resident") or report.get("users")
    if isinstance(resident, list):
        resident = resident[0] if resident else {}
    if not address and isinstance(resident, dict):
        address = " ".join(filter(None, (
            str(resident.get("address") or "").strip(),
            str(resident.get("address_specification") or "").strip(),
        )))
    return address_is_near_center(address, center_name, center_address)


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
