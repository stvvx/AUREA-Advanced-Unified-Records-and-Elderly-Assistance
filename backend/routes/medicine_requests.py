"""Resident submissions and OSCA review for medicine assistance requests."""

import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from uuid import UUID

from flask import Blueprint, jsonify, request

from services.memory_service import _supabase
from services.user_sessions import authenticated_user_from_token

medicine_requests_bp = Blueprint(
    "medicine_requests",
    __name__,
    url_prefix="/api/medicine-requests",
)

REQUEST_TABLE = "medicine_assistance_requests"
RESIDENT_ROLES = {"user", "senior", "senior citizen"}
ADMIN_ROLES = {"osca admin", "super admin"}
REQUEST_KEY_PATTERN = re.compile(r"^[A-Za-z0-9_-]{12,80}$")


def _session():
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer":
        token = ""
    profile, auth_error = authenticated_user_from_token(token, _supabase)
    if auth_error:
        message, status = auth_error
        return None, (jsonify({"success": False, "message": message}), status)
    return profile, None


def _required_text(data, field, label, maximum):
    value = data.get(field)
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > maximum:
        raise ValueError(f"{label} is required and must be no longer than {maximum} characters.")
    return value.strip()


def _amount(data):
    raw_amount = data.get("amount")
    if raw_amount in (None, ""):
        return None
    try:
        amount = Decimal(str(raw_amount).strip())
    except (InvalidOperation, ValueError):
        raise ValueError("Enter a valid non-negative amount.") from None
    if not amount.is_finite() or amount < 0 or amount > Decimal("9999999999.99"):
        raise ValueError("Enter a valid non-negative amount.")
    try:
        rounded = amount.quantize(Decimal("0.01"))
    except InvalidOperation:
        raise ValueError("Enter a valid non-negative amount.") from None
    if rounded != amount:
        raise ValueError("Enter an amount with no more than two decimal places.")
    return str(rounded)


def _require_role(profile, allowed_roles, message):
    role = str(profile.get("role") or "user").strip().lower()
    if role not in allowed_roles:
        return jsonify({"success": False, "message": message}), 403
    return None


@medicine_requests_bp.route("", methods=["POST", "OPTIONS"])
def submit_medicine_request():
    if request.method == "OPTIONS":
        return ("", 204)
    profile, error = _session()
    if error:
        return error
    role_error = _require_role(profile, RESIDENT_ROLES, "Resident account access is required.")
    if role_error:
        return role_error

    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Application details are invalid."}), 400
    try:
        request_key = _required_text(data, "requestKey", "Request key", 80)
        if not REQUEST_KEY_PATTERN.fullmatch(request_key):
            raise ValueError("This application could not be saved safely. Please submit it again.")
        benefit_id = data.get("benefitId") or "medicine"
        if benefit_id != "medicine":
            raise ValueError("This application is only available for medicine assistance.")
        benefit = "Medicine Assistance"
        applicant_name = _required_text(data, "applicantName", "Applicant name", 160)
        contact_number = _required_text(data, "contactNumber", "Contact number", 40)
        notes = data.get("notes", "")
        if not isinstance(notes, str) or len(notes) > 2000:
            raise ValueError("Additional details must be no longer than 2000 characters.")
        amount = _amount(data)
    except ValueError as exc:
        return jsonify({"success": False, "message": str(exc)}), 400

    user_id = int(profile["id"])
    try:
        existing = _supabase("GET", REQUEST_TABLE, params={
            "user_id": f"eq.{user_id}",
            "request_key": f"eq.{request_key}",
            "select": "*",
            "limit": "1",
        }) or []
        if existing:
            return jsonify({"success": True, "request": existing[0]}), 200

        created = _supabase("POST", REQUEST_TABLE, params={"select": "*"}, payload={
            "user_id": user_id,
            "request_key": request_key,
            "benefit_id": benefit_id,
            "benefit": benefit,
            "applicant_name": applicant_name,
            "contact_number": contact_number,
            "amount": amount,
            "notes": notes.strip(),
        }) or []
        if isinstance(created, dict):
            created = [created]
        if not created:
            raise RuntimeError("The database did not confirm the saved medicine request.")
        return jsonify({"success": True, "request": created[0]}), 201
    except RuntimeError:
        return jsonify({"success": False, "message": "Could not save this application. Please try again."}), 503


