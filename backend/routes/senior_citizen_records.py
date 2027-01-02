"""OSCA Admin Senior Citizen Records management routes."""

from __future__ import annotations

import requests
from flask import Blueprint, current_app, jsonify, request

from config import Config
from services.memory_service import _supabase
from services.senior_citizen_records import (
    DuplicateRecordError,
    approve_all_update_requests_for_senior,
    approve_update_request,
    commit_senior_import,
    create_senior_record,
    find_matching_senior_records,
    link_user_to_senior_record,
    list_senior_records,
    list_update_requests,
    preview_senior_import,
    reject_all_update_requests_for_senior,
    reject_update_request,
    serialize_senior_record,
    update_senior_record,
)
from services.user_sessions import authenticated_user_from_token

senior_records_bp = Blueprint(
    "senior_records",
    __name__,
    url_prefix="/api/admin/senior-records",
)

ALLOWED_ADMIN_ROLES = {"osca admin", "super admin"}


def _require_osca_admin():
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer":
        token = ""
    profile, auth_error = authenticated_user_from_token(token, _supabase)
    if auth_error:
        message, status = auth_error
        return None, (jsonify({"message": message}), status)
    role = str(profile.get("role") or "").strip().lower()
    if role not in ALLOWED_ADMIN_ROLES:
        return None, (jsonify({"message": "Administrator access is required."}), 403)
    return profile, None


def _write_audit(actor: dict, action: str, entity_id=None, details=None):
    actor_name = " ".join(
        filter(None, [actor.get("first_name") or actor.get("firstName"), actor.get("last_name") or actor.get("lastName")])
    ) or actor.get("email")
    try:
        _supabase("POST", "audit_logs", payload={
            "actor_user_id": actor.get("id"),
            "actor_name": actor_name,
            "action": action,
            "entity_type": "senior_citizen_record",
            "entity_id": str(entity_id) if entity_id is not None else None,
            "details": details or {},
        })
    except Exception:
        current_app.logger.exception("Could not write audit log for %s", action)


