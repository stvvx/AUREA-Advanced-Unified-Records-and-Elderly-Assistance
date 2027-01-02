"""Master OSCA senior citizen records service (`public.senior_citizen_records`)."""

from __future__ import annotations

import csv
from datetime import date, datetime, timedelta, timezone
from io import BytesIO, StringIO
import re
from typing import Any
import unicodedata

from openpyxl import load_workbook

TABLE = "senior_citizen_records"
UPDATE_REQUESTS_TABLE = "senior_record_update_requests"
OSCA_UPDATABLE_FIELDS = (
    "first_name",
    "middle_name",
    "last_name",
    "dob",
    "address",
    "address_specification",
    "civil_status",
    "spouse",
    "category",
)
VALID_CIVIL_STATUSES = ("Single", "Married", "Widowed", "Separated", "Divorced")
_CIVIL_STATUS_MAP = {status.casefold(): status for status in VALID_CIVIL_STATUSES}

_IMPORT_HEADER_ALIASES = {
    "last name": "last_name",
    "lastname": "last_name",
    "surname": "last_name",
    "first name": "first_name",
    "firstname": "first_name",
    "given name": "first_name",
    "middle name": "middle_name",
    "middlename": "middle_name",
    "birthday": "dob",
    "birth date": "dob",
    "birthdate": "dob",
    "date of birth": "dob",
    "dob": "dob",
    "address": "address",
    "residential address": "address",
    "home address": "address",
    "address specification": "address_specification",
    "place note": "address_specification",
    "civil status": "civil_status",
    "marital status": "civil_status",
    "spouse": "spouse",
    "spouse name": "spouse",
    "category": "category",
}


class DuplicateRecordError(ValueError):
    """Raised when a matching senior citizen record already exists."""

    def __init__(self, message: str, matches: list[dict[str, Any]] | None = None):
        super().__init__(message)
        self.matches = matches or []


def normalize_text(value: Any) -> str:
    """Unicode-normalize, collapse internal whitespace, and strip outer whitespace."""
    return " ".join(unicodedata.normalize("NFKC", str(value or "")).strip().split())


def normalize_name_part(value: Any) -> str:
    """Normalize a name component for case-insensitive matching."""
    return normalize_text(value).casefold()


def parse_dob(value: Any) -> tuple[date, str]:
    """Parse supported birthday formats and return (date_obj, 'MM/DD/YYYY')."""
    if isinstance(value, datetime):
        parsed = value.date()
        return parsed, parsed.strftime("%m/%d/%Y")
    if isinstance(value, date):
        return value, value.strftime("%m/%d/%Y")

    raw = normalize_text(value)
    if not raw:
        raise ValueError("Birthday is required.")

    iso_match = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$", raw)
    if iso_match:
        year, month, day = (int(iso_match.group(1)), int(iso_match.group(2)), int(iso_match.group(3)))
        parsed = date(year, month, day)
        return parsed, parsed.strftime("%m/%d/%Y")

    slash_match = re.match(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$", raw)
    if slash_match:
        first_num, second_num, year = (int(slash_match.group(1)), int(slash_match.group(2)), int(slash_match.group(3)))
        if first_num > 12 and second_num <= 12:
            day, month = first_num, second_num
        else:
            month, day = first_num, second_num
        parsed = date(year, month, day)
        return parsed, parsed.strftime("%m/%d/%Y")

    for fmt in ("%B %d, %Y", "%b %d, %Y"):
        try:
            parsed = datetime.strptime(raw, fmt).date()
            return parsed, parsed.strftime("%m/%d/%Y")
        except ValueError:
            continue

    raise ValueError("Birthday must be a valid date (MM/DD/YYYY or YYYY-MM-DD).")


def calculate_age(birth_date: date, today: date | None = None) -> int:
    """Calculate age in years using Asia/Manila current date by default."""
    if today is None:
        today = datetime.now(timezone(timedelta(hours=8))).date()
    return today.year - birth_date.year - ((today.month, today.day) < (birth_date.month, birth_date.day))


def record_match_key(first_name: Any, middle_name: Any, last_name: Any, dob: Any) -> tuple[str, str, str, str] | None:
    """Build normalized (first, middle, last, iso_dob) key for reliable duplicate matching."""
    first = normalize_name_part(first_name)
    last = normalize_name_part(last_name)
    if not first or not last:
        return None
    middle = normalize_name_part(middle_name)
    try:
        birth_date, _ = parse_dob(dob)
    except ValueError:
        return None
    return (first, middle, last, birth_date.isoformat())


def build_address_from_parts(data: dict[str, Any]) -> str:
    """Build residential address matching the existing AUREA registration format."""
    if isinstance(data.get("address"), str) and normalize_text(data["address"]):
        return normalize_text(data["address"])

    parts = [
        normalize_text(data.get("houseNo") or data.get("house_no")),
        normalize_text(data.get("street")),
        normalize_text(data.get("subdivision")),
    ]
    barangay = normalize_text(data.get("barangay"))
    if barangay:
        parts.append(barangay if barangay.lower().startswith("brgy.") else f"Brgy. {barangay}")
    parts = [part for part in parts if part]
    if parts:
        parts.append("Pateros")
    return ", ".join(parts)


def normalize_civil_status(value: Any) -> str | None:
    raw = normalize_text(value)
    if not raw:
        return None
    matched = _CIVIL_STATUS_MAP.get(raw.casefold())
    if not matched:
        raise ValueError(f"Civil status must be one of: {', '.join(VALID_CIVIL_STATUSES)}.")
    return matched


def _optional_float(value: Any, field_label: str) -> float | None:
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    try:
        return float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_label} must be a valid number.") from exc