@medicine_requests_bp.route("/user/<int:user_id>", methods=["GET", "OPTIONS"])
def list_user_medicine_requests(user_id):
    if request.method == "OPTIONS":
        return ("", 204)
    profile, error = _session()
    if error:
        return error
    if int(profile.get("id") or 0) != user_id:
        return jsonify({"success": False, "message": "You can only view your own applications."}), 403
    try:
        rows = _supabase("GET", REQUEST_TABLE, params={
            "user_id": f"eq.{user_id}",
            "select": "id,benefit_id,benefit,applicant_name,contact_number,amount,notes,status,review_note,created_at,updated_at",
            "order": "created_at.desc",
            "limit": "100",
        }) or []
        return jsonify({"success": True, "requests": rows}), 200
    except RuntimeError:
        return jsonify({"success": False, "message": "Could not load your applications. Please try again."}), 503


@medicine_requests_bp.route("/admin", methods=["GET", "OPTIONS"])
def list_medicine_requests_for_review():
    if request.method == "OPTIONS":
        return ("", 204)
    profile, error = _session()
    if error:
        return error
    role_error = _require_role(profile, ADMIN_ROLES, "Administrator access is required.")
    if role_error:
        return role_error
    try:
        rows = []
        while True:
            page = _supabase("GET", REQUEST_TABLE, params={
                "select": "*",
                "order": "created_at.desc",
                "limit": "100",
                "offset": str(len(rows)),
            }) or []
            rows.extend(page)
            if len(page) < 100:
                break

        user_ids = sorted({str(row.get("user_id")) for row in rows if row.get("user_id") is not None})
        users = _supabase("GET", "users", params={
            "id": f"in.({','.join(user_ids)})",
            "select": "id,first_name,middle_name,last_name,contact,address",
        }) or [] if user_ids else []
        users_by_id = {str(user.get("id")): user for user in users}
        for row in rows:
            user = users_by_id.get(str(row.get("user_id")), {})
            row["resident"] = {
                "firstName": user.get("first_name") or "",
                "middleName": user.get("middle_name") or "",
                "lastName": user.get("last_name") or "",
                "contact": user.get("contact") or "",
                "address": user.get("address") or "",
            }
        return jsonify({"success": True, "requests": rows}), 200
    except RuntimeError:
        return jsonify({"success": False, "message": "Could not load medicine applications. Please try again."}), 503


@medicine_requests_bp.route("/admin/<request_id>", methods=["PATCH", "OPTIONS"])
def update_medicine_request(request_id):
    if request.method == "OPTIONS":
        return ("", 204)
    profile, error = _session()
    if error:
        return error
    role_error = _require_role(profile, ADMIN_ROLES, "Administrator access is required.")
    if role_error:
        return role_error

    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Review details are invalid."}), 400
    status = data.get("status")
    review_note = data.get("reviewNote", "")
    if not isinstance(status, str) or status not in {"Approved", "Rejected", "Fulfilled"}:
        return jsonify({"success": False, "message": "Choose Approved, Rejected, or Fulfilled."}), 400
    if not isinstance(review_note, str) or len(review_note) > 2000:
        return jsonify({"success": False, "message": "Review notes must be no longer than 2000 characters."}), 400

    try:
        request_id = str(UUID(request_id))
    except (TypeError, ValueError):
        return jsonify({"success": False, "message": "Medicine request not found."}), 404

    try:
        current_rows = _supabase("GET", REQUEST_TABLE, params={
            "id": f"eq.{request_id}",
            "select": "id,status",
            "limit": "1",
        }) or []
        if not current_rows:
            return jsonify({"success": False, "message": "Medicine request not found."}), 404
        current_status = current_rows[0].get("status")
        allowed_transitions = {
            "Pending": {"Approved", "Rejected"},
            "Approved": {"Fulfilled"},
        }
        if status not in allowed_transitions.get(current_status, set()):
            return jsonify({"success": False, "message": f"This request cannot be changed from {current_status} to {status}."}), 409

        _supabase("PATCH", REQUEST_TABLE, params={
            "id": f"eq.{request_id}",
            "status": f"eq.{current_status}",
        }, payload={
            "status": status,
            "review_note": review_note.strip() or None,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })
        updated_rows = _supabase("GET", REQUEST_TABLE, params={
            "id": f"eq.{request_id}",
            "select": "*",
            "limit": "1",
        }) or []
        if not updated_rows:
            raise RuntimeError("The database did not return the updated medicine request.")
        if updated_rows[0].get("status") != status:
            return jsonify({
                "success": False,
                "message": "Another administrator updated this request. Refresh the list and try again.",
            }), 409
        return jsonify({"success": True, "request": updated_rows[0]}), 200
    except RuntimeError:
        return jsonify({"success": False, "message": "Could not update this medicine request. Please try again."}), 503