@senior_records_bp.route("", methods=["GET", "POST", "OPTIONS"])
def senior_records_collection():
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = _require_osca_admin()
    if error:
        return error

    if request.method == "GET":
        try:
            records = list_senior_records(_supabase)
            return jsonify({"records": records}), 200
        except RuntimeError as exc:
            return jsonify({"message": str(exc)}), 500

    data = request.get_json(silent=True) or {}
    try:
        created = create_senior_record(_supabase, data, user_id=None)
        _write_audit(actor, "created senior citizen record", created.get("id"), {
            "first_name": created.get("first_name"),
            "last_name": created.get("last_name"),
        })
        return jsonify({
            "message": "Senior citizen record added.",
            "record": serialize_senior_record(created),
        }), 201
    except DuplicateRecordError as exc:
        return jsonify({
            "message": str(exc),
            "duplicates": [serialize_senior_record(m) for m in exc.matches],
        }), 409
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/<int:record_id>", methods=["PATCH", "OPTIONS"])
def senior_record_detail(record_id: int):
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = _require_osca_admin()
    if error:
        return error

    data = request.get_json(silent=True) or {}
    try:
        updated = update_senior_record(_supabase, record_id, data)
        audit_details = {}
        if "category" in data:
            audit_details["category"] = updated.get("category")
        if updated.get("category") == "Deceased" and updated.get("user_id") is not None:
            audit_details["account_status"] = "Inactive"
        _write_audit(actor, "updated senior citizen record", record_id, audit_details)
        if updated.get("category") == "Deceased":
            message = (
                "Senior citizen marked deceased. Linked AUREA account deactivated."
                if updated.get("user_id") is not None
                else "Senior citizen marked deceased."
            )
        else:
            message = "Senior citizen record updated."
        linked_user = (
            {"status": "Inactive"}
            if updated.get("category") == "Deceased" and updated.get("user_id") is not None
            else None
        )
        return jsonify({
            "message": message,
            "record": serialize_senior_record(updated, linked_user),
        }), 200
    except LookupError as exc:
        return jsonify({"message": str(exc)}), 404
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/<int:record_id>/birth-certificate", methods=["GET", "OPTIONS"])
def senior_record_birth_certificate(record_id: int):
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = _require_osca_admin()
    if error:
        return error

    try:
        records = _supabase("GET", "senior_citizen_records", params={
            "select": "id,user_id",
            "id": f"eq.{record_id}",
            "limit": "1",
        }) or []
        if not records:
            return jsonify({"message": "Senior citizen record not found."}), 404
        user_id = records[0].get("user_id")
        if user_id is None:
            return jsonify({"message": "This senior citizen record has no linked account or birth certificate."}), 404

        users = _supabase("GET", "users", params={
            "select": "birth_certificate",
            "id": f"eq.{user_id}",
            "limit": "1",
        }) or []
        storage_path = users[0].get("birth_certificate") if users else None
        if not storage_path:
            return jsonify({"message": "No birth certificate is available for this senior citizen."}), 404
        if str(storage_path).startswith(("http://", "https://")):
            return jsonify({"url": storage_path}), 200

        response = requests.post(
            f"{Config.SUPABASE_URL}/storage/v1/object/sign/{Config.SUPABASE_DOCUMENTS_BUCKET}/{str(storage_path).lstrip('/')}",
            headers={
                "apikey": Config.SUPABASE_SERVICE_ROLE_KEY,
                "Authorization": f"Bearer {Config.SUPABASE_SERVICE_ROLE_KEY}",
                "Content-Type": "application/json",
            },
            json={"expiresIn": 900},
            timeout=15,
        )
        if not response.ok:
            current_app.logger.error("Could not sign birth certificate for senior record %s: %s", record_id, response.status_code)
            return jsonify({"message": "Could not open the birth certificate right now."}), 502
        signed_path = response.json().get("signedURL") or response.json().get("signedUrl")
        if not signed_path:
            return jsonify({"message": "Storage returned no signed birth certificate link."}), 502
        if signed_path.startswith("/object/"):
            signed_path = "/storage/v1" + signed_path
        url = signed_path if signed_path.startswith(("http://", "https://")) else f"{Config.SUPABASE_URL}{signed_path if signed_path.startswith('/') else '/' + signed_path}"
        return jsonify({"url": url}), 200
    except requests.RequestException:
        current_app.logger.exception("Could not reach storage for birth certificate of senior record %s", record_id)
        return jsonify({"message": "Could not reach document storage. Please try again."}), 502
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/check-duplicate", methods=["POST", "OPTIONS"])
def check_duplicate_senior_record():
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = _require_osca_admin()
    if error:
        return error

    data = request.get_json(silent=True) or {}
    first_name = data.get("firstName") if "firstName" in data else data.get("first_name")
    middle_name = data.get("middleName") if "middleName" in data else data.get("middle_name")
    last_name = data.get("lastName") if "lastName" in data else data.get("last_name")
    dob = data.get("dob") if "dob" in data else data.get("birthday")

    try:
        matches = find_matching_senior_records(_supabase, first_name, middle_name, last_name, dob)
        return jsonify({
            "duplicate": len(matches) > 0,
            "matchCount": len(matches),
            "matches": [serialize_senior_record(m) for m in matches],
        }), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/import/preview", methods=["POST", "OPTIONS"])
def preview_import_senior_records():
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = _require_osca_admin()
    if error:
        return error

    uploaded = request.files.get("file")
    if not uploaded or not uploaded.filename:
        return jsonify({"message": "Choose a .csv or .xlsx file to import."}), 400

    lower = uploaded.filename.lower()
    if not (lower.endswith(".csv") or lower.endswith(".xlsx")):
        return jsonify({"message": "Only .csv and .xlsx files are supported."}), 400

    content = uploaded.read(10 * 1024 * 1024 + 1)
    if len(content) > 10 * 1024 * 1024:
        return jsonify({"message": "The uploaded file must be 10 MB or smaller."}), 413

    try:
        preview = preview_senior_import(_supabase, uploaded.filename, content)
        return jsonify(preview), 200
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except Exception:
        current_app.logger.exception("Senior citizen import preview failed")
        return jsonify({"message": "Could not read the uploaded file. Check the format and try again."}), 400