def validate_senior_record_payload(data: dict[str, Any], *, require_senior_age: bool = True) -> dict[str, Any]:
    """Validate and normalize a senior citizen record payload for insert."""
    if not isinstance(data, dict):
        raise ValueError("Invalid senior citizen payload.")

    first_name = normalize_text(data.get("firstName") if "firstName" in data else data.get("first_name"))
    middle_name = normalize_text(data.get("middleName") if "middleName" in data else data.get("middle_name")) or None
    last_name = normalize_text(data.get("lastName") if "lastName" in data else data.get("last_name"))
    osca_id_number = normalize_text(
        data.get("oscaIdNumber") if "oscaIdNumber" in data else data.get("osca_id_number")
    ).upper() or None
    raw_dob = data.get("dob") if "dob" in data else data.get("birthday")

    if not last_name:
        raise ValueError("Last Name is required.")
    if not first_name:
        raise ValueError("First Name is required.")
    if osca_id_number and len(osca_id_number) > 100:
        raise ValueError("OSCA ID must be 100 characters or fewer.")

    birth_date, formatted_dob = parse_dob(raw_dob)
    if birth_date > datetime.now(timezone(timedelta(hours=8))).date():
        raise ValueError("Birthday cannot be in the future.")
    if require_senior_age and calculate_age(birth_date) < 60:
        raise ValueError("Senior citizen must be 60 years old or older.")

    address = build_address_from_parts(data)
    if not address or address == "Pateros":
        raise ValueError("Address is required.")
    if len(address) > 500:
        raise ValueError("Address must be 500 characters or fewer.")

    raw_spec = data.get("addressSpecification") if "addressSpecification" in data else data.get("address_specification")
    address_specification = normalize_text(raw_spec) or None
    if address_specification and len(address_specification) > 500:
        raise ValueError("Address specification must be 500 characters or fewer.")

    lat = _optional_float(
        data.get("addressLatitude") if "addressLatitude" in data else data.get("address_latitude"),
        "Address latitude",
    )
    lng = _optional_float(
        data.get("addressLongitude") if "addressLongitude" in data else data.get("address_longitude"),
        "Address longitude",
    )

    civil_status = normalize_civil_status(
        data.get("civilStatus") if "civilStatus" in data else data.get("civil_status")
    )
    spouse = normalize_text(data.get("spouse")) or None
    if civil_status in ("Single", "Widowed") and not spouse:
        spouse = None

    category = normalize_text(data.get("category")) or None

    return {
        "first_name": first_name,
        "middle_name": middle_name,
        "osca_id_number": osca_id_number,
        "last_name": last_name,
        "dob": formatted_dob,
        "address": address,
        "address_latitude": lat,
        "address_longitude": lng,
        "address_specification": address_specification,
        "civil_status": civil_status,
        "spouse": spouse,
        "category": category,
    }


def fetch_all_senior_records(rest) -> list[dict[str, Any]]:
    """Fetch all rows from `senior_citizen_records` using paginated REST calls."""
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        page = rest("GET", TABLE, params={
            "select": "*",
            "order": "last_name.asc,first_name.asc,id.asc",
            "limit": "500",
            "offset": str(offset),
        }) or []
        rows.extend(page)
        if len(page) < 500:
            break
        offset += len(page)
    return rows