@senior_records_bp.route("/import", methods=["POST", "OPTIONS"])
def import_senior_records():
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = _require_osca_admin()
    if error:
        return error

    if request.files.get("file"):
        uploaded = request.files["file"]
        content = uploaded.read(10 * 1024 * 1024 + 1)
        if len(content) > 10 * 1024 * 1024:
            return jsonify({"message": "The uploaded file must be 10 MB or smaller."}), 413
        try:
            preview = preview_senior_import(_supabase, uploaded.filename or "", content)
            rows = [row for row in preview["records"] if row.get("status") == "valid"]
            if not rows:
                return jsonify({
                    "imported": 0,
                    "skippedDuplicates": preview["summary"]["duplicate"],
                    "skippedInvalid": preview["summary"]["invalid"],
                    "skipped": preview["summary"]["duplicate"] + preview["summary"]["invalid"],
                    "errors": [
                        {"row": r["rowNumber"], "status": r["status"], "message": "; ".join(r.get("issues") or [])}
                        for r in preview["records"] if r.get("status") != "valid"
                    ],
                    "message": "No new valid records to import.",
                }), 200
        except ValueError as exc:
            return jsonify({"message": str(exc)}), 400
    else:
        data = request.get_json(silent=True) or {}
        rows = data.get("records") or []

    try:
        result = commit_senior_import(_supabase, rows)
        _write_audit(actor, "imported senior citizen records", None, {
            "imported": result["imported"],
            "skipped_duplicates": result["skippedDuplicates"],
            "skipped_invalid": result["skippedInvalid"],
        })
        return jsonify(result), 200
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/<int:record_id>/link-user", methods=["POST", "OPTIONS"])
def link_senior_record_to_user(record_id: int):
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = _require_osca_admin()
    if error:
        return error

    data = request.get_json(silent=True) or {}
    raw_user_id = data.get("userId") if "userId" in data else data.get("user_id")
    try:
        user_id = int(raw_user_id)
    except (TypeError, ValueError):
        return jsonify({"message": "A valid userId is required."}), 400

    try:
        updated = link_user_to_senior_record(_supabase, record_id, user_id)
        _write_audit(actor, "linked senior citizen record to user account", record_id, {"user_id": user_id})
        return jsonify({
            "message": "Senior citizen record linked to user account.",
            "record": serialize_senior_record(updated),
        }), 200
    except LookupError as exc:
        return jsonify({"message": str(exc)}), 404
    except DuplicateRecordError as exc:
        return jsonify({"message": str(exc)}), 409
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/update-requests", methods=["GET", "OPTIONS"])
def senior_record_update_requests():
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = _require_osca_admin()
    if error:
        return error

    status_filter = request.args.get("status")
    try:
        requests_list = list_update_requests(_supabase, status_filter=status_filter)
        return jsonify({"requests": requests_list}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/update-requests/<int:request_id>/approve", methods=["POST", "OPTIONS"])
def approve_senior_record_update_request(request_id: int):
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = _require_osca_admin()
    if error:
        return error

    try:
        updated = approve_update_request(_supabase, request_id, int(actor["id"]))
        _write_audit(actor, "approved senior record update request", updated.get("seniorRecordId"), {
            "request_id": request_id,
            "field_name": updated.get("fieldName"),
            "proposed_value": updated.get("proposedValue"),
        })
        return jsonify({
            "message": "Update request approved and OSCA record updated.",
            "request": updated,
        }), 200
    except LookupError as exc:
        return jsonify({"message": str(exc)}), 404
    except DuplicateRecordError as exc:
        return jsonify({"message": str(exc)}), 409
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/update-requests/<int:request_id>/reject", methods=["POST", "OPTIONS"])
def reject_senior_record_update_request(request_id: int):
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = _require_osca_admin()
    if error:
        return error

    try:
        updated = reject_update_request(_supabase, request_id, int(actor["id"]))
        _write_audit(actor, "rejected senior record update request", updated.get("seniorRecordId"), {
            "request_id": request_id,
            "field_name": updated.get("fieldName"),
        })
        return jsonify({
            "message": "Update request rejected. Original OSCA information preserved.",
            "request": updated,
        }), 200
    except LookupError as exc:
        return jsonify({"message": str(exc)}), 404
    except DuplicateRecordError as exc:
        return jsonify({"message": str(exc)}), 409
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/<int:record_id>/update-requests/approve-all", methods=["POST", "OPTIONS"])
def approve_all_senior_record_update_requests(record_id: int):
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = _require_osca_admin()
    if error:
        return error

    try:
        result = approve_all_update_requests_for_senior(_supabase, record_id, int(actor["id"]))
        _write_audit(actor, "approved all senior record update requests", record_id, result)
        return jsonify({
            "message": f"Approved {result['processedCount']} pending change(s) and updated the OSCA record.",
            **result,
        }), 200
    except LookupError as exc:
        return jsonify({"message": str(exc)}), 404
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@senior_records_bp.route("/<int:record_id>/update-requests/reject-all", methods=["POST", "OPTIONS"])
def reject_all_senior_record_update_requests(record_id: int):
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = _require_osca_admin()
    if error:
        return error

    try:
        result = reject_all_update_requests_for_senior(_supabase, record_id, int(actor["id"]))
        _write_audit(actor, "rejected all senior record update requests", record_id, result)
        return jsonify({
            "message": f"Rejected {result['processedCount']} pending change(s). Original OSCA information preserved.",
            **result,
        }), 200
    except LookupError as exc:
        return jsonify({"message": str(exc)}), 404
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500