def find_matching_senior_records(
    rest,
    first_name: Any,
    middle_name: Any,
    last_name: Any,
    dob: Any,
    *,
    existing_rows: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Find all records in `senior_citizen_records` matching normalized name + birthday."""
    target_key = record_match_key(first_name, middle_name, last_name, dob)
    if target_key is None:
        return []
    rows = existing_rows if existing_rows is not None else fetch_all_senior_records(rest)
    return [
        row for row in rows
        if record_match_key(row.get("first_name"), row.get("middle_name"), row.get("last_name"), row.get("dob")) == target_key
    ]


def serialize_senior_record(
    record: dict[str, Any],
    user_row: dict[str, Any] | None = None,
    senior_ext: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Serialize a `senior_citizen_records` row, enriched with linked user/seniors metadata when present."""
    user_id = record.get("user_id")
    user_row = user_row or {}
    senior_ext = senior_ext or {}
    account_status = "No Account"
    if user_id is not None:
        linked_status = str(user_row.get("status") or "Active").strip() or "Active"
        account_status = "Registered" if linked_status.casefold() == "active" else linked_status.title()
    sig = (
        senior_ext.get("signature")
        or user_row.get("digital_signature")
        or user_row.get("signature")
        or ""
    )
    return {
        "id": record.get("id"),
        "recordId": record.get("id"),
        "userId": user_id,
        "hasAccount": user_id is not None,
        "accountStatus": account_status,
        "firstName": record.get("first_name") or "",
        "middleName": record.get("middle_name") or "",
        "lastName": record.get("last_name") or "",
        "dob": record.get("dob") or "",
        "address": record.get("address") or "",
        "addressLatitude": record.get("address_latitude"),
        "addressLongitude": record.get("address_longitude"),
        "addressSpecification": record.get("address_specification") or "",
        "civilStatus": record.get("civil_status") or "",
        "spouse": record.get("spouse") or "",
        "category": record.get("category") or user_row.get("category") or "",
        "createdAt": record.get("created_at") or "",
        "updatedAt": record.get("updated_at") or "",
        # Linked AUREA account fields (empty when No Account)
        "email": user_row.get("email") or "",
        "contact": user_row.get("contact") or "",
        "gender": user_row.get("gender") or "",
        "placeOfBirth": user_row.get("place_of_birth") or "",
        "avatarUrl": user_row.get("avatar_url") or "",
        "hasBirthCertificate": bool(user_row.get("birth_certificate") or user_row.get("birthcert")),
        "birthCertificate": None,
        "children": user_row.get("children") or [],
        "monthlyIncome": user_row.get("monthly_income"),
        "sourceOfIncome": senior_ext.get("source_of_income") or user_row.get("source_of_income") or "",
        "occupation": senior_ext.get("occupation") or user_row.get("occupation") or "",
        "oscaIdNumber": record.get("osca_id_number") or senior_ext.get("osca_id_number") or user_row.get("osca_id_number") or "",
        "illness": senior_ext.get("illness") or "",
        "digitalSignature": sig,
        "signature": sig,
        "transferMembership": bool(senior_ext.get("transfer_membership")),
        "transferDestination": str(senior_ext.get("transfer_destination") or ""),
        "isVerified": bool(senior_ext.get("is_verified")),
        "verifiedAt": senior_ext.get("verified_at"),
        "verifiedBy": senior_ext.get("verified_by"),
        "role": user_row.get("role") or "user",
    }


def list_senior_records(rest) -> list[dict[str, Any]]:
    """Return all OSCA senior citizen records enriched with linked account details."""
    records = fetch_all_senior_records(rest)
    linked_ids = [str(row["user_id"]) for row in records if row.get("user_id") is not None]
    users_by_id: dict[str, dict[str, Any]] = {}
    seniors_by_user_id: dict[str, dict[str, Any]] = {}

    if linked_ids:
        user_fields = (
            "id,email,contact,gender,place_of_birth,avatar_url,birth_certificate,status,"
            "children,monthly_income,category,role"
        )
        for offset in range(0, len(linked_ids), 100):
            batch = ",".join(linked_ids[offset:offset + 100])
            user_rows = rest("GET", "users", params={
                "select": user_fields,
                "id": f"in.({batch})",
            }) or []
            for user_row in user_rows:
                users_by_id[str(user_row["id"])] = user_row

            senior_rows = rest("GET", "seniors", params={
                "select": "user_id,signature,osca_id_number,source_of_income,occupation,illness,is_verified,verified_at,verified_by,transfer_membership,transfer_destination",
                "user_id": f"in.({batch})",
            }) or []
            for senior_row in senior_rows:
                seniors_by_user_id[str(senior_row["user_id"])] = senior_row

    return [
        serialize_senior_record(
            record,
            users_by_id.get(str(record.get("user_id"))) if record.get("user_id") is not None else None,
            seniors_by_user_id.get(str(record.get("user_id"))) if record.get("user_id") is not None else None,
        )
        for record in records
    ]


def create_senior_record(rest, data: dict[str, Any], *, user_id: int | None = None) -> dict[str, Any]:
    """Validate, check duplicates, and insert a new row into `senior_citizen_records`."""
    payload = validate_senior_record_payload(data)
    if payload["osca_id_number"]:
        id_matches = rest("GET", TABLE, params={
            "select": "*",
            "osca_id_number": f"eq.{payload['osca_id_number']}",
            "limit": "1",
        }) or []
        if id_matches:
            raise DuplicateRecordError(
                "A senior citizen record with this OSCA ID already exists.",
                matches=id_matches,
            )
    matches = find_matching_senior_records(
        rest, payload["first_name"], payload["middle_name"], payload["last_name"], payload["dob"]
    )
    if matches:
        raise DuplicateRecordError(
            "A senior citizen record with the same name and birthday already exists.",
            matches=matches,
        )

    now_iso = datetime.now(timezone.utc).isoformat()
    payload["user_id"] = user_id
    payload["created_at"] = now_iso
    payload["updated_at"] = now_iso
    created = rest("POST", TABLE, payload=payload) or []
    if not created:
        raise RuntimeError("Could not create senior citizen record.")
    return created[0]


def update_senior_record(rest, record_id: int, data: dict[str, Any]) -> dict[str, Any]:
    """Update allowed fields on a `senior_citizen_records` row."""
    existing_rows = rest("GET", TABLE, params={"select": "*", "id": f"eq.{record_id}", "limit": "1"}) or []
    if not existing_rows:
        raise LookupError("Senior citizen record not found.")
    current = existing_rows[0]

    merged = {
        "first_name": data.get("firstName") if "firstName" in data else data.get("first_name", current.get("first_name")),
        "middle_name": data.get("middleName") if "middleName" in data else data.get("middle_name", current.get("middle_name")),
        "osca_id_number": (
            data.get("oscaIdNumber") if "oscaIdNumber" in data
            else data.get("osca_id_number", current.get("osca_id_number"))
        ),
        "last_name": data.get("lastName") if "lastName" in data else data.get("last_name", current.get("last_name")),
        "dob": data.get("dob") if "dob" in data else data.get("birthday", current.get("dob")),
        "address": data.get("address", current.get("address")),
        "houseNo": data.get("houseNo"),
        "street": data.get("street"),
        "subdivision": data.get("subdivision"),
        "barangay": data.get("barangay"),
        "address_specification": (
            data.get("addressSpecification")
            if "addressSpecification" in data
            else data.get("address_specification", current.get("address_specification"))
        ),
        "address_latitude": (
            data.get("addressLatitude")
            if "addressLatitude" in data
            else data.get("address_latitude", current.get("address_latitude"))
        ),
        "address_longitude": (
            data.get("addressLongitude")
            if "addressLongitude" in data
            else data.get("address_longitude", current.get("address_longitude"))
        ),
        "civil_status": (
            data.get("civilStatus")
            if "civilStatus" in data
            else data.get("civil_status", current.get("civil_status"))
        ),
        "spouse": data.get("spouse", current.get("spouse")),
        "category": data.get("category", current.get("category")),
    }
    if any(key in data for key in ("houseNo", "street", "subdivision", "barangay")) and "address" not in data:
        merged.pop("address", None)

    validated = validate_senior_record_payload(merged)
    validated["updated_at"] = datetime.now(timezone.utc).isoformat()

    if validated["osca_id_number"]:
        id_matches = rest("GET", TABLE, params={
            "select": "id,osca_id_number",
            "osca_id_number": f"eq.{validated['osca_id_number']}",
            "limit": "1",
        }) or []
        if any(str(row.get("id")) != str(record_id) for row in id_matches):
            raise DuplicateRecordError("A senior citizen record with this OSCA ID already exists.")

    user_id = current.get("user_id")
    previous_user_status = None
    deactivated_user = False
    if validated["category"] == "Deceased" and user_id is not None:
        linked_users = rest("GET", "users", params={
            "select": "id,status",
            "id": f"eq.{user_id}",
            "limit": "1",
        }) or []
        if not linked_users:
            raise RuntimeError("The linked AUREA account could not be found.")
        previous_user_status = str(linked_users[0].get("status") or "Active").strip()
        if previous_user_status.casefold() != "inactive":
            deactivated = rest("PATCH", "users", params={"id": f"eq.{user_id}"}, payload={
                "status": "Inactive",
            }, prefer_return=True) or []
            if not deactivated:
                raise RuntimeError("Could not deactivate the linked AUREA account.")
            deactivated_user = True

    try:
        updated = rest(
            "PATCH",
            TABLE,
            params={"id": f"eq.{record_id}"},
            payload=validated,
            prefer_return=True,
        ) or []
        if not updated:
            raise RuntimeError("Could not update senior citizen record.")
    except RuntimeError as update_error:
        if deactivated_user:
            try:
                restored = rest("PATCH", "users", params={"id": f"eq.{user_id}"}, payload={
                    "status": previous_user_status,
                }, prefer_return=True) or []
                if not restored:
                    raise RuntimeError("The linked account status could not be restored.")
            except RuntimeError as rollback_error:
                raise RuntimeError(
                    f"Could not update senior citizen record, and the linked account could not be restored: {rollback_error}"
                ) from update_error
        raise

    if current.get("user_id") is not None and validated["address"] != current.get("address"):
        rest("PATCH", "users", params={"id": f"eq.{current['user_id']}"}, payload={
            "address": validated["address"],
            "address_specification": validated["address_specification"],
        })
    if current.get("user_id") is not None and "oscaIdNumber" in data:
        rest("PATCH", "seniors", params={"user_id": f"eq.{current['user_id']}"}, payload={
            "osca_id_number": validated["osca_id_number"],
        }, prefer_return=True)

    return updated[0]


def link_user_to_senior_record(rest, record_id: int, user_id: int) -> dict[str, Any]:
    """Safely link an unlinked `senior_citizen_records` row to an existing `users.id`."""
    records = rest("GET", TABLE, params={"select": "*", "id": f"eq.{record_id}", "limit": "1"}) or []
    if not records:
        raise LookupError("Senior citizen record not found.")
    record = records[0]
    if record.get("user_id") is not None:
        if int(record["user_id"]) == int(user_id):
            return record
        raise DuplicateRecordError("This senior citizen record is already linked to another account.")

    users = rest("GET", "users", params={"select": "id,role", "id": f"eq.{user_id}", "limit": "1"}) or []
    if not users:
        raise LookupError("User account not found.")

    already_linked = rest("GET", TABLE, params={"select": "id", "user_id": f"eq.{user_id}", "limit": "1"}) or []
    if already_linked:
        raise DuplicateRecordError("This user account is already linked to another senior citizen record.")

    updated = rest("PATCH", TABLE, params={"id": f"eq.{record_id}"}, payload={
        "user_id": user_id,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }) or []
    return updated[0] if updated else {**record, "user_id": user_id}


def handle_registration_record_linking(
    rest,
    user_row: dict[str, Any],
    *,
    request_data: dict[str, Any] | None = None,
    write_audit=None,
    logger=None,
) -> dict[str, Any]:
    """Link a newly registered user to `senior_citizen_records` safely.

    Scenarios:
    - 0 matches & age >= 60: create a new `senior_citizen_records` row linked to `user_id`.
    - 1 match with `user_id IS NULL`: link `user_id` to that existing OSCA record, preserving OSCA data.
    - 1 match already linked (`user_id IS NOT NULL`) or >1 matches: do not auto-link, do not create duplicate, flag for OSCA review.
    """
    user_id = user_row.get("id")
    if not user_id:
        return {"status": "skipped", "reason": "missing_user_id"}

    first_name = user_row.get("first_name")
    middle_name = user_row.get("middle_name")
    last_name = user_row.get("last_name")
    raw_dob = user_row.get("dob")

    try:
        birth_date, formatted_dob = parse_dob(raw_dob)
    except ValueError:
        return {"status": "skipped", "reason": "invalid_dob"}

    matches = find_matching_senior_records(rest, first_name, middle_name, last_name, raw_dob)

    if len(matches) == 1:
        match = matches[0]
        if match.get("user_id") is None:
            rest("PATCH", TABLE, params={"id": f"eq.{match['id']}"}, payload={
                "user_id": user_id,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            })
            verified = rest("GET", TABLE, params={"id": f"eq.{match['id']}", "select": "*", "limit": "1"}) or []
            if not verified or verified[0].get("user_id") != user_id:
                raise RuntimeError(f"Failed to persist user_id={user_id} on senior_citizen_records id={match['id']}.")
            linked_record = verified[0]
            req = request_data or {}
            reg_candidates = {
                "address": normalize_text(user_row.get("address")) or None,
                "address_specification": normalize_text(user_row.get("address_specification") or req.get("addressSpecification")) or None,
                "civil_status": user_row.get("civil_status") or None,
                "spouse": normalize_text(req.get("spouse") or user_row.get("spouse")) or None,
                "category": user_row.get("category") or None,
            }
            created_requests = upsert_pending_update_requests(
                rest,
                linked_record,
                int(user_id),
                reg_candidates,
                ignore_empty_proposed=True,
            )
            if write_audit:
                write_audit(
                    {"id": user_id, "firstName": first_name, "lastName": last_name, "email": user_row.get("email")},
                    "linked registration to existing senior citizen record",
                    "senior_citizen_record",
                    match["id"],
                    {
                        "user_id": user_id,
                        "record_id": match["id"],
                        "pending_update_requests": len(created_requests),
                    },
                )
            return {
                "status": "linked_existing",
                "record": linked_record,
                "pendingUpdateRequests": created_requests,
            }

        if write_audit:
            write_audit(
                {"id": user_id, "firstName": first_name, "lastName": last_name, "email": user_row.get("email")},
                "flagged registration matching already-linked senior citizen record",
                "senior_citizen_record",
                match["id"],
                {
                    "new_user_id": user_id,
                    "existing_record_id": match["id"],
                    "existing_user_id": match.get("user_id"),
                    "reason": "matched_record_already_linked",
                },
            )
        if logger:
            logger.warning("Registration for user %s matched already-linked senior_citizen_records id=%s", user_id, match["id"])
        return {"status": "flagged_conflict", "matchedRecordIds": [match["id"]]}

    if len(matches) > 1:
        matched_ids = [m.get("id") for m in matches]
        if write_audit:
            write_audit(
                {"id": user_id, "firstName": first_name, "lastName": last_name, "email": user_row.get("email")},
                "flagged ambiguous multiple senior citizen record matches on registration",
                "senior_citizen_record",
                None,
                {
                    "new_user_id": user_id,
                    "matched_record_ids": matched_ids,
                    "reason": "multiple_matching_records",
                },
            )
        if logger:
            logger.warning("Registration for user %s matched multiple senior_citizen_records: %s", user_id, matched_ids)
        return {"status": "flagged_multiple_matches", "matchedRecordIds": matched_ids}

    # 0 matches: create a new senior citizen record if registering user is a senior citizen (age >= 60).
    if calculate_age(birth_date) < 60:
        return {"status": "skipped", "reason": "under_60"}

    req = request_data or {}
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "first_name": normalize_text(first_name),
        "middle_name": normalize_text(middle_name) or None,
        "last_name": normalize_text(last_name),
        "dob": formatted_dob,
        "address": normalize_text(user_row.get("address")) or "Pateros",
        "address_latitude": _optional_float(req.get("addressLatitude"), "Address latitude") if req.get("addressLatitude") is not None else None,
        "address_longitude": _optional_float(req.get("addressLongitude"), "Address longitude") if req.get("addressLongitude") is not None else None,
        "address_specification": normalize_text(user_row.get("address_specification") or req.get("addressSpecification")) or None,
        "civil_status": user_row.get("civil_status") or None,
        "spouse": normalize_text(req.get("spouse") or user_row.get("spouse")) or None,
        "user_id": user_id,
        "category": user_row.get("category") or None,
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    created = rest("POST", TABLE, payload=payload) or []
    return {"status": "created_new", "record": created[0] if created else payload}


# ---------------------------------------------------------------------------
# CSV / Excel Import (Preview + Commit)
# ---------------------------------------------------------------------------

def _map_import_headers(raw_headers: list[Any]) -> dict[int, str]:
    mapped: dict[int, str] = {}
    for idx, value in enumerate(raw_headers):
        label = re.sub(r"[_\-]+", " ", str(value or "").strip().lower())
        label = re.sub(r"\s+", " ", label)
        if label in _IMPORT_HEADER_ALIASES:
            mapped[idx] = _IMPORT_HEADER_ALIASES[label]
    return mapped


def _extract_rows_from_csv(content: bytes) -> list[tuple[int, list[Any]]]:
    text = None
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            text = content.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise ValueError("Could not decode the CSV file. Save it as UTF-8 CSV and try again.")
    reader = csv.reader(StringIO(text))
    return [(idx, row) for idx, row in enumerate(reader, 1)]


def _extract_rows_from_xlsx(content: bytes) -> list[tuple[int, list[Any]]]:
    workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
    sheet = workbook.active
    return [(idx, list(row)) for idx, row in enumerate(sheet.iter_rows(values_only=True), 1)]


def parse_import_rows(filename: str, content: bytes) -> list[dict[str, Any]]:
    """Read a .csv or .xlsx file and extract raw row dicts mapped to canonical fields."""
    lower = (filename or "").lower()
    if lower.endswith(".csv"):
        raw_rows = _extract_rows_from_csv(content)
    elif lower.endswith(".xlsx"):
        raw_rows = _extract_rows_from_xlsx(content)
    else:
        raise ValueError("Only .csv and .xlsx files are supported.")

    if not raw_rows:
        raise ValueError("The uploaded file is empty.")

    header_row_num = None
    header_map: dict[int, str] = {}
    for row_num, cells in raw_rows[:15]:
        candidate = _map_import_headers(cells)
        if "first_name" in candidate.values() and "last_name" in candidate.values():
            header_row_num = row_num
            header_map = candidate
            break
        if len(candidate) >= 3 and not header_map:
            header_row_num = row_num
            header_map = candidate

    if header_row_num is None or not header_map:
        raise ValueError(
            "Could not find required column headers. Include columns for Last Name, First Name, Middle Name, Birthday, Address, Civil Status, and Spouse."
        )

    parsed: list[dict[str, Any]] = []
    for row_num, cells in raw_rows:
        if row_num <= header_row_num:
            continue
        if not any(cell is not None and str(cell).strip() for cell in cells):
            continue
        entry: dict[str, Any] = {"rowNumber": row_num}
        for col_idx, field in header_map.items():
            raw_val = cells[col_idx] if col_idx < len(cells) else None
            if field == "dob" and isinstance(raw_val, (date, datetime)):
                entry[field] = raw_val
            else:
                entry[field] = normalize_text(raw_val) if raw_val is not None else ""
        parsed.append(entry)

    if not parsed:
        raise ValueError("The uploaded file has no data rows to import.")
    return parsed


def preview_senior_import(rest, filename: str, content: bytes) -> dict[str, Any]:
    """Validate uploaded CSV/XLSX rows and detect duplicates without writing to the database."""
    raw_entries = parse_import_rows(filename, content)
    existing_rows = fetch_all_senior_records(rest)
    existing_by_key: dict[tuple[str, str, str, str], dict[str, Any]] = {}
    for row in existing_rows:
        key = record_match_key(row.get("first_name"), row.get("middle_name"), row.get("last_name"), row.get("dob"))
        if key:
            existing_by_key.setdefault(key, row)

    seen_in_file: set[tuple[str, str, str, str]] = set()
    preview_rows: list[dict[str, Any]] = []
    counts = {"total": 0, "valid": 0, "duplicate": 0, "invalid": 0}

    for entry in raw_entries:
        counts["total"] += 1
        row_num = entry["rowNumber"]
        issues: list[str] = []

        try:
            validated = validate_senior_record_payload(entry)
        except ValueError as exc:
            issues.append(str(exc))
            validated = None

        raw_dob_display = entry.get("dob")
        if isinstance(raw_dob_display, (date, datetime)):
            raw_dob_display = raw_dob_display.strftime("%m/%d/%Y")

        if validated is None:
            counts["invalid"] += 1
            preview_rows.append({
                "rowNumber": row_num,
                "lastName": entry.get("last_name", ""),
                "firstName": entry.get("first_name", ""),
                "middleName": entry.get("middle_name", ""),
                "dob": str(raw_dob_display or ""),
                "address": entry.get("address", ""),
                "civilStatus": entry.get("civil_status", ""),
                "spouse": entry.get("spouse", ""),
                "status": "invalid",
                "issues": issues,
            })
            continue

        key = record_match_key(
            validated["first_name"], validated["middle_name"], validated["last_name"], validated["dob"]
        )
        if key and key in existing_by_key:
            counts["duplicate"] += 1
            existing_match = existing_by_key[key]
            preview_rows.append({
                "rowNumber": row_num,
                "lastName": validated["last_name"],
                "firstName": validated["first_name"],
                "middleName": validated["middle_name"] or "",
                "dob": validated["dob"],
                "address": validated["address"],
                "civilStatus": validated["civil_status"] or "",
                "spouse": validated["spouse"] or "",
                "status": "duplicate",
                "existingRecordId": existing_match.get("id"),
                "issues": ["Matches an existing senior citizen record in the database."],
            })
            continue

        if key and key in seen_in_file:
            counts["duplicate"] += 1
            preview_rows.append({
                "rowNumber": row_num,
                "lastName": validated["last_name"],
                "firstName": validated["first_name"],
                "middleName": validated["middle_name"] or "",
                "dob": validated["dob"],
                "address": validated["address"],
                "civilStatus": validated["civil_status"] or "",
                "spouse": validated["spouse"] or "",
                "status": "duplicate",
                "issues": ["Duplicate row within the uploaded file."],
            })
            continue

        if key:
            seen_in_file.add(key)

        counts["valid"] += 1
        preview_rows.append({
            "rowNumber": row_num,
            "lastName": validated["last_name"],
            "firstName": validated["first_name"],
            "middleName": validated["middle_name"] or "",
            "dob": validated["dob"],
            "address": validated["address"],
            "civilStatus": validated["civil_status"] or "",
            "spouse": validated["spouse"] or "",
            "status": "valid",
            "issues": [],
        })

    return {"records": preview_rows, "summary": counts}


def commit_senior_import(rest, rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Re-validate and insert non-duplicate senior citizen records with `user_id=None`."""
    if not isinstance(rows, list) or not rows:
        raise ValueError("No records were provided to import.")

    existing_rows = fetch_all_senior_records(rest)
    existing_keys = {
        key
        for row in existing_rows
        if (key := record_match_key(row.get("first_name"), row.get("middle_name"), row.get("last_name"), row.get("dob")))
    }

    imported = 0
    skipped_duplicates = 0
    skipped_invalid = 0
    errors: list[dict[str, Any]] = []
    to_insert: list[dict[str, Any]] = []
    now_iso = datetime.now(timezone.utc).isoformat()

    for idx, raw_row in enumerate(rows, 1):
        row_num = raw_row.get("rowNumber") or idx
        try:
            validated = validate_senior_record_payload(raw_row)
        except ValueError as exc:
            skipped_invalid += 1
            errors.append({"row": row_num, "status": "invalid", "message": str(exc)})
            continue

        key = record_match_key(
            validated["first_name"], validated["middle_name"], validated["last_name"], validated["dob"]
        )
        if key and key in existing_keys:
            skipped_duplicates += 1
            errors.append({
                "row": row_num,
                "status": "duplicate",
                "message": "Skipped duplicate senior citizen record.",
            })
            continue

        if key:
            existing_keys.add(key)

        validated["user_id"] = None
        validated["created_at"] = now_iso
        validated["updated_at"] = now_iso
        to_insert.append(validated)

    for offset in range(0, len(to_insert), 100):
        batch = to_insert[offset:offset + 100]
        created = rest("POST", TABLE, payload=batch) or []
        imported += len(created) if isinstance(created, list) else len(batch)

    skipped_total = skipped_duplicates + skipped_invalid
    return {
        "imported": imported,
        "skippedDuplicates": skipped_duplicates,
        "skippedInvalid": skipped_invalid,
        "skipped": skipped_total,
        "errors": errors,
        "message": (
            f"Imported {imported} senior citizen record(s)."
            + (f" Skipped {skipped_duplicates} duplicate(s)." if skipped_duplicates else "")
            + (f" Skipped {skipped_invalid} invalid row(s)." if skipped_invalid else "")
        ),
    }


# ---------------------------------------------------------------------------
# Senior Record Update Requests (`public.senior_record_update_requests`)
# ---------------------------------------------------------------------------

def _normalize_field_value(field_name: str, value: Any) -> str | None:
    if value is None:
        return None
    if field_name == "dob":
        raw = normalize_text(value)
        if not raw:
            return None
        try:
            _, formatted = parse_dob(raw)
            return formatted
        except ValueError:
            return raw
    text = normalize_text(value)
    return text or None


def _values_differ(field_name: str, old_value: Any, new_value: Any) -> bool:
    old_norm = _normalize_field_value(field_name, old_value)
    new_norm = _normalize_field_value(field_name, new_value)
    if old_norm is None and new_norm is None:
        return False
    if old_norm is None or new_norm is None:
        return True
    if field_name == "dob":
        return old_norm != new_norm
    return old_norm.casefold() != new_norm.casefold()


def upsert_pending_update_requests(
    rest,
    senior_record: dict[str, Any],
    user_id: int,
    proposed_fields: dict[str, Any],
    *,
    ignore_empty_proposed: bool = False,
) -> list[dict[str, Any]]:
    """Create or update pending update requests for changed OSCA fields without duplicates."""
    senior_record_id = senior_record.get("id")
    if not senior_record_id or not user_id:
        return []

    candidate_fields: dict[str, tuple[str | None, str | None]] = {}
    for field_name in OSCA_UPDATABLE_FIELDS:
        if field_name not in proposed_fields:
            continue
        proposed_norm = _normalize_field_value(field_name, proposed_fields[field_name])
        if ignore_empty_proposed and proposed_norm is None:
            continue
        old_norm = _normalize_field_value(field_name, senior_record.get(field_name))
        if _values_differ(field_name, old_norm, proposed_norm):
            candidate_fields[field_name] = (old_norm, proposed_norm)

    if not candidate_fields:
        return []

    existing_pending = rest("GET", UPDATE_REQUESTS_TABLE, params={
        "select": "*",
        "senior_record_id": f"eq.{senior_record_id}",
        "status": "eq.pending",
    }) or []
    pending_by_field = {
        row.get("field_name"): row
        for row in existing_pending
        if row.get("field_name")
    }

    results: list[dict[str, Any]] = []
    for field_name, (old_val, proposed_val) in candidate_fields.items():
        existing = pending_by_field.get(field_name)
        if existing:
            if _values_differ(field_name, existing.get("proposed_value"), proposed_val):
                rest("PATCH", UPDATE_REQUESTS_TABLE, params={"id": f"eq.{existing['id']}"}, payload={
                    "proposed_value": proposed_val,
                })
                results.append({**existing, "proposed_value": proposed_val})
            else:
                results.append(existing)
            continue

        inserted = rest("POST", UPDATE_REQUESTS_TABLE, payload={
            "senior_record_id": senior_record_id,
            "user_id": user_id,
            "field_name": field_name,
            "old_value": old_val,
            "proposed_value": proposed_val,
            "status": "pending",
        }) or []
        if inserted:
            results.append(inserted[0])

    return results


def queue_profile_update_requests(
    rest,
    user_id: int,
    updated_fields: dict[str, Any],
) -> list[dict[str, Any]]:
    """Queue pending OSCA update requests when a linked senior edits OSCA fields in their profile."""
    if not user_id or not isinstance(updated_fields, dict):
        return []
    linked = rest("GET", TABLE, params={
        "select": "*",
        "user_id": f"eq.{user_id}",
        "limit": "1",
    }) or []
    if not linked:
        return []
    return upsert_pending_update_requests(
        rest,
        linked[0],
        int(user_id),
        updated_fields,
        ignore_empty_proposed=False,
    )


def serialize_update_request(
    row: dict[str, Any],
    senior_record: dict[str, Any] | None = None,
    user_row: dict[str, Any] | None = None,
) -> dict[str, Any]:
    senior_record = senior_record or {}
    user_row = user_row or {}
    full_name = " ".join(
        filter(None, [senior_record.get("first_name"), senior_record.get("middle_name"), senior_record.get("last_name")])
    )
    return {
        "id": row.get("id"),
        "seniorRecordId": row.get("senior_record_id"),
        "userId": row.get("user_id"),
        "seniorName": full_name or f"Record #{row.get('senior_record_id')}",
        "seniorDob": senior_record.get("dob") or "",
        "userEmail": user_row.get("email") or "",
        "fieldName": row.get("field_name") or "",
        "oldValue": row.get("old_value") if row.get("old_value") is not None else "",
        "proposedValue": row.get("proposed_value") if row.get("proposed_value") is not None else "",
        "status": row.get("status") or "pending",
        "reviewedBy": row.get("reviewed_by"),
        "reviewedAt": row.get("reviewed_at"),
        "createdAt": row.get("created_at") or "",
    }


def list_update_requests(rest, *, status_filter: str | None = None) -> list[dict[str, Any]]:
    params: dict[str, str] = {
        "select": "*",
        "order": "created_at.desc,id.desc",
        "limit": "500",
    }
    if status_filter and status_filter.lower() in {"pending", "approved", "rejected"}:
        params["status"] = f"eq.{status_filter.lower()}"

    rows = rest("GET", UPDATE_REQUESTS_TABLE, params=params) or []
    if not rows:
        return []

    record_ids = sorted({str(r["senior_record_id"]) for r in rows if r.get("senior_record_id") is not None})
    user_ids = sorted({str(r["user_id"]) for r in rows if r.get("user_id") is not None})

    records_by_id: dict[str, dict[str, Any]] = {}
    for offset in range(0, len(record_ids), 100):
        batch = ",".join(record_ids[offset:offset + 100])
        fetched = rest("GET", TABLE, params={"select": "id,first_name,middle_name,last_name,dob", "id": f"in.({batch})"}) or []
        for rec in fetched:
            records_by_id[str(rec["id"])] = rec

    users_by_id: dict[str, dict[str, Any]] = {}
    for offset in range(0, len(user_ids), 100):
        batch = ",".join(user_ids[offset:offset + 100])
        fetched = rest("GET", "users", params={"select": "id,email", "id": f"in.({batch})"}) or []
        for usr in fetched:
            users_by_id[str(usr["id"])] = usr

    return [
        serialize_update_request(
            row,
            records_by_id.get(str(row.get("senior_record_id"))),
            users_by_id.get(str(row.get("user_id"))),
        )
        for row in rows
    ]


def approve_update_request(rest, request_id: int, actor_user_id: int) -> dict[str, Any]:
    rows = rest("GET", UPDATE_REQUESTS_TABLE, params={"select": "*", "id": f"eq.{request_id}", "limit": "1"}) or []
    if not rows:
        raise LookupError("Update request not found.")
    req_row = rows[0]
    if str(req_row.get("status") or "").lower() != "pending":
        raise DuplicateRecordError("This update request has already been reviewed.")

    field_name = req_row.get("field_name")
    if field_name not in OSCA_UPDATABLE_FIELDS:
        raise ValueError(f"Unsupported field '{field_name}'.")

    senior_record_id = req_row.get("senior_record_id")
    senior_rows = rest("GET", TABLE, params={"select": "*", "id": f"eq.{senior_record_id}", "limit": "1"}) or []
    if not senior_rows:
        raise LookupError("Target senior citizen record not found.")

    proposed_val = _normalize_field_value(field_name, req_row.get("proposed_value"))
    if field_name in ("first_name", "last_name", "dob", "address") and not proposed_val:
        raise ValueError(f"{field_name} cannot be empty.")
    if field_name == "civil_status" and proposed_val is not None:
        proposed_val = normalize_civil_status(proposed_val)

    now_iso = datetime.now(timezone.utc).isoformat()
    rest("PATCH", TABLE, params={"id": f"eq.{senior_record_id}"}, payload={
        field_name: proposed_val,
        "updated_at": now_iso,
    })

    rest("PATCH", UPDATE_REQUESTS_TABLE, params={"id": f"eq.{request_id}"}, payload={
        "status": "approved",
        "reviewed_by": actor_user_id,
        "reviewed_at": now_iso,
    })
    updated_req = {**req_row, "status": "approved", "reviewed_by": actor_user_id, "reviewed_at": now_iso}
    return serialize_update_request(updated_req, {**senior_rows[0], field_name: proposed_val})


def reject_update_request(rest, request_id: int, actor_user_id: int) -> dict[str, Any]:
    rows = rest("GET", UPDATE_REQUESTS_TABLE, params={"select": "*", "id": f"eq.{request_id}", "limit": "1"}) or []
    if not rows:
        raise LookupError("Update request not found.")
    req_row = rows[0]
    if str(req_row.get("status") or "").lower() != "pending":
        raise DuplicateRecordError("This update request has already been reviewed.")

    now_iso = datetime.now(timezone.utc).isoformat()
    rest("PATCH", UPDATE_REQUESTS_TABLE, params={"id": f"eq.{request_id}"}, payload={
        "status": "rejected",
        "reviewed_by": actor_user_id,
        "reviewed_at": now_iso,
    })
    updated_req = {**req_row, "status": "rejected", "reviewed_by": actor_user_id, "reviewed_at": now_iso}
    return serialize_update_request(updated_req)


def approve_all_update_requests_for_senior(rest, senior_record_id: int, actor_user_id: int) -> dict[str, Any]:
    """Approve all pending update requests belonging to a single senior_citizen_records row."""
    pending_rows = rest("GET", UPDATE_REQUESTS_TABLE, params={
        "select": "*",
        "senior_record_id": f"eq.{senior_record_id}",
        "status": "eq.pending",
    }) or []
    if not pending_rows:
        raise LookupError("No pending update requests found for this senior citizen.")

    senior_rows = rest("GET", TABLE, params={"select": "*", "id": f"eq.{senior_record_id}", "limit": "1"}) or []
    if not senior_rows:
        raise LookupError("Target senior citizen record not found.")

    record_patch: dict[str, Any] = {}
    for req_row in pending_rows:
        field_name = req_row.get("field_name")
        if field_name not in OSCA_UPDATABLE_FIELDS:
            raise ValueError(f"Unsupported field '{field_name}'.")
        proposed_val = _normalize_field_value(field_name, req_row.get("proposed_value"))
        if field_name in ("first_name", "last_name", "dob", "address") and not proposed_val:
            raise ValueError(f"{field_name} cannot be empty.")
        if field_name == "civil_status" and proposed_val is not None:
            proposed_val = normalize_civil_status(proposed_val)
        record_patch[field_name] = proposed_val

    now_iso = datetime.now(timezone.utc).isoformat()
    record_patch["updated_at"] = now_iso
    rest("PATCH", TABLE, params={"id": f"eq.{senior_record_id}"}, payload=record_patch)

    for req_row in pending_rows:
        rest("PATCH", UPDATE_REQUESTS_TABLE, params={"id": f"eq.{req_row['id']}"}, payload={
            "status": "approved",
            "reviewed_by": actor_user_id,
            "reviewed_at": now_iso,
        })

    return {
        "seniorRecordId": senior_record_id,
        "processedCount": len(pending_rows),
        "updatedFields": [r.get("field_name") for r in pending_rows],
    }


def reject_all_update_requests_for_senior(rest, senior_record_id: int, actor_user_id: int) -> dict[str, Any]:
    """Reject all pending update requests belonging to a single senior_citizen_records row."""
    pending_rows = rest("GET", UPDATE_REQUESTS_TABLE, params={
        "select": "*",
        "senior_record_id": f"eq.{senior_record_id}",
        "status": "eq.pending",
    }) or []
    if not pending_rows:
        raise LookupError("No pending update requests found for this senior citizen.")

    now_iso = datetime.now(timezone.utc).isoformat()
    for req_row in pending_rows:
        rest("PATCH", UPDATE_REQUESTS_TABLE, params={"id": f"eq.{req_row['id']}"}, payload={
            "status": "rejected",
            "reviewed_by": actor_user_id,
            "reviewed_at": now_iso,
        })

    return {
        "seniorRecordId": senior_record_id,
        "processedCount": len(pending_rows),
        "rejectedFields": [r.get("field_name") for r in pending_rows],
    }
