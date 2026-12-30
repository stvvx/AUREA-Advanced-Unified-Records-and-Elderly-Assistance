import base64
import hashlib
import hmac
import json
import secrets
import ipaddress
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from decimal import Decimal, InvalidOperation
import mimetypes
import os
import time
from urllib.parse import urlencode
from datetime import datetime, timedelta, timezone
from pathlib import Path

import re
import requests
from dotenv import load_dotenv
from services.birthday_benefit_table import renamed_birthday_benefit_path
from services.email_notifications import ACTIVITY_LABELS, PROFILE_CHECKLIST, is_expo_push_token, notify_activity, notify_announcement_push, notify_emergency_push, notify_profile, notify_user, send_sms_to_phone, _normalize_ph_phone
from flask import Flask, jsonify, request, send_file
from itsdangerous import URLSafeTimedSerializer, BadSignature
from services.registration_id import scan_registration_id
from services.address_interpreter import interpret_delivery_address
from services.text_moderation import mask_bad_words
from werkzeug.security import check_password_hash, generate_password_hash

import face_verifier
import assistant_service
from routes import register_lolo_routes
from services.senior_categories import SENIOR_CATEGORIES, SENIOR_ILLNESSES
from services.senior_citizen_records import handle_registration_record_linking, queue_profile_update_requests
from services.senior_profiles import with_senior_fields, income_source_patch
from services import checkup_appointments, emergency_reports, financial_assistance, osca_transfer_applications, philhealth_applications, philhealth_pmrf_pdf, physical_ids, purchase_booklet_applications
from services.senior_eligibility import senior_service_eligibility_message
from services.service_records import fetch_all as fetch_service_rows, service_records
from services.psa_population import get_population
from uuid import UUID


_BLOCKCHAIN_PRIVATE_FIELD_PARTS = ("attachment", "signature", "thumbmark", "uploaded_file", "document_url")
_BLOCKCHAIN_PRIVATE_FIELDS = {"user_id", "attachments", "attachment", "signature", "applicant_signature", "digital_signature", "thumbmark", "file", "files", "documents"}
_BLOCKCHAIN_WORKFLOW_FIELDS = {"status", "benefit_status", "validation_status", "review_note", "updated_at", "updated_by", "validated_by", "date_validated", "date_released", "findings_concerns_recommendations"}


def blockchain_hash_payload(value):
    """Strip private file/signature references and mutable review state recursively."""
    if isinstance(value, dict):
        clean = {}
        for key, item in value.items():
            normalized = str(key).strip().lower()
            if normalized in _BLOCKCHAIN_PRIVATE_FIELDS or normalized in _BLOCKCHAIN_WORKFLOW_FIELDS:
                continue
            if normalized.endswith("_url") or any(part in normalized for part in _BLOCKCHAIN_PRIVATE_FIELD_PARTS):
                continue
            clean[str(key)] = blockchain_hash_payload(item)
        return clean
    if isinstance(value, list):
        return [blockchain_hash_payload(item) for item in value]
    return value


def blockchain_record_digest(web3, row, salt):
    canonical = json.dumps(
        blockchain_hash_payload(row), sort_keys=True, separators=(",", ":"),
        ensure_ascii=False, default=str,
    ).encode("utf-8")
    return web3.keccak(salt + canonical)


# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

SUPABASE_URL = (
    os.environ.get("SUPABASE_URL")
    or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
    or ""
).strip().rstrip("/")

SUPABASE_SERVICE_ROLE_KEY = (
    os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or ""
).strip()

SUPABASE_USERS_TABLE = (
    os.environ.get("SUPABASE_USERS_TABLE", "users").strip()
    or "users"
)

PORT = int(os.environ.get("PORT", "5000"))

FACE_VERIFICATION_EXEMPT_ROLES = {
    "osca admin",

    "med admin",
    "health center",
    "super admin",
}


def _load_test_face_verification_bypass_emails(environ=None):
    environ = os.environ if environ is None else environ
    enabled = str(environ.get("AUREA_ENABLE_TEST_FACE_BYPASS", "")).strip().lower()
    if enabled in {"", "0", "false"}:
        return frozenset()
    if enabled not in {"1", "true"}:
        raise RuntimeError("AUREA_ENABLE_TEST_FACE_BYPASS must be true or false.")

    environment = (
        environ.get("AUREA_ENV") or environ.get("NODE_ENV") or "production"
    ).strip().lower()
    if environment not in {"development", "test", "staging"}:
        raise RuntimeError("Test face verification bypass is only allowed in development, test, or staging.")

    emails = frozenset(
        email.strip().lower()
        for email in str(environ.get("AUREA_TEST_FACE_BYPASS_EMAILS", "")).split(",")
        if email.strip()
    )
    if not emails:
        raise RuntimeError("Configure AUREA_TEST_FACE_BYPASS_EMAILS when the test bypass is enabled.")
    return emails


TEST_FACE_VERIFICATION_BYPASS_EMAILS = _load_test_face_verification_bypass_emails()

_table_ready = False

app = Flask(__name__)
_announcement_push_executor = ThreadPoolExecutor(
    max_workers=2,
    thread_name_prefix="announcement-push",
)
registration_id_signer = URLSafeTimedSerializer(
    os.environ.get("SECRET_KEY") or SUPABASE_SERVICE_ROLE_KEY or secrets.token_hex(32),
    salt="registration-id-scan",
)


def registered_senior_id(id_number):
    return bool(supabase_rest("GET", "seniors", params={
        "osca_id_number": f"eq.{id_number}", "select": "id", "limit": "1",
    }))


@app.route("/api/auth/scan-senior-id", methods=["POST"])
def scan_senior_id():
    data = request.get_json(silent=True) or {}
    try:
        details = scan_registration_id(data.get("image"), data.get("mimeType", "image/jpeg"))
        try:
            already_registered = registered_senior_id(details["idNumber"])
        except Exception:
            return jsonify({"message": "Your ID was read, but account records could not be checked. Please try again shortly."}), 503
        if already_registered:
            return jsonify({"message": "This senior citizen ID is already linked to an account. Please log in or contact OSCA."}), 409
        return jsonify({"details": details, "scanToken": registration_id_signer.dumps(details)}), 200
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503
    except Exception:
        app.logger.exception("Registration ID scanning failed")
        return jsonify({"message": "Could not read your ID photo. Please try again with a clearer image."}), 503



def requires_face_verification(role: str | None) -> bool:
    return (role or "user").strip().lower() not in FACE_VERIFICATION_EXEMPT_ROLES


# ---------------------------------------------------------------------------
# Supabase REST Helpers
# ---------------------------------------------------------------------------

def _rest_headers(*, prefer_return: bool = False) -> dict:
    """
    Headers for Supabase REST API.

    IMPORTANT:
    The new Supabase sb_secret_... key is used as the API key.
    Do NOT send it as:
        Authorization: Bearer sb_secret_...
    because that causes:
        JWT could not be decoded
    """

    headers = {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Content-Type": "application/json",
    }

    if prefer_return:
        headers["Prefer"] = "return=representation"

    return headers


def normalize_address(data: dict) -> str:
    """Normalize registration/profile address from either a flat string or structured parts."""
    if isinstance(data.get("address"), str) and data["address"].strip():
        return data["address"].strip()

    parts = []

    house_no = str(data.get("houseNo", "") or "").strip()
    street = str(data.get("street", "") or "").strip()
    subdivision = str(data.get("subdivision", "") or "").strip()
    barangay = str(data.get("barangay", "") or "").strip()

    if house_no:
        parts.append(house_no)
    if street:
        parts.append(street)
    if subdivision:
        parts.append(subdivision)
    if barangay:
        parts.append(f"Brgy. {barangay}")
    if not parts:
        parts.append("Pateros")
    else:
        parts.append("Pateros")

    return ", ".join(parts)


def address_profile_fields(data: dict) -> dict:
    payload = {}
    if "addressSpecification" in data:
        specification = data["addressSpecification"]
        if specification is not None and not isinstance(specification, str):
            raise ValueError("Address specification must be text.")
        specification = (specification or "").strip()
        if len(specification) > 500:
            raise ValueError("Address specification must be 500 characters or fewer.")
        payload["address_specification"] = specification or None
    return payload


def supabase_rest(
    method: str,
    table: str,
    *,
    params=None,
    payload=None,
    prefer_return=None,
):
    """
    Execute a request against the Supabase PostgREST API.
    """

    if not SUPABASE_URL:
        raise RuntimeError(
            "SUPABASE_URL is missing from backend/.env"
        )

    if not SUPABASE_SERVICE_ROLE_KEY:
        raise RuntimeError(
            "SUPABASE_SERVICE_ROLE_KEY is missing from backend/.env"
        )

    url = f"{SUPABASE_URL}/rest/v1/{table}"

    try:
        if prefer_return is None:
            prefer_return = (
                method.upper() == "POST"
                or (
                    table in ACTIVITY_LABELS
                    and method.upper() in {"PATCH", "DELETE"}
                    and bool(os.environ.get("SMTP_HOST", "").strip())
                )
            )
        response = requests.request(
            method.upper(),
            url,
            headers=_rest_headers(prefer_return=prefer_return),
            params=params,
            json=payload,
            timeout=15,
        )

    except requests.RequestException as exc:
        raise RuntimeError(
            f"Cannot reach Supabase: {exc}"
        ) from exc

    if not response.ok:
        renamed_path = renamed_birthday_benefit_path(table, response)
        if renamed_path:
            return supabase_rest(
                method,
                renamed_path,
                params=params,
                payload=payload,
                prefer_return=prefer_return,
            )
        try:
            body = response.json()

            detail = (
                body.get("message")
                or body.get("hint")
                or body.get("details")
                or str(body)
            )

        except ValueError:
            detail = response.text

        raise RuntimeError(
            f"Supabase REST error ({response.status_code}): {detail}"
        )

    if response.content:
        try:
            rows = response.json()
            if method.upper() == "GET" and table == SUPABASE_USERS_TABLE:
                return with_senior_fields(rows, supabase_rest)
            owner_id = payload.get("user_id") if method.upper() == "POST" and isinstance(payload, dict) else None
            notify_activity(method.upper(), table, rows, owner_id=owner_id,
                            changes=payload if isinstance(payload, dict) else None)
            return rows
        except ValueError:
            return []

    return []


# ---------------------------------------------------------------------------
# Check Users Table
# ---------------------------------------------------------------------------

def ensure_users_table() -> None:
    """
    Check whether the users table exists.

    The table is created manually in Supabase SQL Editor.
    Flask does not attempt to use the Supabase Management API.
    """

    global _table_ready

    if _table_ready:
        return

    try:
        supabase_rest(
            "GET",
            SUPABASE_USERS_TABLE,
            params={
                "select": "id",
                "limit": "1",
            },
        )

        _table_ready = True

        print(
            f"[AUREA] Table '{SUPABASE_USERS_TABLE}' is ready."
        )

    except RuntimeError as exc:
        raise RuntimeError(
            f"Cannot access table '{SUPABASE_USERS_TABLE}'. "
            f"Make sure you created it in Supabase SQL Editor. "
            f"Details: {exc}"
        ) from exc


# ---------------------------------------------------------------------------
# CORS
# ---------------------------------------------------------------------------

@app.after_request
def add_cors(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = (
        "Content-Type, Authorization, X-Requested-With"
    )
    response.headers["Access-Control-Allow-Methods"] = (
        "GET, POST, PUT, PATCH, DELETE, OPTIONS"
    )
    response.headers["Access-Control-Max-Age"] = "86400"
    if request.path.startswith(("/api/physical-id", "/api/philhealth", "/api/purchase-booklet", "/api/osca-transfer", "/api/checkup-appointments", "/api/emergency-reports", "/api/financial-assistance")):
        response.headers["Cache-Control"] = "no-store"

    return response


# ---------------------------------------------------------------------------
# Health Check
# ---------------------------------------------------------------------------

@app.route("/api/health", methods=["GET"])
def health():

    try:
        ensure_users_table()

        gemini_configured = bool(
            os.environ.get("GEMINI_API_KEY", "").strip()
            and os.environ.get("GEMINI_API_KEY", "").strip() != "your_gemini_api_key_here"
        )

        return jsonify({
            "status": "ok",
            "supabaseConfigured": True,
            "tableReady": True,
            "lolo": {
                "status": "ok",
                "geminiConfigured": gemini_configured,
                "mode": "gemini" if gemini_configured else "knowledge_engine",
            },
        })

    except RuntimeError as exc:

        return jsonify({
            "status": "error",
            "supabaseConfigured": bool(
                SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
            ),
            "tableReady": False,
            "message": str(exc),
        }), 500


# ---------------------------------------------------------------------------
# Register
# ---------------------------------------------------------------------------

@app.route("/api/auth/register", methods=["POST", "OPTIONS"])
def register():

    if request.method == "OPTIONS":
        return ("", 204)

    data = request.get_json(silent=True) or {}

    scanned_id = None
    if data.get("hasExistingSeniorId"):
        try:
            scanned_id = registration_id_signer.loads(data.get("seniorIdScanToken", ""), max_age=7200)
        except BadSignature:
            return jsonify({"message": "Please scan your senior citizen ID again before registering."}), 400
        try:
            if registered_senior_id(scanned_id["idNumber"]):
                return jsonify({"message": "This ID is already linked to an account. Please log in or contact OSCA."}), 409
        except Exception:
            return jsonify({"message": "Unable to check existing ID records. Please try again."}), 503

    address = normalize_address(data)

    required = [
        "firstName",
        "lastName",
        "dob",
        "contact",
        "email",
        "password",
    ]

    missing = [
        field
        for field in required
        if not str(data.get(field, "")).strip()
    ]

    if missing:
        return jsonify({
            "message": (
                "Missing required fields: "
                + ", ".join(missing)
            )
        }), 400

    if not address or address == "Pateros":
        return jsonify({
            "message": "Address information is required."
        }), 400

    email = str(data["email"]).strip().lower()
    password = str(data["password"])

    if len(password) < 8:
        return jsonify({
            "message": "Password must be at least 8 characters."
        }), 400

    try:

        # Check users table
        ensure_users_table()

        # Check if email already exists
        existing = supabase_rest(
            "GET",
            SUPABASE_USERS_TABLE,
            params={
                "select": "id",
                "email": f"eq.{email}",
                "limit": "1",
            },
        )

        if existing:
            return jsonify({
                "message": "Email is already registered."
            }), 409

        # Create user
        created = supabase_rest(
            "POST",
            SUPABASE_USERS_TABLE,
            payload={
                "first_name": (
                    str(data["firstName"]).strip()
                ),

                "middle_name": (
                    str(data.get("middleName", "")).strip()
                    or None
                ),

                "last_name": (
                    str(data["lastName"]).strip()
                ),

                "dob": (
                    str(data["dob"]).strip()
                ),

                "contact": (
                    str(data["contact"]).strip()
                ),

                "address": address,

                "gender": (
                    str(data.get("gender", "")).strip()
                    or None
                ),

                "civil_status": (
                    str(data.get("civilStatus", "")).strip()
                    or None
                ),

                "email": email,

                "password_hash": (
                    generate_password_hash(password)
                ),

                "created_at": (
                    datetime.utcnow().isoformat()
                ),
            },
        )

    except RuntimeError as exc:

        return jsonify({
            "message": str(exc)
        }), 500

    user = created[0] if created else {}
    if scanned_id and user.get("id"):
        try:
            profiles = supabase_rest("GET", "seniors", params={"user_id": f"eq.{user['id']}", "select": "id", "limit": "1"})
            if not profiles:
                raise RuntimeError("No linked senior profile")
            supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user['id']}"},
                          payload={"osca_id_number": scanned_id["idNumber"]})
        except Exception:
            # Undo this newly created account so registration can be retried safely.
            supabase_rest("DELETE", SUPABASE_USERS_TABLE, params={"id": f"eq.{user['id']}"})
            return jsonify({"message": "Could not attach your existing ID. Please contact OSCA or try again."}), 503

    linking_result = {"status": "skipped"}
    if user.get("id"):
        try:
            linking_result = handle_registration_record_linking(
                supabase_rest,
                user,
                request_data=data,
                write_audit=write_audit_log,
                logger=app.logger,
            )
        except Exception:
            app.logger.exception("Senior citizen record linking failed during registration for user %s", user.get("id"))
            supabase_rest("DELETE", SUPABASE_USERS_TABLE, params={"id": f"eq.{user['id']}"})
            return jsonify({"message": "Could not link your senior citizen record. Please try again or contact OSCA."}), 503

    notify_user(user.get("id"), "Welcome po sa AUREA!",
                "Ready na ang AUREA account mo. Narito ang checklist para makapagsimula sa mga serbisyo ng Pateros.",
                email=user.get("email"), requirements=PROFILE_CHECKLIST)
    return jsonify({
        "message": "Account created successfully.",
        "userId": user.get("id"),
        "recordLinkStatus": linking_result.get("status"),
        "faceEnrollmentToken": issue_face_enrollment_challenge(user["id"]),
    }), 201


# Session lifecycle. A users row stores the one current session for that account.
def client_ip_address():
    value = request.remote_addr or ""
    if os.environ.get("TRUST_PROXY_HEADERS", "false").lower() == "true":
        value = (request.headers.get("X-Forwarded-For") or value).split(",")[0].strip()
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        return None


def issue_face_enrollment_challenge(user_id):
    token = secrets.token_urlsafe(32)
    expires = datetime.now(timezone.utc) + timedelta(minutes=10)
    supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"id": f"eq.{user_id}"}, payload={
        "face_enrollment_token": token,
        "face_enrollment_expires_at": expires.isoformat(),
    })
    return token


def issue_user_session(user):
    token = secrets.token_urlsafe(48)
    expires = datetime.now(timezone.utc) + timedelta(days=7)
    supabase_rest("POST", "user_sessions", payload={
        "user_id": user["id"], "token": token,
        "token_expires_at": expires.isoformat(), "ip_address": client_ip_address(),
    })
    role = (user.get("role") or "user").strip().lower()
    notify_user(user["id"], "May bagong sign-in sa AUREA",
                "Hi po! May bagong sign-in sa AUREA account mo. Kung hindi ikaw ito, makipag-ugnayan sa AUREA support.",
                email=user.get("email"),
                requirements=PROFILE_CHECKLIST if role in {"user", "senior", "senior citizen"} else ())
    return {**_serialize_user(user), "token": token, "tokenExpiresAt": expires.isoformat()}


def bearer_session_token():
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    return token.strip() if scheme.lower() == "bearer" else ""


@app.route("/api/auth/session", methods=["GET"])
def current_session():
    token = bearer_session_token()
    if len(token) < 32 or len(token) > 256:
        return jsonify({"message": "Please log in again."}), 401
    sessions = supabase_rest("GET", "user_sessions", params={
        "token": f"eq.{token}", "select": "user_id,token_expires_at", "limit": "1",
    })
    if sessions:
        rows = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
            "id": f"eq.{sessions[0].get('user_id')}", "select": "*", "limit": "1",
        })
        expires_value = sessions[0].get("token_expires_at")
    else:
        # Accept sessions issued before the multi-device session migration.
        rows = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
            "token": f"eq.{token}", "select": "*", "limit": "1",
        })
        expires_value = rows[0].get("token_expires_at") if rows else None
    if not rows:
        return jsonify({"message": "Your session has ended. Please log in again."}), 401
    account_status = str(rows[0].get("status") or "Active").strip().lower()
    if account_status != "active":
        # Revoke the bearer token so an already signed-in inactive account loses access too.
        supabase_rest("DELETE", "user_sessions", params={"token": f"eq.{token}"})
        supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"token": f"eq.{token}"}, payload={
            "token": None, "token_expires_at": None,
        })
        message = "Your account is inactive. Please contact an administrator to reactivate it."
        if account_status == "suspended":
            message = "Your account is suspended. Please contact an administrator."
        return jsonify({"message": message}), 401
    try:
        expires = datetime.fromisoformat(str(expires_value or "").replace("Z", "+00:00"))
        if expires <= datetime.now(timezone.utc):
            raise ValueError()
    except (ValueError, TypeError):
        return jsonify({"message": "Your session has expired. Please log in again."}), 401
    return jsonify({"user": _serialize_user(rows[0])}), 200


def require_own_user_session(user_id):
    session_response, status = current_session()
    if status != 200:
        return None, (session_response, status)
    user = session_response.get_json().get("user", {})
    if int(user.get("id") or 0) != int(user_id):
        return None, (jsonify({"message": "You can only access your own profile."}), 403)
    return user, None


@app.route("/api/auth/logout", methods=["POST"])
def logout_session():
    token = bearer_session_token()
    if len(token) < 32 or len(token) > 256:
        return jsonify({"message": "Invalid session token."}), 401
    # Revoke only this device's token; other active sessions remain valid.
    supabase_rest("DELETE", "user_sessions", params={"token": f"eq.{token}"})
    supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"token": f"eq.{token}"}, payload={
        "token": None, "token_expires_at": None,
    })
    return jsonify({"message": "Logged out."}), 200


# ---------------------------------------------------------------------------
# Login
# ---------------------------------------------------------------------------

def _account_setup_code_hash(user_id, code):
    secret = (os.environ.get("SECRET_KEY") or SUPABASE_SERVICE_ROLE_KEY).encode("utf-8")
    value = f"{user_id}:{code}".encode("utf-8")
    return hmac.new(secret, value, hashlib.sha256).hexdigest()


def _account_setup_token_hash(token):
    secret = (os.environ.get("SECRET_KEY") or SUPABASE_SERVICE_ROLE_KEY).encode("utf-8")
    return hmac.new(secret, token.encode("utf-8"), hashlib.sha256).hexdigest()


def request_account_setup_link(user):
    user_id = user.get("id")

    current = supabase_rest("GET", "account_setup_otps", params={
        "select": "created_at", "user_id": f"eq.{user_id}", "limit": "1",
    })
    if current:
        try:
            created_at = datetime.fromisoformat(str(current[0].get("created_at") or "").replace("Z", "+00:00"))
            if datetime.now(timezone.utc) - created_at < timedelta(seconds=60):
                raise ValueError("Please wait a minute before requesting another verification link.")
        except ValueError as exc:
            if "wait a minute" in str(exc):
                raise

    token = secrets.token_urlsafe(32)
    supabase_rest("DELETE", "account_setup_otps", params={"user_id": f"eq.{user_id}"})
    supabase_rest("POST", "account_setup_otps", payload={
        "user_id": user_id,
        "code_hash": _account_setup_token_hash(token),
        "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat(),
        "attempts": 0,
    })

    setup_url = (os.environ.get("ACCOUNT_SETUP_URL") or "").strip()
    if not setup_url:
        frontend_base = (os.environ.get("FRONTEND_URL") or request.headers.get("Origin") or "").rstrip("/")
        setup_url = f"{frontend_base}/account-setup" if frontend_base else "frontend://account-setup"
    separator = "&" if "?" in setup_url else "?"
    action_url = f"{setup_url}{separator}{urlencode({'token': token})}"
    email_sent = notify_user(
        user_id,
        "Verify your AUREA account",
        "Use the button below to verify your account and create your password. This link expires in 10 minutes. If you did not request this, contact the Municipality of Pateros.",
        email=user.get("email"),
        action_url=action_url,
        action_label="Verify account",
    )
    if not email_sent:
        supabase_rest("DELETE", "account_setup_otps", params={"user_id": f"eq.{user_id}"})
        raise RuntimeError("Account verification email could not be sent.")


@app.route("/api/auth/account-setup/complete", methods=["POST", "OPTIONS"])
def complete_admin_created_account_setup():
    if request.method == "OPTIONS":
        return ("", 204)
    data = request.get_json(silent=True) or {}
    token = str(data.get("token") or "").strip()
    password = str(data.get("password") or "")
    if len(token) < 32:
        return jsonify({"message": "Open the verification link from your email."}), 400
    if len(password) < 8:
        return jsonify({"message": "Password must be at least 8 characters."}), 400

    try:
        otp_rows = supabase_rest("GET", "account_setup_otps", params={
            "select": "user_id,code_hash,expires_at",
            "code_hash": f"eq.{_account_setup_token_hash(token)}",
            "limit": "1",
        })
        matching_otp = otp_rows[0] if otp_rows else None
        if not matching_otp:
            return jsonify({"message": "This verification link is invalid. Request a new one."}), 400
        users = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
            "select": "id,password_setup_required,status",
            "id": f"eq.{matching_otp['user_id']}", "limit": "1",
        })
        account = users[0] if users else None
        if not account or not account.get("password_setup_required"):
            return jsonify({"message": "This account does not need password setup."}), 400
        if str(account.get("status") or "Active").strip().lower() != "active":
            return jsonify({"message": "This account is not active."}), 403

        otp = matching_otp
        if not otp:
            return jsonify({"message": "The verification link expired. Sign in again to request a new one."}), 400
        expires_at = datetime.fromisoformat(str(otp.get("expires_at") or "").replace("Z", "+00:00"))
        if datetime.now(timezone.utc) >= expires_at:
            supabase_rest("DELETE", "account_setup_otps", params={"user_id": f"eq.{account['id']}"})
            return jsonify({"message": "The verification link expired. Sign in again to request a new one."}), 400
        supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"id": f"eq.{account['id']}"}, payload={
            "password_hash": generate_password_hash(password),
            "password_setup_required": False,
        })
        supabase_rest("DELETE", "account_setup_otps", params={"user_id": f"eq.{account['id']}"})
        return jsonify({"message": "Password created. You can now sign in."}), 200
    except RuntimeError:
        app.logger.exception("Could not complete admin-created account setup")
        return jsonify({"message": "Could not finish account setup. Please try again."}), 503
    except (TypeError, ValueError):
        return jsonify({"message": "The verification link is invalid or expired. Request a new one."}), 400

@app.route("/api/auth/login", methods=["POST", "OPTIONS"])
def login():

    if request.method == "OPTIONS":
        return ("", 204)

    data = request.get_json(silent=True) or {}

    email = (
        str(data.get("email", ""))
        .strip()
        .lower()
    )

    password = str(
        data.get("password", "")
    )

    if not email:
        return jsonify({
            "message": "Email is required."
        }), 400

    try:

        # Check users table
        ensure_users_table()

        # Find user
        result = supabase_rest(
            "GET",
            SUPABASE_USERS_TABLE,
            params={
                "select": (
                    "id,"
                    "first_name,"
                    "middle_name,"
                    "last_name,"
                    "dob,"
                    "contact,"
                    "address,"
                    "email,"
                    "avatar_url,"
                    "gender,"
                    "civil_status,"
                    "role,"
                    "status,"
                    "medical_designation,"
                    "health_center,"
                    "health_center_id,"
                    "password_setup_required,"
                    "password_hash"
                ),

                "email": f"eq.{email}",

                "limit": "1",
            },
        )

    except RuntimeError as exc:

        return jsonify({
            "message": str(exc)
        }), 500

    user = result[0] if result else None

    if not user:
        return jsonify({"message": "Invalid email or password."}), 401

    account_status = str(user.get("status") or "Active").strip().lower()
    if account_status != "active":
        message = "Your account is inactive. Please contact an administrator to reactivate it."
        if account_status == "suspended":
            message = "Your account is suspended. Please contact an administrator."
        return jsonify({"message": message}), 403

    if user.get("password_setup_required"):
        try:
            request_account_setup_link(user)
        except ValueError as exc:
            return jsonify({"message": str(exc)}), 429
        except RuntimeError:
            return jsonify({"message": "Could not send the account verification email. Please contact your administrator."}), 503
        return jsonify({
            "message": "A verification link was sent to your email.",
            "requiresAccountSetup": True,
        }), 200

    if not password:
        return jsonify({"message": "Email and password are required."}), 400

    # Validate login
    if (
        not check_password_hash(
            user["password_hash"],
            password
        )
    ):

        return jsonify({
            "message": "Invalid email or password."
        }), 401

    try:
        face_verification_required = requires_face_verification(user.get("role"))
        test_face_bypass = (
            face_verification_required and email in TEST_FACE_VERIFICATION_BYPASS_EMAILS
        )
        if not face_verification_required or test_face_bypass:
            response_user = issue_user_session(user)
            if test_face_bypass:
                app.logger.warning(
                    "TEST-ONLY face verification bypass used for user id=%s",
                    user.get("id"),
                )
        else:
            response_user = _serialize_user(user)
        response_user.update({
            "requiresFaceVerification": face_verification_required and not test_face_bypass,
            "hasEnrolledFace": bool(user.get("avatar_url")),
        })
        if response_user["requiresFaceVerification"] and not response_user["hasEnrolledFace"]:
            response_user["faceEnrollmentToken"] = issue_face_enrollment_challenge(user["id"])
        return jsonify({"message": "Login successful.", "user": response_user}), 200
    except RuntimeError:
        return jsonify({"message": "Could not start your session. Please try again."}), 503



# ---------------------------------------------------------------------------
# Facial Biometric Verification & Enrollment
# ---------------------------------------------------------------------------

def _fetch_user_reference_photo(avatar_url: str, user_id: int) -> tuple[bool, bytes | None, str]:
    """Fetches the enrolled reference image bytes for a user from public URL or Supabase storage."""
    if not avatar_url:
        return False, None, "User does not have an enrolled face photo."

    # 1. Try direct HTTP fetch from avatar_url
    if avatar_url.startswith("http://") or avatar_url.startswith("https://"):
        try:
            resp = requests.get(avatar_url, timeout=10)
            if resp.ok and resp.content:
                return True, resp.content, "Photo retrieved."
        except Exception:
            pass

    # 2. Fallback to Supabase Storage REST API using service role key
    try:
        bucket = SUPABASE_STORAGE_BUCKET
        file_candidates = [
            f"user_{user_id}/avatar.jpg",
            f"user_{user_id}/avatar.png",
            f"user_{user_id}/avatar.jpeg",
        ]
        for path in file_candidates:
            storage_url = f"{SUPABASE_URL}/storage/v1/object/authenticated/{bucket}/{path}"
            headers = {
                "apikey": SUPABASE_SERVICE_ROLE_KEY,
                "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
            }
            resp = requests.get(storage_url, headers=headers, timeout=10)
            if resp.ok and resp.content:
                return True, resp.content, "Photo retrieved from storage."
    except Exception as exc:
        print(f"[AUREA Face] Storage fallback error: {exc}")

    return False, None, "Could not load registered face photo from storage."


@app.route("/api/auth/verify-face", methods=["POST", "OPTIONS"])
def verify_face():
    """
    Verifies a live camera capture selfie or multi-angle 3D liveness frames
    (Center, Left, Right) against the user's enrolled profile photo.
    """
    if request.method == "OPTIONS":
        return ("", 204)

    data = request.get_json(silent=True) or {}
    user_id = data.get("userId") or data.get("id")
    live_image = data.get("image")  # base64 string
    images_dict = data.get("images")  # {"center": ..., "left": ..., "right": ...}
    center_img = data.get("centerImage") or data.get("center")
    left_img = data.get("leftImage") or data.get("left")
    right_img = data.get("rightImage") or data.get("right")

    if not user_id:
        return jsonify({"message": "User ID is required.", "verified": False}), 400

    # Build live payload: either multi-angle dictionary or single image
    if images_dict and isinstance(images_dict, dict) and ("center" in images_dict or "left" in images_dict):
        live_payload = images_dict
    elif center_img and left_img and right_img:
        live_payload = {"center": center_img, "left": left_img, "right": right_img}
    elif live_image:
        live_payload = live_image
    elif center_img:
        live_payload = center_img
    else:
        return jsonify({"message": "No live selfie images provided for verification.", "verified": False}), 400

    try:
        ensure_users_table()

        # Retrieve user profile
        result = supabase_rest(
            "GET",
            SUPABASE_USERS_TABLE,
            params={
                "select": SELECT_FIELDS,
                "id": f"eq.{user_id}",
                "limit": "1",
            },
        )

        if not result:
            return jsonify({"message": "User not found.", "verified": False}), 404

        user = result[0]
        if not requires_face_verification(user.get("role")):
            return jsonify({
                "verified": False,
                "message": "Face verification is not required for this account.",
                "user": _serialize_user(user),
            }), 403

        avatar_url = user.get("avatar_url")

        if not avatar_url:
            return jsonify({
                "verified": False,
                "requiresEnrollment": True,
                "message": "No registered face photo found on this account. Please enroll your face first.",
                "user": _serialize_user(user),
            }), 400

        # Retrieve reference photo
        ok, ref_bytes, msg = _fetch_user_reference_photo(avatar_url, user_id)
        if not ok or not ref_bytes:
            return jsonify({
                "verified": False,
                "requiresEnrollment": True,
                "message": msg,
                "user": _serialize_user(user),
            }), 400

        # Perform OpenCV Biometric Face Verification & 3D Liveness Detection
        res = face_verifier.verify_faces(reference_data=ref_bytes, live_data=live_payload)

        if res["verified"]:
            return jsonify({
                "verified": True,
                "livenessPassed": res.get("liveness_passed", True),
                "confidence": res.get("confidence", 95.0),
                "score": res.get("score", 0.0),
                "angles": res.get("angles", {}),
                "message": res["message"],
                "user": issue_user_session(user),
            }), 200
        else:
            return jsonify({
                "verified": False,
                "livenessPassed": res.get("liveness_passed", False),
                "confidence": res.get("confidence", 0.0),
                "score": res.get("score", 0.0),
                "angles": res.get("angles", {}),
                "message": res["message"],
            }), 401

    except Exception as exc:
        print(f"[AUREA Face] Error during verification: {exc}")
        return jsonify({
            "verified": False,
            "message": f"Server verification error: {str(exc)}",
        }), 500


@app.route("/api/auth/enroll-face", methods=["POST", "OPTIONS"])
def enroll_face():
    """
    Validates and enrolls a new biometric face photo for a user.
    """
    if request.method == "OPTIONS":
        return ("", 204)

    data = request.get_json(silent=True) or {}
    enrollment_token = str(data.get("faceEnrollmentToken") or "")
    image_b64 = data.get("image")
    mime_type = data.get("mimeType", "image/jpeg")

    if not enrollment_token:
        return jsonify({"message": "Face enrollment must be started from a verified account flow."}), 401

    if not image_b64:
        return jsonify({"message": "No image provided for enrollment."}), 400

    try:
        ensure_users_table()

        user_result = supabase_rest(
            "GET",
            SUPABASE_USERS_TABLE,
            params={
                "select": "id,role,face_enrollment_expires_at",
                "face_enrollment_token": f"eq.{enrollment_token}",
                "limit": "1",
            },
        )
        if not user_result:
            return jsonify({"message": "Face enrollment challenge is invalid or expired. Please log in again."}), 401
        user_id = int(user_result[0]["id"])
        try:
            challenge_expires = datetime.fromisoformat(str(user_result[0].get("face_enrollment_expires_at") or "").replace("Z", "+00:00"))
            if challenge_expires <= datetime.now(timezone.utc):
                raise ValueError()
        except (TypeError, ValueError):
            return jsonify({"message": "Face enrollment challenge is invalid or expired. Please log in again."}), 401
        if not requires_face_verification(user_result[0].get("role")):
            return jsonify({
                "success": False,
                "message": "Face enrollment is not required for this account.",
            }), 403

        validation = face_verifier.validate_enrollment_photo(image_b64)
        if not validation["valid"]:
            return jsonify({"success": False, "message": validation["message"]}), 400

        # Atomically consume the challenge before changing the stored biometric.
        consume_response = requests.patch(
            f"{SUPABASE_URL}/rest/v1/{SUPABASE_USERS_TABLE}",
            headers=_rest_headers(prefer_return=True),
            params={
                "id": f"eq.{user_id}",
                "face_enrollment_token": f"eq.{enrollment_token}",
                "face_enrollment_expires_at": f"gt.{datetime.now(timezone.utc).isoformat()}",
            },
            json={"face_enrollment_token": None, "face_enrollment_expires_at": None},
            timeout=15,
        )
        if not consume_response.ok:
            return jsonify({"message": "Could not verify face enrollment challenge."}), 503
        if not consume_response.content or not consume_response.json():
            return jsonify({"message": "Face enrollment challenge was already used or expired. Please log in again."}), 401

        # Decode image
        try:
            clean_b64 = image_b64.split(",", 1)[1] if "," in image_b64 else image_b64
            image_bytes = base64.b64decode(clean_b64.strip())
        except Exception:
            return jsonify({"message": "Invalid base64 image data."}), 400

        ext = mimetypes.guess_extension(mime_type) or ".jpg"
        if ext == ".jpe":
            ext = ".jpg"
        file_path = f"user_{user_id}/avatar{ext}"

        # Upload to Supabase Storage
        storage_url = f"{SUPABASE_URL}/storage/v1/object/{SUPABASE_STORAGE_BUCKET}/{file_path}"
        headers = {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
            "Content-Type": mime_type,
            "x-upsert": "true",
        }

        resp = requests.put(storage_url, headers=headers, data=image_bytes, timeout=30)
        if not resp.ok:
            detail = resp.text or resp.reason
            return jsonify({"message": f"Storage upload failed: {detail}"}), 500

        public_url = f"{SUPABASE_URL}/storage/v1/object/public/{SUPABASE_STORAGE_BUCKET}/{file_path}?v={int(time.time())}"

        # Save to users table
        patch_url = f"{SUPABASE_URL}/rest/v1/{SUPABASE_USERS_TABLE}"
        patch_resp = requests.patch(
            patch_url,
            headers=_rest_headers(prefer_return=True),
            params={"id": f"eq.{user_id}"},
            json={"avatar_url": public_url},
            timeout=15,
        )

        updated_user = {}
        if patch_resp.ok and patch_resp.content:
            rows = patch_resp.json()
            if rows:
                updated_user = rows[0]
                notify_profile(user_id, email=updated_user.get("email"))

        return jsonify({
            "success": True,
            "avatarUrl": public_url,
            "message": "Face biometric registered successfully!",
            "user": issue_user_session(updated_user) if updated_user else None,
        }), 200

    except Exception as exc:
        print(f"[AUREA Face] Enrollment error: {exc}")
        return jsonify({"message": str(exc)}), 500


# ---------------------------------------------------------------------------
# Get / Update User
# ---------------------------------------------------------------------------

SELECT_FIELDS = "id,first_name,middle_name,last_name,dob,place_of_birth,gender,civil_status,contact,address,address_specification,email,avatar_url,birth_certificate,children,role,medical_designation,health_center,health_center_id,created_at"


def _serialize_user(u: dict) -> dict:
    sig = (
        u.get("digital_signature")
        or u.get("signature")
        or u.get("signature_url")
        or u.get("digital_signature_url")
        or ""
    )
    # Storage paths and legacy public links must not escape via generic serializers.
    birth_cert = None
    return {
        "id": u.get("id"),
        "firstName": u.get("first_name") or "",
        "middleName": u.get("middle_name") or "",
        "lastName": u.get("last_name") or "",
        "dob": u.get("dob") or "",
        "placeOfBirth": u.get("place_of_birth") or "",
        "gender": u.get("gender") or "",
        "civilStatus": u.get("civil_status") or "",
        "contact": u.get("contact") or "",
        "address": u.get("address") or "",
        "addressSpecification": u.get("address_specification") or "",
        "email": u.get("email") or "",
        "avatarUrl": u.get("avatar_url") or "",
        "birthcert": birth_cert,
        "birthCertificate": birth_cert,
        "hasBirthCertificate": bool(u.get("birth_certificate") or u.get("birthcert")),
        "children": u.get("children") or [],
        "signature": sig,
        "digitalSignature": sig,
        "role": u.get("role") or "user",
        "medicalDesignation": u.get("medical_designation") or None,
        "healthCenter": u.get("health_center") or None,
        "healthCenterId": u.get("health_center_id") or None,
        "status": u.get("status") or "Active",
        "accountStatus": u.get("status") or "Active",
        "createdAt": u.get("created_at") or "",
        "oscaIdNumber": u.get("osca_id_number") or "",
        "spouse": u.get("spouse") or "",
        "monthlyIncome": u.get("monthly_income"),
        "sourceOfIncome": u.get("source_of_income"),
        "occupation": u.get("occupation"),
        "category": u.get("category") or "",
        "illness": u.get("illness") or "",
        "isVerified": u.get("is_verified", False),
        "verifiedAt": u.get("verified_at"),
        "verifiedBy": u.get("verified_by"),
    }


@app.route("/api/user/<int:user_id>", methods=["GET", "PUT", "OPTIONS"])
def user_profile(user_id):
    if request.method == "OPTIONS":
        return ("", 204)

    _, auth_error = require_own_user_session(user_id)
    if auth_error:
        return auth_error

    try:
        ensure_users_table()
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500

    # --- GET ---
    if request.method == "GET":
        result = supabase_rest(
            "GET", SUPABASE_USERS_TABLE,
            params={"select": "*", "id": f"eq.{user_id}", "limit": "1"},
        )
        if not result:
            return jsonify({"message": "User not found."}), 404
        serialized = _serialize_user(result[0])
        try:
            serialized["birthcert"] = _birth_certificate_signed_url(
                result[0].get("birth_certificate") or result[0].get("birthcert")
            )
            serialized["birthCertificate"] = serialized["birthcert"]
        except RuntimeError as exc:
            return jsonify({"message": str(exc)}), 502
        profiles = supabase_rest("GET", "seniors", params={
            "select": "is_verified,verified_at,verified_by,illness", "user_id": f"eq.{user_id}", "limit": "1",
        })
        if profiles:
            serialized["illness"] = profiles[0].get("illness") or ""
            serialized["isVerified"] = bool(profiles[0].get("is_verified"))
            serialized["verifiedAt"] = profiles[0].get("verified_at")
            serialized["verifiedBy"] = profiles[0].get("verified_by")
        response = jsonify({"user": serialized})
        response.headers["Cache-Control"] = "no-store"
        return response, 200

    # --- PUT ---
    data = request.get_json(silent=True) or {}
    payload = {}
    senior_profile_payload = {}
    senior_income = None
    if "sourceOfIncome" in data or "occupation" in data:
        try:
            profiles = supabase_rest("GET", "seniors", params={"user_id": f"eq.{user_id}", "select": "source_of_income,occupation", "limit": "1"})
            if not profiles:
                return jsonify({"message": "Senior profile not found."}), 404
            senior_income = income_source_patch(data, profiles[0])
        except ValueError as exc:
            return jsonify({"message": str(exc)}), 400
        except RuntimeError as exc:
            return jsonify({"message": str(exc)}), 500


    field_map = {
        "firstName": "first_name",
        "middleName": "middle_name",
        "lastName": "last_name",
        "dob": "dob",
        "placeOfBirth": "place_of_birth",
        "contact": "contact",
        "email": "email",
        "avatarUrl": "avatar_url",
        "profilePhoto": "avatar_url",
        "gender": "gender",
        "civilStatus": "civil_status",
        "spouse": "spouse",
        "category": "category",
        "monthlyIncome": "monthly_income",
        "children": "children",
    }
    for key, col in field_map.items():
        if key in data:
            if key == "category":
                if not isinstance(data[key], str) or data[key] not in SENIOR_CATEGORIES:
                    return jsonify({"message": "Select a valid senior citizen category."}), 400
                payload[col] = data[key]

            elif key == "monthlyIncome":
                if data[key] is None or data[key] == "":
                    payload[col] = None
                else:
                    try:
                        income = Decimal(str(data[key]))
                        if not income.is_finite() or income < 0 or income > Decimal("9999999999.99"):
                            raise ValueError()
                        payload[col] = str(income.quantize(Decimal("0.01")))
                    except (InvalidOperation, ValueError):
                        return jsonify({"message": "Monthly income must be a non-negative amount."}), 400
            elif key == "children":
                if not isinstance(data[key], list):
                    return jsonify({"message": "Children must be a list."}), 400
                payload[col] = data[key]
            else:
                val = data[key]
                payload[col] = (str(val).strip() or None) if val is not None else None

    if "illness" in data:
        illness = data["illness"]
        if illness not in (None, "") and (not isinstance(illness, str) or illness not in SENIOR_ILLNESSES):
            return jsonify({"message": "Select a valid illness."}), 400
        senior_profile_payload["illness"] = illness or None
    if data.get("category") == "Has Illness" and senior_profile_payload.get("illness") not in SENIOR_ILLNESSES:
        return jsonify({"message": "Select an illness for this category."}), 400

    try:
        payload.update(address_profile_fields(data))
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400

    # Handle digital signature fields
    sig_val = data.get("digitalSignature") or data.get("signature")
    if sig_val is not None:
        try:
            saved = supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user_id}"},
                                  payload={"signature": str(sig_val).strip()})
            # PATCH responses are empty unless return=representation is requested;
            # verify the linked profile before treating the save as successful.
            linked = supabase_rest("GET", "seniors", params={"user_id": f"eq.{user_id}", "select": "user_id", "limit": "1"})
            if not linked:
                return jsonify({"message": "Senior profile not found."}), 404
        except RuntimeError as exc:
            return jsonify({"message": str(exc)}), 500

    if "email" in payload and payload["email"]:
        payload["email"] = payload["email"].lower()

    address_parts_present = any(k in data for k in ["houseNo", "street", "subdivision", "barangay"])
    if "address" in data:
        if not isinstance(data["address"], str):
            return jsonify({"message": "Address must be text."}), 400
        if data["address"].strip():
            payload["address"] = data["address"].strip()
        elif address_parts_present:
            payload["address"] = normalize_address(data)
        else:
            payload["address"] = None
    elif address_parts_present:
        payload["address"] = normalize_address(data)

    if not payload:
        if senior_profile_payload:
            try:
                linked = supabase_rest("GET", "seniors", params={"user_id": f"eq.{user_id}", "select": "user_id", "limit": "1"})
                if not linked:
                    return jsonify({"message": "Senior profile not found."}), 404
                supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user_id}"}, payload=senior_profile_payload)
            except RuntimeError as exc:
                return jsonify({"message": str(exc)}), 500
        if senior_income is not None:
            supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user_id}"}, payload=senior_income)
        if sig_val is not None or senior_income is not None or senior_profile_payload:
            rows = supabase_rest("GET", SUPABASE_USERS_TABLE, params={"id": f"eq.{user_id}", "select": "*", "limit": "1"})
            rows = with_senior_fields(rows, supabase_rest)
            notify_profile(user_id, email=rows[0].get("email"))
            return jsonify({"message": "Profile updated.", "user": _serialize_user(rows[0])}), 200
        return jsonify({"message": "No fields to update."}), 400

    try:
        url = f"{SUPABASE_URL}/rest/v1/{SUPABASE_USERS_TABLE}"
        headers = _rest_headers(prefer_return=True)
        resp = requests.patch(url, headers=headers, params={"id": f"eq.{user_id}"}, json=payload, timeout=15)
        
        # If patching birth_certificate failed due to column name mismatch, try 'birthcert'
        if not resp.ok and "birth_certificate" in payload:
            alt_payload_bc = dict(payload)
            bc_content = alt_payload_bc.pop("birth_certificate")
            alt_payload_bc["birthcert"] = bc_content
            resp = requests.patch(url, headers=headers, params={"id": f"eq.{user_id}"}, json=alt_payload_bc, timeout=15)

        if not resp.ok:
            detail = resp.json().get("message", resp.text) if resp.content else resp.text
            return jsonify({"message": f"Update failed: {detail}"}), 500
        updated = resp.json()
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500

    if senior_income is not None or senior_profile_payload:
        try:
            senior_update = {**(senior_income or {}), **senior_profile_payload}
            supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user_id}"}, payload=senior_update)
        except RuntimeError as exc:
            return jsonify({"message": str(exc)}), 500
    u = updated[0] if updated else {}
    u = with_senior_fields([u], supabase_rest)[0] if u else u
    pending_requests = []
    try:
        pending_requests = queue_profile_update_requests(supabase_rest, user_id, payload)
    except Exception:
        app.logger.exception("Could not queue senior record update requests for user %s", user_id)
    if u:
        notify_profile(user_id, email=u.get("email"))
    return jsonify({
        "message": "Profile updated.",
        "user": _serialize_user(u),
        "pendingUpdateRequestsCount": len(pending_requests),
    }), 200


@app.route("/api/user/service-history", methods=["GET", "OPTIONS"])
def user_service_history():
    if request.method == "OPTIONS":
        return ("", 204)
    session_response, status = current_session()
    if status != 200:
        return session_response, status
    user = session_response.get_json().get("user", {})
    user_id = int(user.get("id") or 0)
    if not user_id or str(user.get("role") or "").strip().lower() not in {"user", "senior", "senior citizen"}:
        return jsonify({"message": "Senior citizen account lang ang puwedeng tumingin sa service history."}), 403

    def fetch(table, select="*"):
        return supabase_rest("GET", table, params={
            "user_id": f"eq.{user_id}", "select": select,
            "order": "created_at.desc", "limit": "1000",
        }) or []

    try:
        history = []
        document_services = (
            ("Physical ID", "physical_id_applications"),
            ("PhilHealth", "philhealth_applications"),
            ("Social Pension", "social_pension_applications"),
            ("Financial Assistance", "financial_assistance_applications"),
            ("Purchase Booklet", "purchase_booklet_applications"),
            ("Certificate of Transfer", "osca_transfer_applications"),
        )
        for service_name, table in document_services:
            for row in fetch(table, "id,request_type,status,review_note,created_at"):
                request_type = str(row.get("request_type") or "").replace("_", " ").strip().title()
                history.append({
                    "id": f"{table}:{row['id']}", "service": service_name,
                    "title": f"{request_type} · {service_name}" if request_type else service_name,
                    "reference": str(row["id"]), "status": row.get("status") or "Pending",
                    "submitted_at": row.get("created_at"), "details": row.get("review_note"),
                })

        for row in fetch("octogenarian_benefit_applications", "id,benefit_type,benefit_status,validation_status,created_at,date_of_application,findings_concerns_recommendations"):
            history.append({
                "id": f"birthday:{row['id']}", "service": "Birthday Benefits",
                "title": row.get("benefit_type") or "Birthday Benefits", "reference": str(row["id"]),
                "status": row.get("benefit_status") or row.get("validation_status") or "Pending",
                "submitted_at": row.get("created_at") or row.get("date_of_application"),
                "details": row.get("findings_concerns_recommendations"),
            })

        for row in fetch("checkup_appointments", "id,center_id,status,scheduled_at,review_note,created_at"):
            history.append({
                "id": f"checkup:{row['id']}", "service": "Check-up",
                "title": "Check-up appointment", "reference": str(row["id"]),
                "status": row.get("status") or "Pending", "submitted_at": row.get("created_at"),
                "details": row.get("review_note") or row.get("scheduled_at"),
            })

        for row in fetch("emergency_reports", "id,status,review_note,created_at,category:details->>category"):
            history.append({
                "id": f"emergency:{row['id']}", "service": "Emergency Assistance",
                "title": row.get("category") or "Emergency report", "reference": str(row["id"]),
                "status": row.get("status") or "Submitted", "submitted_at": row.get("created_at"),
                "details": row.get("review_note"),
            })

        for row in fetch("movie_reservations", "id,status,confirmation_code,attendee_count,created_at"):
            history.append({
                "id": f"movie:{row['id']}", "service": "Movie Center",
                "title": "Movie screening reservation",
                "reference": str(row.get("confirmation_code") or row["id"]),
                "status": row.get("status") or "Pending", "submitted_at": row.get("created_at"),
                "details": f"{row.get('attendee_count') or 1} attendee(s)",
            })

        for row in fetch("medicine_assistance_requests", "id,benefit,status,review_note,notes,created_at"):
            history.append({
                "id": f"medicine:{row['id']}", "service": "Medicine Assistance",
                "title": row.get("benefit") or "Medicine Assistance", "reference": str(row["id"]),
                "status": row.get("status") or "Pending", "submitted_at": row.get("created_at"),
                "details": row.get("review_note") or row.get("notes"),
            })

        history.sort(key=lambda item: item.get("submitted_at") or "", reverse=True)
        response = jsonify({"history": history})
        response.headers["Cache-Control"] = "no-store"
        return response, 200
    except RuntimeError:
        app.logger.exception("Could not load senior service history")
        return jsonify({"message": "Hindi ma-load ang service history ngayon. Subukan ulit."}), 503


# ---------------------------------------------------------------------------
# Avatar Upload
# ---------------------------------------------------------------------------

import base64
import mimetypes

SUPABASE_STORAGE_BUCKET = (
    os.environ.get("SUPABASE_STORAGE_BUCKET")
    or os.environ.get("NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET")
    or "avatars"
).strip() or "avatars"

SUPABASE_DOCUMENTS_BUCKET = (
    os.environ.get("SUPABASE_DOCUMENTS_BUCKET") or "senior-documents"
).strip() or "senior-documents"


def _storage_headers(content_type=None):
    headers = {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
    }
    if content_type:
        headers["Content-Type"] = content_type
    return headers


def _birth_certificate_signed_url(storage_path):
    if not storage_path:
        return None
    if str(storage_path).startswith(("http://", "https://")):
        return None
    path = str(storage_path).lstrip("/")
    response = requests.post(
        f"{SUPABASE_URL}/storage/v1/object/sign/{SUPABASE_DOCUMENTS_BUCKET}/{path}",
        headers=_storage_headers("application/json"),
        json={"expiresIn": 900},
        timeout=15,
    )
    if not response.ok:
        raise RuntimeError("Could not create a private document link.")
    payload = response.json()
    signed_path = payload.get("signedURL") or payload.get("signedUrl")
    if not signed_path:
        raise RuntimeError("Storage returned no signed document link.")
    if signed_path.startswith(("http://", "https://")):
        return signed_path
    if signed_path.startswith("/object/"):
        signed_path = "/storage/v1" + signed_path
    return f"{SUPABASE_URL}{signed_path if signed_path.startswith('/') else '/' + signed_path}"


@app.route("/api/user/<int:user_id>/avatar", methods=["POST", "OPTIONS"])
def upload_avatar(user_id):
    if request.method == "OPTIONS":
        return ("", 204)

    _, auth_error = require_own_user_session(user_id)
    if auth_error:
        return auth_error

    data = request.get_json(silent=True) or {}
    image_b64 = data.get("image")       # base64 string
    mime_type = data.get("mimeType", "image/jpeg")

    if not image_b64:
        return jsonify({"message": "No image provided."}), 400

    try:
        image_bytes = base64.b64decode(image_b64)
    except Exception:
        return jsonify({"message": "Invalid base64 image."}), 400

    ext = mimetypes.guess_extension(mime_type) or ".jpg"
    if ext == ".jpe":
        ext = ".jpg"
    file_path = f"user_{user_id}/avatar{ext}"

    storage_url = f"{SUPABASE_URL}/storage/v1/object/{SUPABASE_STORAGE_BUCKET}/{file_path}"
    headers = {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
        "Content-Type": mime_type,
        "x-upsert": "true",
    }

    try:
        resp = requests.put(storage_url, headers=headers, data=image_bytes, timeout=30)
        if not resp.ok:
            detail = resp.text or resp.reason
            if "Bucket not found" in detail or "bucket" in detail.lower() and "not found" in detail.lower():
                return jsonify({
                    "message": f"Supabase storage bucket '{SUPABASE_STORAGE_BUCKET}' does not exist. Create it in the Supabase dashboard and set it to Public."
                }), 500
            return jsonify({"message": f"Storage upload failed: {detail}"}), 500
    except requests.RequestException as exc:
        return jsonify({"message": f"Cannot reach Supabase Storage: {exc}"}), 500

    public_url = f"{SUPABASE_URL}/storage/v1/object/public/{SUPABASE_STORAGE_BUCKET}/{file_path}?v={int(time.time())}"

    # Save URL to users table
    try:
        patch_url = f"{SUPABASE_URL}/rest/v1/{SUPABASE_USERS_TABLE}"
        saved_avatar = requests.patch(
            patch_url,
            headers=_rest_headers(prefer_return=True),
            params={"id": f"eq.{user_id}"},
            json={"avatar_url": public_url},
            timeout=15,
        )
        if saved_avatar.ok and saved_avatar.content and (rows := saved_avatar.json()):
            notify_profile(user_id, email=rows[0].get("email"))
    except Exception:
        pass  # URL is still returned even if DB update fails

    return jsonify({"avatarUrl": public_url}), 200


@app.route("/api/user/<int:user_id>/birthcert", methods=["POST", "DELETE", "OPTIONS"])
def upload_birth_certificate(user_id):
    if request.method == "OPTIONS":
        return ("", 204)

    _, auth_error = require_own_user_session(user_id)
    if auth_error:
        return auth_error

    if request.method == "DELETE":
        try:
            current_rows = supabase_rest(
                "GET", SUPABASE_USERS_TABLE,
                params={"id": f"eq.{user_id}", "select": "birth_certificate", "limit": "1"},
            )
            stored_path = (current_rows[0].get("birth_certificate") or "") if current_rows else ""
            patch_url = f"{SUPABASE_URL}/rest/v1/{SUPABASE_USERS_TABLE}"
            headers = _rest_headers(prefer_return=True)
            patch_response = requests.patch(
                patch_url,
                headers=headers,
                params={"id": f"eq.{user_id}"},
                json={"birth_certificate": None},
                timeout=15,
            )
            if not patch_response.ok:
                patch_response = requests.patch(
                    patch_url,
                    headers=headers,
                    params={"id": f"eq.{user_id}"},
                    json={"birthcert": None},
                    timeout=15,
                )
            if not patch_response.ok:
                detail = patch_response.json().get("message", patch_response.text) if patch_response.content else patch_response.text
                return jsonify({"message": f"Could not remove birth certificate: {detail}"}), 500

            if stored_path and not stored_path.startswith(("http://", "https://")):
                requests.delete(
                    f"{SUPABASE_URL}/storage/v1/object/{SUPABASE_DOCUMENTS_BUCKET}/{stored_path.lstrip('/')}",
                    headers=_storage_headers(), timeout=10,
                )

            if patch_response.content and (rows := patch_response.json()):
                notify_profile(user_id, email=rows[0].get("email"))
            return jsonify({
                "message": "Birth certificate removed successfully.",
                "birthcert": None,
                "birth_certificate": None,
                "birthCertificate": None,
            }), 200
        except Exception as exc:
            return jsonify({"message": str(exc)}), 500

    data = request.get_json(silent=True) or {}
    image_b64 = data.get("image") or ""
    mime_type = str(data.get("mimeType") or "").lower()
    file_name = str(data.get("fileName") or "birth_certificate")
    allowed_types = {"application/pdf", "image/png", "image/jpeg", "image/jpg"}
    if mime_type not in allowed_types:
        return jsonify({"message": "Birth certificate must be a PDF, PNG, or JPG file."}), 400
    if not image_b64:
        return jsonify({"message": "No birth certificate file provided."}), 400

    try:
        clean_b64 = image_b64.split(",", 1)[1] if "," in image_b64 else image_b64
        file_bytes = base64.b64decode(clean_b64.strip())
        extension = ".pdf" if mime_type == "application/pdf" else ".png" if mime_type == "image/png" else ".jpg"
        file_path = f"user_{user_id}/birth_certificate{extension}"
        storage_url = f"{SUPABASE_URL}/storage/v1/object/{SUPABASE_DOCUMENTS_BUCKET}/{file_path}"
        headers = {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
            "Content-Type": mime_type,
            "x-upsert": "true",
        }
        response = requests.put(storage_url, headers=headers, data=file_bytes, timeout=30)
        if not response.ok:
            return jsonify({"message": f"Birth certificate upload failed: {response.text or response.reason}"}), 500

        # Store only the private storage object path in the database.
        private_path = file_path
        patch_url = f"{SUPABASE_URL}/rest/v1/{SUPABASE_USERS_TABLE}"
        headers = _rest_headers(prefer_return=True)

        # Try 'birth_certificate' first (the actual column in Supabase), fallback to 'birthcert'
        patch_response = requests.patch(
            patch_url,
            headers=headers,
            params={"id": f"eq.{user_id}"},
            json={"birth_certificate": private_path},
            timeout=15,
        )
        if not patch_response.ok:
            patch_response = requests.patch(
                patch_url,
                headers=headers,
                params={"id": f"eq.{user_id}"},
                json={"birthcert": private_path},
                timeout=15,
            )

        if not patch_response.ok:
            detail = patch_response.json().get("message", patch_response.text) if patch_response.content else patch_response.text
            return jsonify({"message": f"Could not save birth certificate: {detail}"}), 500

        if patch_response.content and (rows := patch_response.json()):
            notify_profile(user_id, email=rows[0].get("email"))
        signed_url = _birth_certificate_signed_url(private_path)
        response = jsonify({
            "birthcert": signed_url,
            "birthCertificate": signed_url,
        })
        response.headers["Cache-Control"] = "no-store"
        return response, 200
    except (ValueError, base64.binascii.Error):
        return jsonify({"message": "Invalid birth certificate file data."}), 400
    except Exception as exc:
        return jsonify({"message": str(exc)}), 500


SUPPORTING_DOCUMENT_TYPES = {
    "Other Valid IDs",
    "Marriage Certificate",
    "CENOMAR",
    "Barangay Certificate / Residency",
    "Medical Record",
}


@app.route("/api/user/<int:user_id>/supporting-documents", methods=["GET", "POST", "OPTIONS"])
def user_supporting_documents(user_id):
    if request.method == "OPTIONS":
        return ("", 204)
    _, auth_error = require_own_user_session(user_id)
    if auth_error:
        return auth_error

    if request.method == "GET":
        try:
            rows = supabase_rest("GET", "profile_supporting_documents", params={
                "user_id": f"eq.{user_id}",
                "select": "id,document_type,storage_path,created_at",
                "order": "created_at.desc",
            }) or []
            if isinstance(rows, dict):
                rows = [rows]
            documents = [{
                "id": row["id"],
                "documentType": row["document_type"],
                "imageUrl": _birth_certificate_signed_url(row["storage_path"]),
                "createdAt": row.get("created_at"),
            } for row in rows if isinstance(row, dict)]
            response = jsonify({"documents": documents})
            response.headers["Cache-Control"] = "no-store"
            return response, 200
        except Exception as exc:
            app.logger.exception("Could not load profile supporting documents")
            return jsonify({"message": str(exc) or "Could not load supporting documents."}), 500

    data = request.get_json(silent=True) or {}
    document_type = str(data.get("documentType") or "").strip()
    mime_type = str(data.get("mimeType") or "").lower()
    image_b64 = data.get("image") or ""
    if document_type not in SUPPORTING_DOCUMENT_TYPES:
        return jsonify({"message": "Choose a valid supporting document type."}), 400
    if mime_type not in {"image/jpeg", "image/jpg", "image/png"}:
        return jsonify({"message": "Supporting documents must be JPG or PNG images."}), 400
    if not isinstance(image_b64, str) or not image_b64.strip():
        return jsonify({"message": "Choose or take a document photo first."}), 400

    try:
        clean_b64 = image_b64.split(",", 1)[1] if image_b64.startswith("data:") and "," in image_b64 else image_b64
        file_bytes = base64.b64decode(clean_b64.strip(), validate=True)
        if not file_bytes or len(file_bytes) > 10 * 1024 * 1024:
            return jsonify({"message": "The image must be smaller than 10 MB."}), 400
        extension = ".png" if mime_type == "image/png" else ".jpg"
        file_path = f"user_{user_id}/supporting_documents/{secrets.token_hex(12)}{extension}"
        storage_url = f"{SUPABASE_URL}/storage/v1/object/{SUPABASE_DOCUMENTS_BUCKET}/{file_path}"
        upload = requests.put(storage_url, headers={
            **_storage_headers(mime_type), "x-upsert": "false",
        }, data=file_bytes, timeout=30)
        if not upload.ok:
            return jsonify({"message": f"Supporting document upload failed: {upload.text or upload.reason}"}), 500

        try:
            signed_url = _birth_certificate_signed_url(file_path)
            rows = supabase_rest("POST", "profile_supporting_documents", payload={
                "user_id": user_id,
                "document_type": document_type,
                "storage_path": file_path,
            })
            row = rows[0] if isinstance(rows, list) and rows else rows
            if not isinstance(row, dict) or not row.get("id"):
                raise RuntimeError("Supporting document record could not be saved.")
        except Exception:
            requests.delete(
                f"{SUPABASE_URL}/storage/v1/object/{SUPABASE_DOCUMENTS_BUCKET}/{file_path}",
                headers=_storage_headers(), timeout=10,
            )
            raise

        response = jsonify({"document": {
            "id": row.get("id"),
            "documentType": row.get("document_type", document_type),
            "imageUrl": signed_url,
            "createdAt": row.get("created_at"),
        }})
        response.headers["Cache-Control"] = "no-store"
        return response, 201
    except (ValueError, base64.binascii.Error):
        return jsonify({"message": "Invalid image data. Please choose the photo again."}), 400
    except Exception as exc:
        app.logger.exception("Could not save profile supporting document")
        return jsonify({"message": str(exc) or "Could not save supporting document."}), 500


@app.route("/api/user/<int:user_id>/supporting-documents/<document_id>", methods=["DELETE", "OPTIONS"])
def delete_user_supporting_document(user_id, document_id):
    if request.method == "OPTIONS":
        return ("", 204)
    _, auth_error = require_own_user_session(user_id)
    if auth_error:
        return auth_error
    try:
        rows = supabase_rest("GET", "profile_supporting_documents", params={
            "id": f"eq.{document_id}", "user_id": f"eq.{user_id}",
            "select": "id,storage_path", "limit": "1",
        }) or []
        if not rows:
            return jsonify({"message": "Supporting document not found."}), 404
        row = rows[0]
        supabase_rest("DELETE", "profile_supporting_documents", params={
            "id": f"eq.{document_id}", "user_id": f"eq.{user_id}",
        })
        if row.get("storage_path"):
            requests.delete(
                f"{SUPABASE_URL}/storage/v1/object/{SUPABASE_DOCUMENTS_BUCKET}/{row['storage_path'].lstrip('/')}",
                headers=_storage_headers(), timeout=10,
            )
        return jsonify({"message": "Supporting document removed."}), 200
    except Exception as exc:
        app.logger.exception("Could not delete profile supporting document")
        return jsonify({"message": str(exc) or "Could not delete supporting document."}), 500


# ---------------------------------------------------------------------------
# Digital Signature Upload / Save
# ---------------------------------------------------------------------------

@app.route("/api/user/<int:user_id>/signature", methods=["POST", "OPTIONS"])
def save_digital_signature(user_id):
    if request.method == "OPTIONS":
        return ("", 204)

    _, auth_error = require_own_user_session(user_id)
    if auth_error:
        return auth_error

    try:
        ensure_users_table()
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500

    data = request.get_json(silent=True) or {}
    signature_data = data.get("signature") or data.get("digitalSignature") or data.get("image") or ""

    if not signature_data:
        return jsonify({"message": "No signature data provided."}), 400

    try:
        profiles = supabase_rest("GET", "seniors", params={"user_id": f"eq.{user_id}", "select": "user_id", "limit": "1"})
        if not profiles:
            return jsonify({"message": "Senior profile not found."}), 404
        supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user_id}"}, payload={"signature": signature_data})
        users = supabase_rest("GET", SUPABASE_USERS_TABLE, params={"id": f"eq.{user_id}", "select": "*", "limit": "1"})
        if users:
            notify_profile(user_id, email=users[0].get("email"))
        return jsonify({"success": True, "message": "Digital signature saved successfully!",
                        "signature": signature_data, "user": _serialize_user(users[0]) if users else {}}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500



# ---------------------------------------------------------------------------
# Admin — Users & Transactions
# ---------------------------------------------------------------------------

ADMIN_ROLES = {"osca admin", "med admin", "super admin"}
MANAGED_ROLES = {"user", "senior", "senior citizen", "osca admin", "med admin", "health center", "super admin"}
ADMIN_ROLE_ALIASES = {"admin": "osca admin"}
MEDICAL_DESIGNATIONS = {"Doctor", "Nurse", "Encoder"}
HEALTH_CENTER_STAFF_ROLES = {"med admin", "health center"}
_ADMIN_EMAIL_RE = re.compile(r"^[^\s@,;()]+@[^\s@,;()]+\.[^\s@,;()]+$")


def _normalize_managed_role(raw_role):
    role = str(raw_role or "").strip().lower()
    return ADMIN_ROLE_ALIASES.get(role, role)


def _split_full_name(full_name: str) -> tuple[str, str]:
    parts = [part for part in str(full_name or "").strip().split() if part]
    if not parts:
        return "", ""
    if len(parts) == 1:
        return parts[0], ""
    return " ".join(parts[:-1]), parts[-1]


def _health_center_records(*, active_only):
    params = {
        "select": "id,name,address,is_active",
        "order": "name.asc",
    }
    if active_only:
        params["is_active"] = "eq.true"
    rows = supabase_rest("GET", "health_centers", params=params)
    return [row for row in (rows or []) if isinstance(row, dict)]


def _active_health_centers():
    return _health_center_records(active_only=True)


def _active_health_center_by_id(identifier):
    normalized_name = " ".join(str(identifier or "").split()).casefold()
    try:
        normalized_id = str(UUID(str(identifier)))
    except (AttributeError, TypeError, ValueError):
        normalized_id = None
    return next(
        (
            center for center in _active_health_centers()
            if (normalized_id and center.get("id") == normalized_id)
            or (
                normalized_name
                and " ".join(str(center.get("name") or "").split()).casefold() == normalized_name
            )
        ),
        None,
    )


@app.route("/api/health-centers", methods=["GET", "OPTIONS"])
def list_health_centers():
    if request.method == "OPTIONS":
        return ("", 204)
    session_response, status = current_session()
    if status != 200:
        return session_response, status
    try:
        centers = _active_health_centers()
        return jsonify({"healthCenters": [
            {"id": center["id"], "name": center["name"], "address": center.get("address") or ""}
            for center in centers
            if center.get("id") and center.get("name")
        ]}), 200
    except RuntimeError:
        app.logger.exception("Could not load active health centers")
        return jsonify({"message": "Could not load health centers. Please try again."}), 503


def _validate_medical_fields(
    role: str,
    designation_raw,
    health_center_id_raw,
    *,
    health_center_name_raw=None,
    existing=None,
    require_complete=False,
):
    designation = str(designation_raw).strip() if designation_raw is not None else None
    health_center_id = str(health_center_id_raw).strip() if health_center_id_raw is not None else None
    health_center_name = str(health_center_name_raw).strip() if health_center_name_raw is not None else None
    if designation == "":
        designation = None
    if health_center_id == "":
        health_center_id = None
    if health_center_name == "":
        health_center_name = None

    is_health_center_staff = role in HEALTH_CENTER_STAFF_ROLES
    if role != "med admin" and designation is not None:
        return None, None, None, "Medical designation can only be assigned to Med Admin accounts."
    if not is_health_center_staff:
        if health_center_id is not None or health_center_name is not None:
            return None, None, None, "A health center can only be assigned to health-center staff."
        return None, None, None, None

    effective_designation = designation if designation_raw is not None else (existing.get("medical_designation") if existing else None)
    if role == "med admin" and effective_designation is not None and effective_designation not in MEDICAL_DESIGNATIONS:
        return None, None, None, "Select a valid medical designation (Doctor, Nurse, or Encoder)."
    center_id = health_center_id if health_center_id_raw is not None else (
        existing.get("health_center_id") if existing else None
    )
    center_name = None
    if center_id:
        center = _active_health_center_by_id(center_id)
    else:
        legacy_name = health_center_name if health_center_name_raw is not None else (
            existing.get("health_center") if existing else None
        )
        normalized_name = str(legacy_name or "").strip().casefold()
        matching_centers = [
            item for item in _active_health_centers()
            if str(item.get("name") or "").strip().casefold() == normalized_name
        ] if normalized_name else []
        center = matching_centers[0] if len(matching_centers) == 1 else None
    if center_id and not center:
        return None, None, None, "Select an active health center."
    if center:
        center_id = str(center["id"])
        center_name = str(center["name"])

    if require_complete:
        if not center_id:
            return None, None, None, "Please select an assigned health center."

    return effective_designation if role == "med admin" else None, center_id, center_name, None


def write_audit_log(actor, action, entity_type, entity_id=None, details=None):
    actor_name = " ".join(filter(None, [actor.get("firstName"), actor.get("lastName")])) or actor.get("email")
    try:
        supabase_rest("POST", "audit_logs", payload={
            "actor_user_id": actor.get("id"),
            "actor_name": actor_name,
            "action": action,
            "entity_type": entity_type,
            "entity_id": str(entity_id) if entity_id is not None else None,
            "details": details or {},
        })
    except RuntimeError:
        app.logger.exception("Could not write audit log for %s", action)


def fetch_admin_rows(table, select="*"):
    return supabase_rest("GET", table, params={"select": select, "order": "created_at.desc"})


def require_admin_session(allowed_roles=ADMIN_ROLES):
    session, status = current_session()
    if status != 200:
        return None, (session, status)
    user = session.get_json().get("user", {})
    role = str(user.get("role") or "").strip().lower()
    if role not in allowed_roles:
        return None, (jsonify({"message": "Administrator access is required."}), 403)
    return user, None


def require_assigned_health_center_staff(*, allow_super_admin=False):
    allowed_roles = HEALTH_CENTER_STAFF_ROLES | ({"super admin"} if allow_super_admin else set())
    admin, error = require_admin_session(allowed_roles)
    if error:
        return None, None, error
    if str(admin.get("role") or "").strip().lower() == "super admin":
        return admin, None, None
    try:
        center_id = str(UUID(str(admin.get("healthCenterId") or "")))
    except (TypeError, ValueError):
        center_id = ""

    if not center_id:
        legacy_name = str(admin.get("healthCenter") or "").strip().casefold()
        legacy_aliases = {
            "aguho health center": "quintin de borja health center",
            "san pedro health center": "mayor moises r. flores health center",
            "santa ana health center": "mayor juan r. sanchez health center",
        }
        normalized_name = legacy_aliases.get(legacy_name, legacy_name)
        if normalized_name:
            try:
                matches = [
                    center for center in _health_center_records(active_only=False)
                    if str(center.get("name") or "").strip().casefold() == normalized_name
                    and center.get("id")
                ]
            except RuntimeError:
                app.logger.exception("Could not resolve legacy health-center assignment for account %s", admin.get("id"))
                return None, None, (jsonify({"message": "Could not verify this account's assigned health center."}), 503)
            if len(matches) == 1:
                try:
                    center_id = str(UUID(str(matches[0]["id"])))
                except (TypeError, ValueError):
                    center_id = ""
                if center_id:
                    try:
                        supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"id": f"eq.{admin.get('id')}"}, payload={
                            "health_center_id": center_id,
                            "health_center": matches[0]["name"],
                        })
                    except RuntimeError:
                        app.logger.warning("Could not persist the resolved health-center assignment for account %s", admin.get("id"))
                    admin["healthCenterId"] = center_id
                    admin["healthCenter"] = matches[0]["name"]

    if not center_id:
        return None, None, (
            jsonify({"message": "This account is missing a valid health-center assignment. Ask a Super Admin to reassign the account."}),
            403,
        )
    return admin, center_id, None


def _checkup_center_scope(center_id, assigned_name=None):
    """Include legacy check-up center keys for records belonging to this center."""
    if not center_id:
        return None
    scoped_ids = [str(center_id)]
    center_name = str(assigned_name or "").strip().casefold()
    try:
        centers = _health_center_records(active_only=False)
    except RuntimeError:
        centers = []
    for center in centers:
        if str(center.get("id") or "") == str(center_id):
            center_name = str(center.get("name") or assigned_name or "").strip().casefold()
            break
    legacy_aliases = {
        "aguho health center": "quintin de borja health center",
        "san pedro health center": "mayor moises r. flores health center",
        "santa ana health center": "mayor juan r. sanchez health center",
    }
    center_name = legacy_aliases.get(center_name, center_name)
    scoped_ids.extend(
        legacy_id for legacy_id, (legacy_name, _) in checkup_appointments.LEGACY_CENTERS.items()
        if legacy_name.strip().casefold() == center_name
    )
    return list(dict.fromkeys(scoped_ids))


@app.route("/api/emergency-reports", methods=["GET", "POST", "OPTIONS"])
def resident_emergency_reports():
    if request.method == "OPTIONS":
        return "", 204
    profile, error = require_admin_session({"user", "senior", "senior citizen"})
    if error:
        return error
    request.max_content_length = 8 * 1024 * 1024
    reports = emergency_reports
    params = {"user_id": f"eq.{profile['id']}", "select": reports.SUMMARY}
    try:
        if request.method == "GET":
            rows = supabase_rest("GET", reports.TABLE, params={**params, "order": "created_at.desc,id.desc", "limit": "10"})
            return jsonify({"reports": rows or [], "categories": reports.CATEGORIES})
        data = request.get_json(silent=True)
        key = data.get("requestKey") if isinstance(data, dict) else None
        if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_-]{12,80}", key):
            raise ValueError("I-refresh ang Emergency screen at subukan ulit.")
        details = reports.report_details(data)
        health_center_id = None
        details["reporter"] = " ".join(filter(None, (profile.get("firstName"), profile.get("lastName"))))
        details["registered_contact"] = str(profile.get("contact") or "")[:60]
        details["registered_address"] = " ".join(filter(None, (
            str(profile.get("address") or "").strip(),
            str(profile.get("addressSpecification") or "").strip(),
        )))[:400]
        details["contact"] = details["contact"] or details["registered_contact"]
        if reports.is_medical_report(details):
            center = reports.nearest_health_center(
                details["registered_address"], _active_health_centers(),
            )
            if not center:
                raise ValueError("Hindi matukoy ang pinakamalapit na health center mula sa address ng account. I-update muna ang address sa profile.")
            health_center_id = str(center["id"])
            details["healthCenterId"] = health_center_id
            details["healthCenterName"] = str(center.get("name") or "")
        attachments = reports.upload_attachments(profile["id"], key, data.get("attachments", []))
        details["attachments"] = attachments
        try:
            rows = supabase_rest("POST", reports.TABLE, params={"select": reports.SUMMARY}, payload={
                "user_id": profile["id"],
                "request_key": key,
                "details": details,
            })
        except RuntimeError:
            existing = supabase_rest("GET", reports.TABLE, params={**params, "request_key": f"eq.{key}"})
            if existing:
                return jsonify({"report": existing[0]}), 200
            reports.delete_attachments(attachments)
            raise
        try:
            staff = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
                "select": "id,role,health_center_id,health_center",
                "role": "in.(osca admin,med admin,health center)",
            }) or []
            if health_center_id:
                staff = [
                    member for member in staff
                    if str(member.get("role") or "").strip().lower() in HEALTH_CENTER_STAFF_ROLES
                    and str(member.get("health_center_id") or "") == health_center_id
                ]
            notify_emergency_push(
                [member.get("id") for member in staff],
                "🚨 BAGONG EMERGENCY ALERT",
                f"May bagong {reports.CATEGORIES[details['category']]} report. Buksan ang pila ng emergency sa AUREA.",
            )
        except RuntimeError:
            app.logger.warning("Could not load emergency alert recipients.")
        return jsonify({"report": rows[0]}), 201
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError as exc:
        app.logger.error("Emergency report storage request failed")
        storage_error = str(exc).lower()
        if "referred_to" in storage_error or "emergency_reports_status_check" in storage_error:
            message = "Hindi pa naka-set up ang emergency report system. Ipa-apply sa administrator ang migration 049 sa Supabase."
        elif request.method == "GET":
            message = "Hindi ma-load ang mga dating report. Subukang i-refresh o gumawa ng bagong report."
        else:
            message = "Hindi ma-save ngayon ang report. Kung kailangan ng agarang tulong, tumawag sa 911."
        return jsonify({"message": message}), 503


@app.route("/api/emergency-reports/staff", methods=["GET", "OPTIONS"], defaults={"report_id": None})
@app.route("/api/emergency-reports/staff/<uuid:report_id>", methods=["GET", "PATCH", "OPTIONS"])
def staff_emergency_reports(report_id):
    if request.method == "OPTIONS":
        return "", 204
    admin, error = require_admin_session({"osca admin", "med admin", "health center", "super admin"})
    if error:
        return error
    reports = emergency_reports
    try:
        role = str(admin.get("role") or "").strip().lower()
        assigned_center_id = None
        assigned_center_name = str(admin.get("healthCenter") or "").strip()
        assigned_center_address = None
        if role in HEALTH_CENTER_STAFF_ROLES:
            admin, assigned_center_id, assignment_error = require_assigned_health_center_staff()
            if assignment_error:
                return assignment_error
            assigned_center_name = str(admin.get("healthCenter") or "").strip()
            if not assigned_center_name:
                center = _active_health_center_by_id(assigned_center_id)
                assigned_center_name = str((center or {}).get("name") or "")
            else:
                center = next((
                    item for item in _health_center_records(active_only=False)
                    if str(item.get("id") or "") == assigned_center_id
                ), None)
            assigned_center_address = str((center or {}).get("address") or "")
        if report_id is None:
            offset = max(0, request.args.get("offset", default=0, type=int))
            query = {
                "select": f"{reports.SUMMARY},reporter:details->>reporter,report_health_center_id:details->>healthCenterId,registered_address:details->>registered_address,resident:users(address,address_specification)",
                "status": "neq.Closed", "order": "created_at.desc,id.desc",
                "limit": "26" if role not in HEALTH_CENTER_STAFF_ROLES else "100",
                "offset": str(offset) if role not in HEALTH_CENTER_STAFF_ROLES else "0",
            }
            if role in HEALTH_CENTER_STAFF_ROLES:
                query["details->>category"] = f"in.({','.join(sorted(reports.MEDICAL_CATEGORIES))})"
            elif role == "super admin":
                query.pop("status", None)
            else:
                query["details->>category"] = f"not.in.({','.join(sorted(reports.MEDICAL_CATEGORIES))})"
            if role in HEALTH_CENTER_STAFF_ROLES:
                accessible = []
                source_offset = 0
                exhausted = False
                while len(accessible) < offset + 26 and not exhausted:
                    query["offset"] = str(source_offset)
                    page = supabase_rest("GET", reports.TABLE, params=query) or []
                    for row in page:
                        authorization_view = {
                            **row,
                            "resident": row.get("resident"),
                            "details": {
                                "category": row.get("category"),
                                "healthCenterId": row.get("report_health_center_id"),
                                "registered_address": row.get("registered_address"),
                            },
                        }
                        if reports.staff_can_access_report(role, authorization_view) and reports.report_is_for_assigned_center(
                            authorization_view, assigned_center_id, assigned_center_name, assigned_center_address,
                        ):
                            row.pop("report_health_center_id", None)
                            row.pop("registered_address", None)
                            row.pop("resident", None)
                            accessible.append(row)
                    exhausted = len(page) < 100
                    source_offset += len(page)
                return jsonify({
                    "reports": accessible[offset:offset + 25],
                    "hasMore": len(accessible) > offset + 25 or not exhausted,
                    "categories": reports.CATEGORIES,
                })
            rows = supabase_rest("GET", reports.TABLE, params=query) or []
            rows = [row for row in rows if reports.staff_can_access_report(role, row)]
            for row in rows:
                row.pop("report_health_center_id", None)
                row.pop("registered_address", None)
                row.pop("resident", None)
            return jsonify({"reports": rows[:25], "hasMore": len(rows) > 25, "categories": reports.CATEGORIES})
        params = {"id": f"eq.{report_id}"}
        rows = supabase_rest("GET", reports.TABLE, params={**params, "select": "*,resident:users(address,address_specification)"})
        if not rows:
            return jsonify({"message": "Hindi makita ang report."}), 404
        report = rows[0]
        if not reports.staff_can_access_report(admin.get("role"), report):
            return jsonify({"message": "Hindi makita ang report."}), 404
        if role in HEALTH_CENTER_STAFF_ROLES and not reports.report_is_for_assigned_center(
            report, assigned_center_id, assigned_center_name, assigned_center_address,
        ):
            return jsonify({"message": "Hindi makita ang report."}), 404
        report.pop("resident", None)
        if request.method == "GET":
            details = report.get("details") if isinstance(report.get("details"), dict) else {}
            details["attachments"] = reports.signed_attachments(details.get("attachments", []))
            report["details"] = details
            return jsonify({"report": report})
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise ValueError("Ilagay ang status ng report.")
        status = data.get("status")
        referred_to = data.get("referred_to", report.get("referred_to") or "")
        note = data.get("note", report.get("review_note") or "")
        if status not in reports.STATUSES:
            raise ValueError("Pumili ng wastong status ng report.")
        if not isinstance(referred_to, str) or len(referred_to) > 100:
            raise ValueError("Hanggang 100 character lamang ang opisina o department.")
        if status == "Referred" and not referred_to.strip():
            raise ValueError("Ilagay kung saang opisina o department ire-refer ang kaso.")
        if not isinstance(note, str) or len(note) > 500 or (status == "Closed" and not note.strip()):
            raise ValueError("Ilagay ang follow-up note bago isara ang report. Hanggang 500 characters.")
        update = {
            "status": status,
            "referred_to": referred_to.strip() or None,
            "review_note": note.strip() or None,
        }
        supabase_rest("PATCH", reports.TABLE, params={**params, "status": f"eq.{report['status']}"}, payload=update)
        updated = supabase_rest("GET", reports.TABLE, params={**params, "select": reports.SUMMARY})
        if not updated or any(updated[0].get(key) != value for key, value in update.items()):
            return jsonify({"message": "Nagbago na ang status. I-refresh ang listahan."}), 409
        return jsonify({"report": updated[0]})
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError:
        app.logger.error("Emergency report staff queue storage request failed")
        return jsonify({"message": "Hindi ma-process ngayon ang report. Subukan ulit."}), 503


@app.route("/api/checkup-appointments", methods=["GET", "POST", "OPTIONS"])
def resident_checkup_appointments():
    if request.method == "OPTIONS":
        return "", 204
    profile, error = require_admin_session({"user", "senior", "senior citizen"})
    if error:
        return error
    request.max_content_length = 64 * 1024
    appointments = checkup_appointments
    params = {"user_id": f"eq.{profile['id']}", "select": appointments.SUMMARY, "order": "created_at.desc", "limit": "1"}
    try:
        rows = supabase_rest("GET", appointments.TABLE, params=params)
        latest = rows[0] if rows else None
        if request.method == "GET":
            centers = _health_center_records(active_only=False)
            center_names = {
                str(center.get("id")): str(center.get("name"))
                for center in centers
                if center.get("id") and center.get("name")
            }
            if latest:
                latest["center_name"] = center_names.get(
                    str(latest.get("center_id") or ""),
                    checkup_appointments.legacy_center_name(latest.get("center_id")),
                )
            return jsonify({
                "appointment": latest,
                "centers": [
                    {
                        "id": center["id"],
                        "name": center["name"],
                        "address": center.get("address") or "",
                        "area": center.get("address") or "",
                    }
                    for center in centers
                    if center.get("id") and center.get("name") and center.get("is_active")
                ],
                "eligibilityMessage": senior_service_eligibility_message(profile, supabase_rest),
            })
        if latest and latest["status"] in appointments.OPEN:
            return jsonify({"message": "May active check-up request ka na. I-check ang status nito."}), 409
        eligibility_message = senior_service_eligibility_message(profile, supabase_rest)
        if eligibility_message:
            return jsonify({"message": eligibility_message}), 403
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise ValueError("Pakikumpleto ang check-up form.")
        requested_center_id = data.get("centerId")
        if not isinstance(requested_center_id, str):
            raise ValueError("Piliin ang health center para sa barangay mo.")
        center = _active_health_center_by_id(requested_center_id)
        if not center:
            raise ValueError("Piliin ang isang aktibong health center.")
        center_id = str(center["id"])
        details = appointments.patient_details(data)
        details["dateOfBirth"] = profile["dob"]
        app.logger.info("TEMP check-up appointment center_id=%s", center_id)
        try:
            rows = supabase_rest("POST", appointments.TABLE, params={"select": appointments.SUMMARY}, payload={
                "user_id": profile["id"],
                "center_id": center_id,
                "details": details,
            })
        except RuntimeError:
            existing = supabase_rest("GET", appointments.TABLE, params={**params, "status": "in.(Pending,Confirmed)"})
            if existing:
                return jsonify({"appointment": existing[0]}), 200
            raise
        created = rows[0]
        write_audit_log(profile, "submitted check-up appointment", "checkup_appointment", created.get("id"), {
            "status": created.get("status", "Pending"), "center_id": center_id,
        })
        return jsonify({"appointment": created}), 201
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError:
        app.logger.error("Check-up appointment storage request failed")
        return jsonify({"message": "Hindi ma-process ngayon ang check-up request. Subukan ulit."}), 503


@app.route("/api/checkup-appointments/staff", methods=["GET", "OPTIONS"], defaults={"appointment_id": None})
@app.route("/api/checkup-appointments/staff/<uuid:appointment_id>", methods=["GET", "PATCH", "OPTIONS"])
def staff_checkup_appointments(appointment_id):
    if request.method == "OPTIONS":
        return "", 204
    admin, assigned_center_id, error = require_assigned_health_center_staff(allow_super_admin=True)
    if error:
        return error
    role = str(admin.get("role") or "").strip().lower()
    if role == "super admin" and request.method == "PATCH":
        return jsonify({"message": "Super Admin can view check-up appointments but cannot update them."}), 403
    center_scope = _checkup_center_scope(assigned_center_id, admin.get("healthCenter"))
    appointments = checkup_appointments
    try:
        if appointment_id is None:
            offset = max(0, request.args.get("offset", default=0, type=int))
            query = {
                "select": f"{appointments.SUMMARY},name:details->>name", "status": "in.(Pending,Confirmed)",
                "order": "created_at.asc,id.asc", "limit": "26", "offset": str(offset),
            }
            if center_scope:
                query["center_id"] = f"in.({','.join(center_scope)})"
            rows = supabase_rest("GET", appointments.TABLE, params=query) or []
            center_names = {
                str(center.get("id")): str(center.get("name") or "")
                for center in _health_center_records(active_only=False)
                if center.get("id")
            }
            for row in rows:
                row["center_name"] = center_names.get(str(row.get("center_id") or "")) or checkup_appointments.legacy_center_name(row.get("center_id"))
            centers = [center for center in _active_health_centers() if center.get("id") and center.get("name")]
            if assigned_center_id:
                centers = [center for center in centers if str(center.get("id")) == assigned_center_id]
            return jsonify({
                "appointments": rows[:25],
                "hasMore": len(rows) > 25,
                "centers": [
                    {"id": center["id"], "name": center["name"], "area": center.get("address") or ""}
                    for center in centers
                ],
            })
        params = {"id": f"eq.{appointment_id}"}
        if center_scope:
            params["center_id"] = f"in.({','.join(center_scope)})"
        rows = supabase_rest("GET", appointments.TABLE, params=params)
        if not rows:
            return jsonify({"message": "Hindi makita ang appointment."}), 404
        current = rows[0]
        if request.method == "GET":
            current["center_name"] = next((
                str(center.get("name")) for center in _health_center_records(active_only=False)
                if str(center.get("id") or "") == str(current.get("center_id") or "")
            ), None) or checkup_appointments.legacy_center_name(current.get("center_id"))
            return jsonify({"appointment": current})
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise ValueError("Piliin ang bagong status ng appointment.")
        status, note = data.get("status"), data.get("note", "")
        allowed = {"Pending": ("Confirmed", "Cancelled"), "Confirmed": ("Completed", "Cancelled")}
        if status not in allowed.get(current["status"], ()):
            return jsonify({"message": "Nagbago na ang status. I-refresh ang appointment list."}), 409
        if not isinstance(note, str) or len(note) > 500 or (status == "Cancelled" and not note.strip()):
            raise ValueError("Ilagay ang dahilan ng cancellation. Hanggang 500 characters ang note.")
        update = {"status": status, "review_note": note.strip() or None}
        if status == "Confirmed":
            update["scheduled_at"] = appointments.schedule(data.get("date"), data.get("time"))
        if status == "Completed" and datetime.fromisoformat(current["scheduled_at"]) > datetime.now(timezone.utc):
            raise ValueError("Hindi pa nagsisimula ang naka-schedule na appointment.")
        supabase_rest("PATCH", appointments.TABLE, params={**params, "status": f"eq.{current['status']}"}, payload=update)
        updated = supabase_rest("GET", appointments.TABLE, params={**params, "select": appointments.SUMMARY})
        if not updated or any(updated[0].get(key) != value for key, value in update.items() if key != "scheduled_at"):
            return jsonify({"message": "Nagbago na ang status. I-refresh ang appointment list."}), 409
        if status == "Confirmed" and datetime.fromisoformat(updated[0]["scheduled_at"]) != datetime.fromisoformat(update["scheduled_at"]):
            return jsonify({"message": "Nagbago na ang schedule. I-refresh ang appointment list."}), 409
        write_audit_log(admin, "updated check-up appointment", "checkup_appointment", appointment_id, {
            "status": status, "center_id": current.get("center_id"),
            "scheduled_at": updated[0].get("scheduled_at"),
        })
        return jsonify({"appointment": updated[0]})
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError:
        app.logger.error("Check-up staff queue storage request failed")
        return jsonify({"message": "Hindi ma-process ngayon ang appointment. Subukan ulit."}), 503


@app.route("/api/checkup-appointments/staff/records", methods=["GET", "OPTIONS"])
def staff_checkup_records():
    if request.method == "OPTIONS":
        return ("", 204)
    admin, assigned_center_id, error = require_assigned_health_center_staff(allow_super_admin=True)
    if error:
        return error
    center_scope = _checkup_center_scope(assigned_center_id, admin.get("healthCenter"))
    try:
        center_names = {
            str(center.get("id")): str(center.get("name"))
            for center in _health_center_records(active_only=False)
            if center.get("id") and center.get("name")
        }
        records = []
        while True:
            query = {
                "select": "id,center_id,status,scheduled_at,review_note,created_at,details",
                "order": "created_at.desc,id.desc", "limit": "100", "offset": str(len(records)),
            }
            if center_scope:
                query["center_id"] = f"in.({','.join(center_scope)})"
            page = supabase_rest("GET", checkup_appointments.TABLE, params=query) or []
            records.extend(page)
            if len(page) < 100:
                break
        result = []
        for row in records:
            details = row.get("details") if isinstance(row.get("details"), dict) else {}
            result.append({
                "id": row.get("id"),
                "name": str(details.get("name") or "Senior citizen"),
                "center": center_names.get(
                    str(row.get("center_id") or ""),
                    checkup_appointments.legacy_center_name(row.get("center_id"))
                    or row.get("center_id")
                    or "Health center",
                ),
                "status": row.get("status") or "Pending",
                "scheduled_at": row.get("scheduled_at"),
                "created_at": row.get("created_at"),
                "reason": details.get("reasonForConsultation") or "",
                "findings": row.get("review_note") or "",
            })
        return jsonify({"records": result}), 200
    except RuntimeError:
        app.logger.exception("Could not load check-up records for Medical Admin")
        return jsonify({"message": "Hindi ma-load ang check-up records ngayon."}), 503


OSCA_DOCUMENT_SERVICES = {
    "physical-id": (physical_ids, ("Pending", "Ready for pickup"), None),
    "philhealth": (philhealth_applications, ("Pending", "Endorsed"), "coverage"),
    "purchase-booklet": (purchase_booklet_applications, ("Pending", "Ready for pickup"), None),
    "osca-transfer": (osca_transfer_applications, ("Pending", "Ready for pickup", "Released"), "transfer"),
    "financial-assistance": (financial_assistance, ("Pending", "Endorsed", "Ready for pickup"), None),
}
OSCA_DOCUMENT_ROUTE = '/api/<any("physical-id",philhealth,"purchase-booklet","osca-transfer","financial-assistance"):service>'


@app.route(OSCA_DOCUMENT_ROUTE, methods=["GET", "POST", "OPTIONS"])
def osca_document_application(service):
    if request.method == "OPTIONS":
        return "", 204
    profile, error = require_admin_session({"user", "senior", "senior citizen"})
    if error:
        return error
    request.max_content_length = 9 * 1024 * 1024
    data = request.get_json(silent=True) if request.method == "POST" else request.args
    if data is None or not hasattr(data, "get"):
        return jsonify({"message": "Ilagay ang mga detalye ng application mo."}), 400
    application_service, open_statuses, fixed_type = OSCA_DOCUMENT_SERVICES[service]
    table = application_service.TABLE
    financial = service == "financial-assistance"
    request_type = fixed_type or data.get("requestType", "medical" if financial else "new")
    request_types = financial_assistance.REQUEST_TYPES if financial else physical_ids.REQUEST_TYPES
    if not fixed_type and (not isinstance(request_type, str) or request_type not in request_types):
        return jsonify({"message": "Piliin ang uri ng application mo."}), 400
    representative = data.get("representative", "")
    if not isinstance(representative, str) or len(representative) > 160:
        return jsonify({"message": "Ilagay ang pangalan ng immediate family member na pinapayagan mong mag-apply."}), 400
    representative = representative.strip()
    if service == "financial-assistance" and representative:
        return jsonify({"message": "Gamitin ang sariling account ng applicant para i-submit ito."}), 400
    represented = data.get("represented") == "true" if request.method == "GET" else bool(representative)
    if service == "physical-id":
        try:
            senior_rows = supabase_rest("GET", "seniors", params={
                "user_id": f"eq.{profile['id']}",
                "select": "birth_certificate",
                "limit": "1",
            }) or []
        except RuntimeError:
            app.logger.exception("Physical ID application could not load the senior's PSA birth certificate")
            return jsonify({"message": "Hindi ma-load ang PSA birth certificate sa senior profile. Subukan ulit."}), 503
        profile["birthcert"] = senior_rows[0].get("birth_certificate") if senior_rows else None
    if service == "philhealth":
        requirements, reused = philhealth_applications.requirement_check(profile, represented)
    elif service == "purchase-booklet":
        requirements, reused = purchase_booklet_applications.requirement_check(profile, represented)
    elif service == "osca-transfer":
        requirements, reused = osca_transfer_applications.requirement_check(profile, represented)
    elif financial:
        requirements, reused = financial_assistance.requirement_check(profile, request_type)
    else:
        requirements, reused = physical_ids.requirement_check(profile, request_type, represented)
    params = {
        "user_id": f"eq.{profile['id']}", "select": physical_ids.SUMMARY,
        "order": "created_at.desc", "limit": "1",
    }
    try:
        rows = supabase_rest("GET", table, params=params)
        latest = rows[0] if rows else None
        if service == "physical-id":
            requirements["hasPriorApplication"] = bool(latest)
            if (
                request.method == "POST"
                and request_type == "new"
                and latest
                and not (latest.get("status") == "Returned" and latest.get("request_type") == "new")
            ):
                return jsonify({"message": "May nauna ka nang Physical ID application. Piliin ang replacement request para sa nawala o lumang card."}), 409
        eligibility_message = senior_service_eligibility_message(profile, supabase_rest)
        if eligibility_message:
            requirements["eligibilityMessage"] = eligibility_message
        retained = {}
        previous_destination = None
        previous_beneficiary = None
        if latest and latest["status"] == "Returned" and latest["request_type"] == request_type:
            select = "attachments"
            if service == "osca-transfer":
                select += ",destination:applicant->>destination"
            elif service == "philhealth":
                select += "," + ",".join((*philhealth_applications.FORM_COLUMNS.values(), "mailing_same_as_permanent", "mobile_same_as_profile"))
            elif financial and request_type == "burial":
                select += ",beneficiary:applicant->>beneficiary"
            previous = supabase_rest("GET", table, params={
                "id": f"eq.{latest['id']}", "user_id": params["user_id"], "select": select,
            })
            if previous:
                previous_destination = previous[0].get("destination")
                previous_beneficiary = previous[0].get("beneficiary")
                if service == "philhealth":
                    dependent_rows = supabase_rest("GET", "philhealth_application_dependents", params={
                        "application_id": f"eq.{latest['id']}", "select": "*", "order": "dependent_number.asc",
                    })
                    requirements["formDefaults"].update(philhealth_applications.form_from_columns(previous[0], dependent_rows))
                retained = {
                    key: document for key, document in previous[0]["attachments"].items()
                    if key not in {"authorization", "representative_id"} and document.get("jpeg")
                }
        if service == "philhealth" and not (latest and latest["status"] in open_statuses) and "government_id" not in retained:
            try:
                released = supabase_rest("GET", physical_ids.TABLE, params={
                    **params, "status": "eq.Released", "select": "government_id:attachments->government_id",
                })
            except RuntimeError as exc:
                if "Could not find the table 'public.physical_id_applications'" not in str(exc):
                    raise
                released = []
            if released and (released[0].get("government_id") or {}).get("jpeg"):
                retained["government_id"] = released[0]["government_id"]
        if request.method == "GET":
            for document in requirements["documents"]:
                document["previouslyAttached"] = not document["onFile"] and document["key"] in retained
            if previous_destination:
                requirements["previousDestination"] = previous_destination
            if previous_beneficiary:
                requirements["previousBeneficiary"] = previous_beneficiary
            feedback = None
            if latest:
                feedback_rows = supabase_rest("GET", "service_feedback", params={
                    "user_id": f"eq.{profile['id']}", "service_key": f"eq.{service}",
                    "service_record_id": f"eq.{latest['id']}",
                    "select": "rating,comments,created_at", "limit": "1",
                })
                feedback = feedback_rows[0] if feedback_rows else None
            return jsonify({"requirements": requirements, "application": latest, "feedback": feedback})
        if latest and latest["status"] in open_statuses:
            prior_feedback = supabase_rest("GET", "service_feedback", params={
                "user_id": f"eq.{profile['id']}", "service_key": f"eq.{service}",
                "service_record_id": f"eq.{latest['id']}",
                "select": "id", "limit": "1",
            })
            if not prior_feedback:
                return jsonify({"message": "May application ka na para sa serbisyong ito. I-check ang status nito."}), 409
        if requirements["eligibilityMessage"]:
            return jsonify({"message": requirements["eligibilityMessage"]}), 403
        if requirements["missingProfile"]:
            raise ValueError("Kumpletuhin muna ang kulang na detalye sa profile.")
        if requirements["needsSignature"]:
            raise ValueError("Lagyan muna ng pirma ang Digital ID mo.")
        philhealth_form = None
        if service == "philhealth":
            philhealth_form = data.get("philhealthForm")
            if not isinstance(philhealth_form, dict):
                raise ValueError("Kumpletuhin muna ang digital PhilHealth form.")
            if len(str(philhealth_form).encode("utf-8")) > 24000:
                raise ValueError("Masyadong mahaba ang mga detalye ng PhilHealth form.")
            if any(not isinstance(key, str) or not isinstance(value, str) or len(value) > 1800 for key, value in philhealth_form.items()):
                raise ValueError("Suriin ang mga inilagay sa PhilHealth form.")
            philhealth_applications.normalize_purpose(philhealth_form)
            required_form_fields = ("purpose", "lastName", "firstName", "dateOfBirth", "sex", "civilStatus", "citizenship", "permanentAddress", "mobileNumber", "memberType")
            if any(not str(philhealth_form.get(key) or "").strip() for key in required_form_fields):
                raise ValueError("Punan ang mga kailangang detalye sa digital PhilHealth form.")
            if philhealth_form.get("purpose") == "Updating / Amendment" and not re.fullmatch(r"\d{12}", str(philhealth_form.get("philHealthNumber") or "")):
                raise ValueError("Ilagay ang 12-digit na kasalukuyan mong PhilHealth identification number para sa updating o amendment.")
            if philhealth_form.get("purpose") == "Updating / Amendment":
                checked_changes = [key for key in philhealth_applications.AMENDMENT_FIELD_PAIRS if philhealth_form.get(key) == "true"]
                if not checked_changes:
                    raise ValueError("Piliin kung anong impormasyon ang ia-update o itatama.")
                if any(not str(philhealth_form.get(field) or "").strip() for key in checked_changes for field in philhealth_applications.AMENDMENT_FIELD_PAIRS[key]):
                    raise ValueError("Punan ang FROM at TO para sa bawat napiling pagbabago.")
        beneficiary = data.get("beneficiary")
        if financial and request_type == "burial" and (
            not isinstance(beneficiary, str) or not beneficiary.strip() or len(beneficiary) > 160
        ):
            raise ValueError("Ilagay ang buong pangalan ng yumaong senior citizen.")
        if financial and request_type == "burial" and beneficiary.strip() != previous_beneficiary:
            retained.pop("death_certificate", None)
            retained.pop("deceased_id", None)
        destination = data.get("destination")
        if service == "osca-transfer":
            if not isinstance(destination, str) or not destination.strip() or len(destination) > 400:
                raise ValueError("Ilagay ang kumpletong bagong address, kasama ang barangay at lungsod o munisipalidad.")
            destination = destination.strip()
            if destination != previous_destination:
                retained.pop("transfer_residency", None)
        attachments = physical_ids.application_attachments(requirements, reused, retained, data.get("attachments"))
        applicant = physical_ids.applicant_snapshot(profile, representative)
        if service != "physical-id":
            applicant.pop("signature", None)
        if service == "philhealth":
            applicant["indigency_declared"] = True
            # Keep the complete form in the JSON snapshot as well as dedicated
            # columns. This preserves submissions on deployments where the
            # newer PhilHealth column/dependent migrations have not been applied.
            applicant["philhealthForm"] = philhealth_form
        if service == "osca-transfer":
            applicant["destination"] = destination
        if financial and request_type == "burial":
            applicant["beneficiary"] = beneficiary.strip()
        try:
            payload = {
                "user_id": profile["id"],
                "request_type": request_type,
                "applicant": applicant,
                "attachments": attachments,
            }
            if service == "philhealth":
                column_payload = {**payload, **philhealth_applications.form_to_columns(philhealth_form)}
                try:
                    rows = supabase_rest("POST", table, params={"select": physical_ids.SUMMARY}, payload=column_payload)
                except RuntimeError as exc:
                    message = str(exc).lower()
                    if "column" not in message or ("schema cache" not in message and "does not exist" not in message):
                        raise
                    app.logger.warning("PhilHealth form columns are unavailable; saving the form in the application JSON snapshot.")
                    rows = supabase_rest("POST", table, params={"select": physical_ids.SUMMARY}, payload=payload)
            else:
                rows = supabase_rest("POST", table, params={"select": physical_ids.SUMMARY}, payload=payload)
            if service == "philhealth":
                dependent_rows = philhealth_applications.dependent_rows_from_form(philhealth_form, rows[0]["id"])
                if dependent_rows:
                    try:
                        supabase_rest("POST", "philhealth_application_dependents", payload=dependent_rows)
                    except RuntimeError as exc:
                        message = str(exc).lower()
                        if "philhealth_application_dependents" in message and (
                            "could not find the table" in message or "does not exist" in message
                        ):
                            app.logger.warning("PhilHealth dependents table is unavailable; dependent details remain in the saved form JSON.")
                        else:
                            supabase_rest("DELETE", table, params={"id": f"eq.{rows[0]['id']}"})
                            raise
        except RuntimeError:
            existing = supabase_rest("GET", table, params={
                **params, "status": f"in.({','.join(open_statuses)})",
            })
            if existing:
                return jsonify({"application": existing[0]}), 200
            raise
        return jsonify({"application": rows[0]}), 201
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError:
        app.logger.exception("OSCA document application request failed")
        return jsonify({"message": "Hindi ma-process ngayon ang application mo. Subukan ulit."}), 503


@app.route(f"{OSCA_DOCUMENT_ROUTE}/admin", methods=["GET", "OPTIONS"], defaults={"application_id": None})
@app.route(f"{OSCA_DOCUMENT_ROUTE}/admin/<uuid:application_id>", methods=["GET", "PATCH", "OPTIONS"])
def review_osca_document_application(service, application_id):
    if request.method == "OPTIONS":
        return "", 204
    _, error = require_admin_session({"osca admin"} if service == "financial-assistance" else {"osca admin", "super admin"})
    if error:
        return error
    application_service, _, _ = OSCA_DOCUMENT_SERVICES[service]
    table = application_service.TABLE
    transitions = application_service.TRANSITIONS
    try:
        if application_id is None:
            offset = request.args.get("offset", default=0, type=int)
            if offset < 0:
                return jsonify({"message": "Invalid request queue page."}), 400
            queue_statuses = (
                ("Pending", "Endorsed", "Returned")
                if service == "philhealth"
                else tuple(dict.fromkeys(
                    [*transitions, *(status for next_statuses in transitions.values() for status in next_statuses)]
                ))
            )
            summary_fields = f"{physical_ids.SUMMARY},first_name:applicant->>firstName,last_name:applicant->>lastName"
            if service == "philhealth":
                summary_fields += ",middle_name:applicant->>middleName,osca_id_number:applicant->>oscaIdNumber,representative:applicant->>representative,purpose"
            rows = supabase_rest("GET", table, params={
                "select": summary_fields,
                "order": "created_at.desc,id.desc", "limit": "51", "offset": str(offset),
                "status": f"in.({','.join(queue_statuses)})",
            })
            return jsonify({"applications": rows[:50], "hasMore": len(rows) > 50})
        params = {"id": f"eq.{application_id}"}
        rows = supabase_rest("GET", table, params=params)
        if not rows:
            return jsonify({"message": "Application not found."}), 404
        record = rows[0]
        if request.method == "GET":
            if service == "philhealth":
                try:
                    dependents = supabase_rest("GET", "philhealth_application_dependents", params={
                        "application_id": f"eq.{record['id']}", "select": "*", "order": "dependent_number.asc",
                    })
                except RuntimeError as exc:
                    message = str(exc).lower()
                    if "philhealth_application_dependents" not in message or (
                        "could not find the table" not in message and "does not exist" not in message
                    ):
                        raise
                    dependents = []
                stored_form = (record.get("applicant") or {}).get("philhealthForm")
                column_form = philhealth_applications.form_from_columns(record, dependents)
                record.setdefault("applicant", {})["philhealthForm"] = (
                    column_form if column_form.get("purpose") else stored_form or column_form
                )
            return jsonify({"application": record})
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({"message": "Enter a review decision."}), 400
        status, note = data.get("status"), data.get("note", "")
        if not isinstance(status, str) or status not in transitions.get(record["status"], set()):
            return jsonify({"message": "This application status has changed. Refresh the queue."}), 409
        if not isinstance(note, str) or len(note) > 500 or (status != "Released" and not note.strip()):
            return jsonify({"message": "Enter a review note with the next steps or corrections needed."}), 400
        supabase_rest("PATCH", table, params={**params, "status": f"eq.{record['status']}"}, payload={
            "status": status, "review_note": note.strip() or None,
        })
        updated = supabase_rest("GET", table, params={**params, "select": "status"})
        if not updated or updated[0]["status"] != status:
            return jsonify({"message": "This application status has changed. Refresh the queue."}), 409
        return jsonify({"message": "Application updated."})
    except RuntimeError:
        app.logger.exception("OSCA document application review request failed")
        return jsonify({"message": "Unable to load or review requests. Please try again."}), 503


@app.route("/api/philhealth/admin/<uuid:application_id>/pmrf-pdf", methods=["GET", "OPTIONS"])
def export_philhealth_pmrf(application_id):
    if request.method == "OPTIONS":
        return "", 204
    _, error = require_admin_session({"osca admin", "super admin"})
    if error:
        return error
    try:
        rows = supabase_rest("GET", philhealth_applications.TABLE, params={"id": f"eq.{application_id}"})
        if not rows:
            return jsonify({"message": "PhilHealth application not found."}), 404
        try:
            dependents = supabase_rest("GET", "philhealth_application_dependents", params={
                "application_id": f"eq.{application_id}", "select": "*", "order": "dependent_number.asc",
            })
        except RuntimeError as exc:
            message = str(exc).lower()
            if "philhealth_application_dependents" not in message or (
                "could not find the table" not in message and "does not exist" not in message
            ):
                raise
            dependents = []
        form = philhealth_applications.form_from_columns(rows[0], dependents)
        if not form.get("purpose"):
            form = (rows[0].get("applicant") or {}).get("philhealthForm") or form
        linked_users = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
            "id": f"eq.{rows[0]['user_id']}",
            "select": "id,first_name,middle_name,last_name,dob,gender,address,avatar_url,signature,created_at",
            "limit": "1",
        })
        user_signature = linked_users[0].get("signature") if linked_users else None
        linked_users = with_senior_fields(linked_users, supabase_rest) if linked_users else []
        linked_user = linked_users[0] if linked_users else {}
        signature = linked_user.get("signature") or linked_user.get("digital_signature") or user_signature
        if not signature:
            app.logger.warning(
                "PhilHealth PMRF export has no saved signature for applicant user_id=%s",
                rows[0].get("user_id"),
            )
        if SUPABASE_URL and isinstance(signature, str) and signature.startswith(SUPABASE_URL + "/storage/"):
            # Resolve older storage-backed signatures for the PDF renderer, but
            # only fetch from this application's own Supabase storage host.
            try:
                response = requests.get(signature, headers={
                    "apikey": SUPABASE_SERVICE_ROLE_KEY,
                    "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
                }, timeout=10)
                content_type = response.headers.get("Content-Type", "").split(";", 1)[0]
                if response.ok and content_type in {"image/png", "image/jpeg", "image/gif", "image/webp"} and len(response.content) <= 5_000_000:
                    signature = f"data:{content_type};base64," + base64.b64encode(response.content).decode("ascii")
            except requests.RequestException:
                app.logger.exception("PhilHealth PMRF signature image could not be loaded")
        avatar_bytes = None
        avatar_url = str(linked_user.get("avatar_url") or "").strip()
        if avatar_url.startswith("data:image/"):
            try:
                avatar_bytes = base64.b64decode(avatar_url.split(",", 1)[1], validate=True)
            except (ValueError, IndexError):
                avatar_bytes = None
        elif avatar_url:
            ok_photo, ref_bytes, _ = _fetch_user_reference_photo(avatar_url, rows[0]["user_id"])
            if ok_photo and ref_bytes:
                avatar_bytes = ref_bytes
        applicant = {
            **(rows[0].get("applicant") or {}),
            "id": linked_user.get("id") or rows[0].get("user_id"),
            "firstName": (rows[0].get("applicant") or {}).get("firstName") or linked_user.get("first_name") or "",
            "middleName": (rows[0].get("applicant") or {}).get("middleName") or linked_user.get("middle_name") or "",
            "lastName": (rows[0].get("applicant") or {}).get("lastName") or linked_user.get("last_name") or "",
            "dob": (rows[0].get("applicant") or {}).get("dob") or linked_user.get("dob") or "",
            "gender": (rows[0].get("applicant") or {}).get("gender") or linked_user.get("gender") or "",
            "address": (rows[0].get("applicant") or {}).get("address") or linked_user.get("address") or "",
            "createdAt": (rows[0].get("applicant") or {}).get("createdAt") or linked_user.get("created_at") or "",
            "oscaIdNumber": linked_user.get("osca_id_number") or (rows[0].get("applicant") or {}).get("oscaIdNumber") or "",
            "avatarBytes": avatar_bytes,
            "signature": signature,
        }
        applicant_name = " ".join(filter(None, (
            str(applicant.get("firstName") or "").strip(),
            str(applicant.get("middleName") or "").strip(),
            str(applicant.get("lastName") or "").strip(),
            str(applicant.get("nameExtension") or "").strip(),
        )))
        output = philhealth_pmrf_pdf.generate_pmrf_pdf(
            form, signature, rows[0].get("created_at"), applicant_name,
            attachments=rows[0].get("attachments"), applicant=applicant,
        )
        return send_file(
            BytesIO(output), mimetype="application/pdf", as_attachment=True,
            download_name=f"PhilHealth-PMRF-{application_id}.pdf",
        )
    except RuntimeError:
        app.logger.exception("PhilHealth PMRF PDF export failed")
        return jsonify({"message": "Unable to export this PMRF. Please try again."}), 503


@app.route("/api/admin/service-records", methods=["GET", "OPTIONS"])
def admin_service_records():
    if request.method == "OPTIONS":
        return ("", 204)
    try:
        session, status = current_session()
        if status != 200:
            return session, status
        profile = session.get_json().get("user", {})
        role = str(profile.get("role") or "").strip().lower()
        if role not in {"osca admin", "super admin", "med admin"}:
            return jsonify({"message": "Administrator access is required."}), 403
        if role == "med admin":
            try:
                assigned_center_id = str(UUID(str(profile.get("healthCenterId") or "")))
            except (TypeError, ValueError):
                return jsonify({"message": "A health center must be assigned to this account."}), 403
            records = service_records(
                supabase_rest,
                SUPABASE_USERS_TABLE,
                health_center_id=assigned_center_id,
            )
        else:
            records = service_records(supabase_rest, SUPABASE_USERS_TABLE)
        return jsonify({"records": records}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.route("/api/admin/service-delivery/interpret-address", methods=["POST", "OPTIONS"])
def interpret_service_delivery_address():
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"osca admin", "super admin", "med admin"})
    if error:
        return error
    data = request.get_json(silent=True) or {}
    address = data.get("address")
    specification = data.get("addressSpecification", "")
    if not isinstance(address, str) or not address.strip() or len(address) > 500:
        return jsonify({"message": "Enter a delivery address of 1 to 500 characters."}), 400
    if not isinstance(specification, str) or len(specification) > 500:
        return jsonify({"message": "The place note must be 500 characters or fewer."}), 400
    try:
        queries = interpret_delivery_address(address.strip(), specification.strip())
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503
    return jsonify({"queries": queries, "source": "gemini"}), 200


@app.route("/api/admin/blockchain/overview", methods=["GET", "OPTIONS"])
def admin_blockchain_overview():
    """Super-admin overview of Polygon connectivity and service record counts.

    Only aggregate service information is returned here. Senior/application data
    must stay off-chain; only a salted digest is sent to the registry contract.
    """
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"super admin"})
    if error:
        return error

    configured_rpc = os.environ.get("POLYGON_RPC_URL", "").strip()
    networks = {
        "mainnet": {"network": "Polygon Mainnet", "chainId": 137},
        "amoy": {"network": "Polygon Amoy", "chainId": 80002},
    }
    network_key = os.environ.get("POLYGON_NETWORK", "amoy").strip().lower()
    selected_network = networks.get(network_key)
    chain = {
        "connected": False,
        "network": selected_network["network"] if selected_network else "Unsupported network",
        "chainId": selected_network["chainId"] if selected_network else None,
        "blockNumber": None,
    }
    if configured_rpc:
        try:
            rpc_response = requests.post(configured_rpc, json={
                "jsonrpc": "2.0", "id": 1, "method": "eth_chainId", "params": [],
            }, timeout=8)
            rpc_response.raise_for_status()
            rpc_data = rpc_response.json()
            chain_id = int(rpc_data.get("result", "0x0"), 16)
            if selected_network and chain_id == selected_network["chainId"]:
                block_response = requests.post(configured_rpc, json={
                    "jsonrpc": "2.0", "id": 2, "method": "eth_blockNumber", "params": [],
                }, timeout=8)
                block_response.raise_for_status()
                block_result = block_response.json().get("result")
                chain.update({"connected": True, "blockNumber": int(block_result, 16) if block_result else None})
            else:
                chain.update({"network": "Wrong network (RPC chain ID %s)" % chain_id, "chainId": chain_id})
        except (requests.RequestException, ValueError, TypeError):
            app.logger.warning("Polygon Amoy RPC health check failed")

    try:
        rows = service_records(supabase_rest, SUPABASE_USERS_TABLE)
        service_counts = {}
        for row in rows:
            label = str(row.get("service") or "Other")
            service_counts[label] = service_counts.get(label, 0) + 1
        checkups = fetch_service_rows(supabase_rest, "checkup_appointments")
        if checkups:
            service_counts["Checkup Appointments"] = len(checkups)
        try:
            supabase_rest("GET", "blockchain_service_anchors", params={"select": "id,record_version", "limit": "1"})
            anchor_storage_ready = True
        except RuntimeError:
            anchor_storage_ready = False
        anchoring_enabled = bool(
            configured_rpc
            and network_key == "amoy"
            and os.environ.get("POLYGON_REGISTRY_CONTRACT_ADDRESS", "").strip()
            and os.environ.get("POLYGON_SIGNER_PRIVATE_KEY", "").strip()
            and chain["connected"]
            and anchor_storage_ready
        )
        if anchoring_enabled:
            try:
                from web3 import Web3
                private_key = os.environ["POLYGON_SIGNER_PRIVATE_KEY"].strip()
                contract_address = Web3.to_checksum_address(os.environ["POLYGON_REGISTRY_CONTRACT_ADDRESS"].strip())
                w3 = Web3(Web3.HTTPProvider(configured_rpc, request_kwargs={"timeout": 10}))
                owner_abi = [{"inputs": [], "name": "owner", "outputs": [{"type": "address", "name": ""}], "stateMutability": "view", "type": "function"}]
                signer = w3.eth.account.from_key(private_key)
                registry = w3.eth.contract(address=contract_address, abi=owner_abi)
                anchoring_enabled = registry.functions.owner().call().lower() == signer.address.lower()
            except Exception:
                anchoring_enabled = False
        if anchoring_enabled:
            anchor_message = "AUREA can submit salted record hashes to Polygon Amoy after administrator confirmation."
        elif not anchor_storage_ready:
            anchor_message = "Apply migrations 046 and 047 to store versioned private anchor history before enabling writes."
        elif not os.environ.get("POLYGON_REGISTRY_CONTRACT_ADDRESS", "").strip():
            anchor_message = "Deploy the AUREA service registry and configure its backend contract address."
        elif not os.environ.get("POLYGON_SIGNER_PRIVATE_KEY", "").strip():
            anchor_message = "Configure a dedicated, funded Polygon signer in the backend secret store."
        else:
            anchor_message = "Use the Amoy testnet endpoint, install Web3.py, and verify that the signer owns the deployed registry contract."
        return jsonify({
            "chain": chain,
            "serviceRecordCount": len(rows) + len(checkups),
            "serviceCounts": service_counts,
            "anchoringEnabled": anchoring_enabled,
            "message": anchor_message,
        }), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503


@app.route("/api/admin/blockchain/service-records", methods=["GET", "OPTIONS"])
def admin_blockchain_service_records():
    """Return private, off-chain form details for one service to super admins."""
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"super admin"})
    if error:
        return error

    tables = {
        "Birthday Benefits": "octogenarian_benefit_applications",
        "Physical ID": "physical_id_applications",
        "PhilHealth": "philhealth_applications",
        "Social Pension": "social_pension_applications",
        "Purchase Booklet": "purchase_booklet_applications",
        "OSCA Transfer": "osca_transfer_applications",
        "Financial Assistance": "financial_assistance_applications",
        "Movie Center": "movie_reservations",
        "Checkup Appointments": "checkup_appointments",
        "Emergency Reports": "emergency_reports",
    }
    service_name = str(request.args.get("service") or "").strip()
    table = tables.get(service_name)
    if not table:
        return jsonify({"message": "Choose a valid AUREA service."}), 400

    hidden_keys = {"user_id", "attachments", "attachment", "signature", "applicant_signature", "digital_signature", "thumbmark", "file", "files", "documents"}

    def safe_form_value(value, key=""):
        normalized_key = str(key).strip().lower()
        if normalized_key in hidden_keys or normalized_key.endswith("_url") or any(part in normalized_key for part in ("attachment", "signature", "thumbmark", "uploaded_file")):
            if "signature" in normalized_key or "thumbmark" in normalized_key:
                return "Saved signature omitted from this preview"
            if isinstance(value, list):
                return f"{len(value)} uploaded file(s); contents hidden"
            return "Uploaded file content hidden"
        if isinstance(value, dict):
            return {str(k): safe_form_value(v, str(k)) for k, v in value.items() if str(k).lower() not in hidden_keys}
        if isinstance(value, list):
            return [safe_form_value(item, key) for item in value]
        if isinstance(value, str) and len(value) > 12000:
            return "Long stored value omitted"
        return value

    try:
        rows = fetch_service_rows(supabase_rest, table)
        if service_name == "Emergency Reports":
            rows = [row for row in rows if not emergency_reports.is_medical_report(row)]
        users = {
            str(row.get("id")): row
            for row in fetch_service_rows(
                supabase_rest, SUPABASE_USERS_TABLE,
                "id,first_name,middle_name,last_name,role",
            )
        }
        screenings = {}
        movies = {}
        if service_name == "Movie Center":
            screenings = {str(row.get("id")): row for row in fetch_service_rows(supabase_rest, "movie_screenings")}
            movies = {str(row.get("id")): row for row in fetch_service_rows(supabase_rest, "movies")}

        try:
            anchor_rows = supabase_rest("GET", "blockchain_service_anchors", params={
                "service_name": f"eq.{service_name}", "select": "id,application_id,record_digest,salt,transaction_hash,block_number,status,error_message,created_at,record_version,is_original_approved,benefit_amount_snapshot", "order": "record_version.desc,created_at.desc",
            }) or []
            anchor_storage_ready = True
        except RuntimeError:
            anchor_rows = []
            anchor_storage_ready = False
        anchors_by_application = {}
        for saved_anchor in anchor_rows:
            anchors_by_application.setdefault(str(saved_anchor.get("application_id")), []).append(saved_anchor)
        registry_configured = bool(
            os.environ.get("POLYGON_RPC_URL", "").strip()
            and os.environ.get("POLYGON_REGISTRY_CONTRACT_ADDRESS", "").strip()
        )

        result = []
        for row in rows:
            user = users.get(str(row.get("user_id")), {})
            if str(user.get("role", "user")).strip().lower() in {"admin", "osca admin", "super admin", "med admin", "health center"}:
                continue
            applicant = row.get("applicant") if isinstance(row.get("applicant"), dict) else {}
            display_name = " ".join(part for part in (
                str(user.get("first_name") or "").strip(),
                str(user.get("middle_name") or "").strip(),
                str(user.get("last_name") or "").strip(),
            ) if part)
            if not display_name:
                display_name = " ".join(part for part in (
                    str(applicant.get("firstName") or applicant.get("first_name") or "").strip(),
                    str(applicant.get("middleName") or applicant.get("middle_name") or "").strip(),
                    str(applicant.get("lastName") or applicant.get("last_name") or "").strip(),
                ) if part)
            form_data = {str(key): safe_form_value(value, str(key)) for key, value in row.items() if str(key).lower() not in hidden_keys}
            if service_name == "Movie Center":
                screening = screenings.get(str(row.get("screening_id")), {})
                movie = movies.get(str(screening.get("movie_id")), {})
                if movie.get("title"):
                    form_data["movie_title"] = movie["title"]
                if screening.get("screening_date"):
                    form_data["screening_date"] = screening["screening_date"]
            history = anchors_by_application.get(str(row.get("id")), [])
            anchor = history[0] if history else None
            ordered_history = sorted(history, key=lambda entry: int(entry.get("record_version") or 0))
            latest_snapshot_amount = anchor.get("benefit_amount_snapshot") if anchor else None
            amount_changed_since_anchor = False
            if latest_snapshot_amount is not None and row.get("benefit_amount") is not None:
                try:
                    amount_changed_since_anchor = Decimal(str(latest_snapshot_amount)) != Decimal(str(row["benefit_amount"]))
                except (InvalidOperation, TypeError, ValueError):
                    amount_changed_since_anchor = str(latest_snapshot_amount) != str(row.get("benefit_amount"))
            previous_approved_amount = (
                latest_snapshot_amount if amount_changed_since_anchor else next((
                    item.get("benefit_amount_snapshot")
                    for item in reversed(ordered_history[:-1])
                    if item.get("benefit_amount_snapshot") is not None
                ), None)
            )
            verification = {
                "status": "not_anchored",
                "transactionHash": None,
                "message": "No Polygon transaction is recorded for this application.",
                "originalRecordHash": next((item.get("record_digest") for item in reversed(history) if item.get("is_original_approved")), None),
                "updatedRecordHash": anchor.get("record_digest") if anchor else None,
                "currentApprovedAmount": row.get("benefit_amount"),
                "previousApprovedAmount": previous_approved_amount,
                "transactionHistory": [],
            }
            if anchor:
                for history_item in history:
                    if history_item.get("status") == "submitted" and history_item.get("record_digest") and registry_configured:
                        try:
                            from web3 import Web3
                            network_key = os.environ.get("POLYGON_NETWORK", "amoy").strip().lower()
                            expected_chain_id = {"mainnet": 137, "amoy": 80002}.get(network_key)
                            w3 = Web3(Web3.HTTPProvider(os.environ["POLYGON_RPC_URL"].strip(), request_kwargs={"timeout": 10}))
                            if expected_chain_id and w3.is_connected() and w3.eth.chain_id == expected_chain_id:
                                abi = [{"inputs": [{"type": "bytes32", "name": ""}], "name": "isAnchored", "outputs": [{"type": "bool", "name": ""}], "stateMutability": "view", "type": "function"}]
                                contract = w3.eth.contract(address=Web3.to_checksum_address(os.environ["POLYGON_REGISTRY_CONTRACT_ADDRESS"].strip()), abi=abi)
                                digest_bytes = bytes.fromhex(str(history_item["record_digest"]).removeprefix("0x"))
                                if contract.functions.isAnchored(digest_bytes).call():
                                    receipt = w3.eth.get_transaction_receipt(history_item["transaction_hash"]) if history_item.get("transaction_hash") else None
                                    history_item.update({"status": "confirmed", "block_number": int(receipt.blockNumber) if receipt else history_item.get("block_number")})
                                    supabase_rest("PATCH", "blockchain_service_anchors", params={"id": f"eq.{history_item.get('id')}"}, payload={
                                        "status": "confirmed", "block_number": history_item.get("block_number"), "updated_at": datetime.now(timezone.utc).isoformat(),
                                    })
                        except Exception:
                            app.logger.info("Polygon anchor confirmation is not available yet for %s", history_item.get("transaction_hash"))
                anchor = history[0]
                if anchor.get("status") == "confirmed" and anchor.get("record_digest") and anchor.get("salt"):
                    try:
                        from web3 import Web3
                        saved_salt = bytes.fromhex(str(anchor["salt"]))
                        current_digest = blockchain_record_digest(Web3, row, saved_salt)
                        if Web3.to_hex(current_digest).lower() != str(anchor["record_digest"]).lower():
                            anchor["status"] = "mismatch"
                            anchor["error_message"] = "This application changed after its saved version was anchored."
                        elif registry_configured:
                            network_key = os.environ.get("POLYGON_NETWORK", "amoy").strip().lower()
                            expected_chain_id = {"mainnet": 137, "amoy": 80002}.get(network_key)
                            w3 = Web3(Web3.HTTPProvider(os.environ["POLYGON_RPC_URL"].strip(), request_kwargs={"timeout": 10}))
                            abi = [{"inputs": [{"type": "bytes32", "name": ""}], "name": "isAnchored", "outputs": [{"type": "bool", "name": ""}], "stateMutability": "view", "type": "function"}]
                            contract = w3.eth.contract(address=Web3.to_checksum_address(os.environ["POLYGON_REGISTRY_CONTRACT_ADDRESS"].strip()), abi=abi)
                            if not expected_chain_id or not w3.is_connected() or w3.eth.chain_id != expected_chain_id or not contract.functions.isAnchored(current_digest).call():
                                anchor["status"] = "unverified"
                                anchor["error_message"] = "The saved digest could not be confirmed by the configured Polygon registry."
                    except Exception:
                        anchor["status"] = "unverified"
                        anchor["error_message"] = "Could not verify the saved digest against the Polygon registry."
                verification.update({
                    "status": anchor.get("status") or "submitted",
                    "transactionHash": anchor.get("transaction_hash"),
                    "blockNumber": anchor.get("block_number"),
                    "message": anchor.get("error_message") or "The current saved application matches its salted digest on Polygon.",
                })
                if anchor.get("status") == "confirmed":
                    verification["status"] = "confirmed"
                    verification["message"] = "The latest approved record matches its salted digest on Polygon."
                verification["transactionHistory"] = [{
                    "version": item.get("record_version"), "recordHash": item.get("record_digest"),
                    "transactionHash": item.get("transaction_hash"), "blockNumber": item.get("block_number"),
                    "status": item.get("status"), "createdAt": item.get("created_at"),
                    "benefitAmount": item.get("benefit_amount_snapshot"),
                    "isOriginal": bool(item.get("is_original_approved")),
                } for item in ordered_history]
            elif not anchor_storage_ready:
                verification["message"] = "Apply migrations 046 and 047 before recording Polygon anchors."
            elif not registry_configured:
                verification["message"] = "Deploy the AUREA service registry and configure its backend address first."
            result.append({
                "id": str(row.get("id") or ""),
                "memberName": display_name or "Member name unavailable",
                "submittedAt": row.get("created_at") or row.get("date_of_application"),
                "status": row.get("benefit_status") or row.get("status") or row.get("validation_status") or "Submitted",
                "formData": form_data,
                "verification": verification,
            })
        result.sort(key=lambda item: str(item.get("submittedAt") or ""), reverse=True)
        return jsonify({"service": service_name, "records": result}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503


@app.route("/api/admin/blockchain/anchor", methods=["POST", "OPTIONS"])
def admin_anchor_service_record():
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = require_admin_session({"super admin"})
    if error:
        return error

    data = request.get_json(silent=True) or {}
    service_name = str(data.get("service") or "").strip()
    application_id = str(data.get("applicationId") or "").strip()
    tables = {
        "Birthday Benefits": "octogenarian_benefit_applications",
        "Physical ID": "physical_id_applications",
        "PhilHealth": "philhealth_applications",
        "Social Pension": "social_pension_applications",
        "Purchase Booklet": "purchase_booklet_applications",
        "OSCA Transfer": "osca_transfer_applications",
        "Financial Assistance": "financial_assistance_applications",
        "Movie Center": "movie_reservations",
        "Checkup Appointments": "checkup_appointments",
        "Emergency Reports": "emergency_reports",
    }
    source_table = tables.get(service_name)
    if not source_table or not application_id or len(application_id) > 100:
        return jsonify({"message": "Choose a service and a valid application."}), 400

    anchor_id = None
    tx_hex = None
    try:
        from web3 import Web3

        rpc_url = os.environ.get("POLYGON_RPC_URL", "").strip()
        private_key = os.environ.get("POLYGON_SIGNER_PRIVATE_KEY", "").strip()
        contract_address = os.environ.get("POLYGON_REGISTRY_CONTRACT_ADDRESS", "").strip()
        network_key = os.environ.get("POLYGON_NETWORK", "amoy").strip().lower()
        expected_chain_id = {"mainnet": 137, "amoy": 80002}.get(network_key)
        if network_key != "amoy":
            return jsonify({"message": "Service-record anchoring is restricted to Polygon Amoy testnet."}), 400
        if not rpc_url or not private_key or not contract_address or not expected_chain_id:
            return jsonify({"message": "Configure the Polygon RPC, deployed registry address, network, and dedicated signer in backend/.env first."}), 503

        w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 20}))
        if not w3.is_connected() or w3.eth.chain_id != expected_chain_id:
            return jsonify({"message": "Polygon RPC is unavailable or connected to the wrong network."}), 503
        account = w3.eth.account.from_key(private_key)
        abi = [
            {"inputs": [], "name": "owner", "outputs": [{"type": "address", "name": ""}], "stateMutability": "view", "type": "function"},
            {"inputs": [{"type": "bytes32", "name": "recordDigest"}, {"type": "bytes32", "name": "serviceDigest"}], "name": "anchor", "outputs": [], "stateMutability": "nonpayable", "type": "function"},
            {"inputs": [{"type": "bytes32", "name": ""}], "name": "isAnchored", "outputs": [{"type": "bool", "name": ""}], "stateMutability": "view", "type": "function"},
        ]
        contract = w3.eth.contract(address=Web3.to_checksum_address(contract_address), abi=abi)
        if contract.functions.owner().call().lower() != account.address.lower():
            return jsonify({"message": "The configured Polygon signer is not the owner of the deployed registry contract."}), 409

        application_rows = fetch_service_rows(supabase_rest, source_table, "*")
        row = next((item for item in application_rows if str(item.get("id")) == application_id), None)
        if not row:
            return jsonify({"message": "Application record was not found."}), 404

        if service_name == "Birthday Benefits":
            try:
                approved_amount = float(row.get("benefit_amount"))
            except (TypeError, ValueError):
                approved_amount = 0
            if row.get("benefit_status") not in {"Approved", "Released"} or approved_amount <= 0:
                return jsonify({"message": "Only an approved birthday benefit with a positive benefit amount can be anchored."}), 409

        existing = supabase_rest("GET", "blockchain_service_anchors", params={
            "service_name": f"eq.{service_name}", "application_id": f"eq.{application_id}",
            "select": "id,record_digest,salt,transaction_hash,status,block_number,record_version,is_original_approved",
            "order": "record_version.desc,created_at.desc",
        }) or []
        for previous_anchor in existing:
            if previous_anchor.get("status") == "submitting":
                return jsonify({"message": "A Polygon transaction for this application is already being submitted. Refresh its status before retrying."}), 409
            if previous_anchor.get("status") in {"submitted", "confirmed"} and previous_anchor.get("salt"):
                saved_digest = blockchain_record_digest(Web3, row, bytes.fromhex(str(previous_anchor["salt"])))
                if Web3.to_hex(saved_digest).lower() == str(previous_anchor.get("record_digest") or "").lower():
                    return jsonify({"message": "This exact record version is already anchored on Polygon.", "anchor": previous_anchor}), 200

        salt = secrets.token_bytes(32)
        record_digest = blockchain_record_digest(Web3, row, salt)
        service_digest = Web3.keccak(text=service_name.lower())
        next_version = max((int(item.get("record_version") or 0) for item in existing), default=0) + 1
        original_approved = service_name == "Birthday Benefits" and not any(item.get("is_original_approved") for item in existing)

        anchor_payload = {
            "service_name": service_name,
            "application_id": application_id,
            "record_digest": Web3.to_hex(record_digest),
            "salt": salt.hex(),
            "status": "submitting",
            "record_version": next_version,
            "is_original_approved": original_approved,
            "benefit_amount_snapshot": row.get("benefit_amount") if service_name == "Birthday Benefits" else None,
            "created_by": actor.get("id"),
            "transaction_hash": None,
            "block_number": None,
            "error_message": None,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        pending = supabase_rest("POST", "blockchain_service_anchors", payload=anchor_payload) or []
        anchor_id = pending[0].get("id") if pending else None
        if not anchor_id:
            raise RuntimeError("Could not create the private anchor record. Apply migrations 046 and 047 and try again.")

        anchor_call = contract.functions.anchor(record_digest, service_digest)
        nonce = w3.eth.get_transaction_count(account.address, "pending")
        gas = anchor_call.estimate_gas({"from": account.address})
        transaction = anchor_call.build_transaction({
            "from": account.address,
            "chainId": expected_chain_id,
            "nonce": nonce,
            "gas": int(gas * 1.25),
            "gasPrice": w3.eth.gas_price,
        })
        signed = w3.eth.account.sign_transaction(transaction, private_key=private_key)
        tx_hash = w3.eth.send_raw_transaction(signed.raw_transaction)
        tx_hex = Web3.to_hex(tx_hash)
        supabase_rest("PATCH", "blockchain_service_anchors", params={"id": f"eq.{anchor_id}"}, payload={
            "transaction_hash": tx_hex, "status": "submitted", "updated_at": datetime.now(timezone.utc).isoformat(),
        })

        try:
            receipt = w3.eth.wait_for_transaction_receipt(tx_hash, timeout=60)
            if int(receipt.status) != 1:
                supabase_rest("PATCH", "blockchain_service_anchors", params={"id": f"eq.{anchor_id}"}, payload={
                    "status": "failed", "error_message": "Polygon rejected the anchor transaction.", "updated_at": datetime.now(timezone.utc).isoformat(),
                })
                return jsonify({"message": "Polygon rejected the anchor transaction.", "transactionHash": tx_hex}), 502
            if not contract.functions.isAnchored(record_digest).call():
                raise RuntimeError("The transaction confirmed but the registry does not report the digest as anchored.")
            supabase_rest("PATCH", "blockchain_service_anchors", params={"id": f"eq.{anchor_id}"}, payload={
                "status": "confirmed", "block_number": int(receipt.blockNumber), "updated_at": datetime.now(timezone.utc).isoformat(),
            })
            write_audit_log(actor, "polygon_service_record_anchored", "service_application", f"{service_name}:{application_id}", {"transaction_hash": tx_hex, "block_number": int(receipt.blockNumber)})
            return jsonify({"message": "Service application anchored and confirmed on Polygon.", "anchor": {
                "status": "confirmed", "transaction_hash": tx_hex, "block_number": int(receipt.blockNumber),
            }}), 200
        except Exception as exc:
            app.logger.warning("Polygon anchor submitted but confirmation is pending: %s", exc)
            return jsonify({"message": "Transaction submitted to Polygon; confirmation is still pending.", "anchor": {
                "status": "submitted", "transaction_hash": tx_hex,
            }}), 202
    except ImportError:
        return jsonify({"message": "Install backend requirements to enable Polygon transaction signing."}), 503
    except RuntimeError as exc:
        if anchor_id:
            supabase_rest("PATCH", "blockchain_service_anchors", params={"id": f"eq.{anchor_id}"}, payload={
                "status": "submitted" if tx_hex else "failed",
                "transaction_hash": tx_hex,
                "error_message": "Transaction sent; status update needs reconciliation." if tx_hex else str(exc)[:240],
                "updated_at": datetime.now(timezone.utc).isoformat(),
            })
        return jsonify({"message": str(exc)}), 503
    except Exception:
        if anchor_id:
            try:
                supabase_rest("PATCH", "blockchain_service_anchors", params={"id": f"eq.{anchor_id}"}, payload={
                    "status": "submitted" if tx_hex else "failed",
                    "transaction_hash": tx_hex,
                    "error_message": "Transaction sent; status update needs reconciliation." if tx_hex else "Polygon submission failed before a transaction hash was returned.",
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                })
            except RuntimeError:
                app.logger.exception("Could not update the failed Polygon anchor record")
        app.logger.exception("Polygon service record anchoring failed")
        return jsonify({"message": "Could not anchor this service record. Check the registry, signer, and available gas, then try again."}), 503


@app.route("/api/admin/blockchain/anchor-all", methods=["POST", "OPTIONS"])
def admin_anchor_all_service_records():
    """Anchor salted hashes for every existing service application on Amoy/Mainnet."""
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = require_admin_session({"super admin"})
    if error:
        return error

    sources = {
        "Birthday Benefits": "octogenarian_benefit_applications",
        "Physical ID": "physical_id_applications",
        "PhilHealth": "philhealth_applications",
        "Social Pension": "social_pension_applications",
        "Purchase Booklet": "purchase_booklet_applications",
        "OSCA Transfer": "osca_transfer_applications",
        "Financial Assistance": "financial_assistance_applications",
        "Movie Center": "movie_reservations",
        "Checkup Appointments": "checkup_appointments",
        "Emergency Reports": "emergency_reports",
    }

    try:
        from web3 import Web3

        network_key = os.environ.get("POLYGON_NETWORK", "amoy").strip().lower()
        if network_key != "amoy":
            return jsonify({"message": "Bulk anchoring is restricted to Polygon Amoy testnet."}), 400
        rpc_url = os.environ.get("POLYGON_RPC_URL", "").strip()
        private_key = os.environ.get("POLYGON_SIGNER_PRIVATE_KEY", "").strip()
        contract_address = os.environ.get("POLYGON_REGISTRY_CONTRACT_ADDRESS", "").strip()
        if not rpc_url or not private_key or not contract_address:
            return jsonify({"message": "Configure the Amoy RPC, deployed registry address, and dedicated testnet signer in backend/.env first."}), 503
        w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 20}))
        if not w3.is_connected() or w3.eth.chain_id != 80002:
            return jsonify({"message": "Polygon RPC is unavailable or is not connected to Amoy testnet."}), 503
        account = w3.eth.account.from_key(private_key)
        abi = [
            {"inputs": [], "name": "owner", "outputs": [{"type": "address", "name": ""}], "stateMutability": "view", "type": "function"},
            {"inputs": [{"type": "bytes32", "name": "recordDigest"}, {"type": "bytes32", "name": "serviceDigest"}], "name": "anchor", "outputs": [], "stateMutability": "nonpayable", "type": "function"},
        ]
        contract = w3.eth.contract(address=Web3.to_checksum_address(contract_address), abi=abi)
        if contract.functions.owner().call().lower() != account.address.lower():
            return jsonify({"message": "The configured Amoy signer must be the registry contract owner."}), 409

        users = {
            str(row.get("id")): row
            for row in fetch_service_rows(supabase_rest, SUPABASE_USERS_TABLE, "id,role")
        }
        saved_anchors = fetch_service_rows(
            supabase_rest, "blockchain_service_anchors",
            "id,service_name,application_id,status,record_digest,salt,record_version",
        )
        anchors = {}
        for saved_anchor in saved_anchors:
            key = (saved_anchor.get("service_name"), str(saved_anchor.get("application_id")))
            anchors.setdefault(key, []).append(saved_anchor)
        for history in anchors.values():
            history.sort(key=lambda item: int(item.get("record_version") or 0))
        submissions = []
        already_anchored = 0
        failed = []
        nonce = w3.eth.get_transaction_count(account.address, "pending")

        for service_name, table in sources.items():
            try:
                applications = fetch_service_rows(supabase_rest, table, "*")
            except RuntimeError as exc:
                failed.append({"service": service_name, "message": str(exc)[:240]})
                continue
            for row in applications:
                member = users.get(str(row.get("user_id")), {})
                if str(member.get("role", "user")).strip().lower() in {"admin", "osca admin", "super admin", "med admin", "health center"}:
                    continue
                application_id = str(row.get("id") or "")
                if not application_id:
                    continue
                anchor_key = (service_name, application_id)
                history = anchors.get(anchor_key, [])
                previous = history[-1] if history else None
                if previous and previous.get("status") == "submitting":
                    already_anchored += 1
                    continue
                if previous and previous.get("status") in {"submitted", "confirmed"} and previous.get("salt"):
                    current_saved_digest = blockchain_record_digest(
                        Web3, row, bytes.fromhex(str(previous["salt"]))
                    )
                    if Web3.to_hex(current_saved_digest).lower() == str(previous.get("record_digest") or "").lower():
                        already_anchored += 1
                        continue

                salt = secrets.token_bytes(32)
                record_digest = blockchain_record_digest(Web3, row, salt)
                service_digest = Web3.keccak(text=service_name.lower())
                anchor_payload = {
                    "service_name": service_name,
                    "application_id": application_id,
                    "record_digest": Web3.to_hex(record_digest),
                    "salt": salt.hex(),
                    "status": "submitting",
                    "record_version": max((int(item.get("record_version") or 0) for item in history), default=0) + 1,
                    "is_original_approved": False,
                    "benefit_amount_snapshot": row.get("benefit_amount") if service_name == "Birthday Benefits" else None,
                    "created_by": actor.get("id"),
                    "transaction_hash": None,
                    "block_number": None,
                    "error_message": None,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                }
                anchor_id = None
                tx_hex = None
                try:
                    inserted = supabase_rest("POST", "blockchain_service_anchors", payload=anchor_payload) or []
                    anchor_id = inserted[0].get("id") if inserted else None
                    if not anchor_id:
                        raise RuntimeError("Could not save the private anchor reference. Confirm migration 046 is applied.")

                    call = contract.functions.anchor(record_digest, service_digest)
                    gas = call.estimate_gas({"from": account.address})
                    tx = call.build_transaction({
                        "from": account.address,
                        "chainId": 80002,
                        "nonce": nonce,
                        "gas": int(gas * 1.25),
                        "gasPrice": w3.eth.gas_price,
                    })
                    signed = w3.eth.account.sign_transaction(tx, private_key=private_key)
                    tx_hash = w3.eth.send_raw_transaction(signed.raw_transaction)
                    tx_hex = Web3.to_hex(tx_hash)
                    nonce += 1
                    supabase_rest("PATCH", "blockchain_service_anchors", params={"id": f"eq.{anchor_id}"}, payload={
                        "transaction_hash": tx_hex,
                        "status": "submitted",
                        "updated_at": datetime.now(timezone.utc).isoformat(),
                    })
                    submissions.append({"service": service_name, "applicationId": application_id, "transactionHash": tx_hex})
                except Exception as exc:
                    app.logger.warning("Could not anchor %s application %s: %s", service_name, application_id, exc)
                    failed.append({"service": service_name, "applicationId": application_id, "message": str(exc)[:240]})
                    if anchor_id:
                        supabase_rest("PATCH", "blockchain_service_anchors", params={"id": f"eq.{anchor_id}"}, payload={
                            "status": "submitted" if tx_hex else "failed",
                            "transaction_hash": tx_hex,
                            "error_message": "Transaction sent; private status update needs reconciliation." if tx_hex else "Testnet transaction could not be submitted.",
                            "updated_at": datetime.now(timezone.utc).isoformat(),
                        })

        write_audit_log(actor, "polygon_bulk_service_records_submitted", "service_applications", None, {
            "network": "Polygon Amoy", "submitted_count": len(submissions), "already_anchored_count": already_anchored, "failed_count": len(failed),
        })
        return jsonify({
            "network": "Polygon Amoy",
            "submitted": len(submissions),
            "alreadyAnchored": already_anchored,
            "failed": failed,
            "transactions": submissions,
            "message": f"Submitted {len(submissions)} salted service-record hashes to Polygon Amoy; {already_anchored} were already anchored.",
        }), 200
    except ImportError:
        return jsonify({"message": "Install backend requirements to enable Polygon transaction signing."}), 503
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503
    except Exception:
        app.logger.exception("Bulk Polygon service record anchoring failed")
        return jsonify({"message": "Could not anchor service records. Check the migration, contract, signer, and testnet gas balance."}), 503


@app.route("/api/admin/seniors/export", methods=["POST", "OPTIONS"])
def export_senior_table():
    if request.method == "OPTIONS":
        return ("", 204)
    session, status = current_session()
    if status != 200:
        return session, status
    role = str(session.get_json()["user"].get("role") or "").strip().lower()
    if role not in {"osca admin", "super admin"}:
        return jsonify({"message": "Administrator access is required."}), 403
    data = request.get_json(silent=True) or {}
    format_name = data.get("format")
    if format_name not in {"pdf", "xlsx"}:
        return jsonify({"message": "Choose PDF or Excel export."}), 400
    try:
        from services.senior_exports import export_pdf, export_excel
        output = export_pdf(data) if format_name == "pdf" else export_excel(data)
        mime = "application/pdf" if format_name == "pdf" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        response = send_file(output, mimetype=mime, as_attachment=True,
                             download_name=f"senior-citizens.{format_name}")
        response.headers["Cache-Control"] = "no-store"
        return response
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except Exception:
        app.logger.exception("Senior registry export failed")
        return jsonify({"message": "Could not generate the export. Please try again."}), 500


@app.route("/api/admin/seniors/import", methods=["POST", "OPTIONS"])
def import_senior_table():
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = require_admin_session({"osca admin", "super admin"})
    if error:
        return error
    uploaded = request.files.get("file")
    if not uploaded or not uploaded.filename:
        return jsonify({"message": "Choose an Excel .xlsx file to import."}), 400
    if not uploaded.filename.lower().endswith(".xlsx"):
        return jsonify({"message": "Only .xlsx Excel workbooks are supported."}), 400
    content = uploaded.read(10 * 1024 * 1024 + 1)
    if len(content) > 10 * 1024 * 1024:
        return jsonify({"message": "The Excel file must be 10 MB or smaller."}), 413

    import_stage = "opening the Excel workbook"
    try:
        from datetime import date
        from openpyxl import load_workbook

        workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
        sheet = workbook.active
        aliases = {
            "record id": "id", "id": "id", "first name": "first_name", "firstname": "first_name",
            "middle name": "middle_name", "middlename": "middle_name", "last name": "last_name",
            "lastname": "last_name", "date of birth": "dob", "dob": "dob",
            "place of birth": "place_of_birth", "birthplace": "place_of_birth", "gender": "gender",
            "civil status": "civil_status", "contact number": "contact", "contact": "contact",
            "residential address": "address", "address": "address", "email": "email",
            "osca id": "osca_id_number", "osca id number": "osca_id_number", "spouse": "spouse",
            "monthly income": "monthly_income", "source of income": "source_of_income",
            "occupation": "occupation", "category": "category",
        }
        header_row = None
        header_map = {}
        header_values = []
        fallback_header = None
        for row_number, row in enumerate(sheet.iter_rows(min_row=1, max_row=15, values_only=True), 1):
            normalized_headers = [str(value or "").strip() for value in row]
            candidate = {}
            for column, value in enumerate(normalized_headers):
                label = re.sub(r"[_\-]+", " ", str(value or "").strip().lower())
                label = re.sub(r"\s+", " ", label)
                if label in aliases:
                    candidate[column] = aliases[label]
            if "id" in candidate.values() or "email" in candidate.values():
                header_row, header_map, header_values = row_number, candidate, normalized_headers
                break
            if sum(bool(value) for value in normalized_headers) >= 3 and (
                fallback_header is None or sum(bool(value) for value in normalized_headers) > fallback_header[0]
            ):
                fallback_header = (sum(bool(value) for value in normalized_headers), row_number, candidate, normalized_headers)
        if not header_row and fallback_header:
            _, header_row, header_map, header_values = fallback_header
        if not header_row:
            return jsonify({"message": "Could not identify a spreadsheet header row. Add column names for the senior records."}), 400

        # Use the configured AI model to interpret unfamiliar spreadsheet headings.
        # Only column labels are sent; resident names, birth dates, and row contents stay private.
        ai_header_mapping_used = False
        groq_key = (os.environ.get("GROQ_API_KEY") or "").strip()
        if groq_key and groq_key != "your_groq_api_key_here":
            try:
                from groq import Groq
                allowed_fields = ["id", "first_name", "middle_name", "last_name", "dob", "place_of_birth", "gender", "civil_status",
                    "contact", "address", "email", "osca_id_number", "spouse", "monthly_income",
                    "source_of_income", "occupation", "category"]
                prompt = (
                    "Map each spreadsheet column heading to a canonical field when it clearly represents one. "
                    'Return JSON only with a "mapping" object from original heading to canonical field. '
                    "Allowed fields: " + ", ".join(allowed_fields) + ". Ignore headings that do not match. "
                    "Do not infer values or map unrelated columns. Headings: " + json.dumps(header_values, ensure_ascii=False)
                )
                ai_response = Groq(api_key=groq_key).chat.completions.create(
                    model=(os.environ.get("GROQ_CHAT_MODEL") or "llama-3.3-70b-versatile").strip(),
                    messages=[{"role": "user", "content": prompt}],
                    temperature=0,
                    response_format={"type": "json_object"},
                    max_tokens=500,
                )
                mapping = json.loads(ai_response.choices[0].message.content or "{}").get("mapping", {})
                allowed_set = set(allowed_fields)
                index_by_header = {header: index for index, header in enumerate(header_values) if header}
                for original, canonical in mapping.items():
                    if original in index_by_header and canonical in allowed_set:
                        header_map[index_by_header[original]] = canonical
                ai_header_mapping_used = True
            except Exception:
                app.logger.exception("AI could not interpret senior import headers; using standard header matching")

        updates = []
        row_errors = []
        seen_matches = set()
        allowed_columns = {"first_name", "middle_name", "last_name", "dob", "place_of_birth", "gender", "civil_status",
                           "contact", "address", "email", "osca_id_number", "spouse", "monthly_income",
                           "source_of_income", "occupation", "category"}
        for row_number, row in enumerate(sheet.iter_rows(min_row=header_row + 1, values_only=True), header_row + 1):
            values = {}
            for column, field in header_map.items():
                raw = row[column] if column < len(row) else None
                if raw is None or (isinstance(raw, str) and not raw.strip()):
                    continue
                if field == "id":
                    try:
                        values["id"] = str(int(raw))
                    except (TypeError, ValueError, OverflowError):
                        values["id"] = str(raw).strip()
                elif field in allowed_columns:
                    if field == "dob" and isinstance(raw, (datetime, date)):
                        values[field] = raw.date().isoformat() if isinstance(raw, datetime) else raw.isoformat()
                    else:
                        values[field] = str(raw).strip()
            if not values:
                continue
            identity = "|".join(" ".join(str(values.get(key) or "").strip().casefold().split())
                                 for key in ("first_name", "middle_name", "last_name"))
            row_keys = [f"{key}:{values[key].strip().casefold()}" for key in ("email", "osca_id_number") if values.get(key)]
            row_keys += [f"id:{values['id']}"] if values.get("id") else []
            row_keys += [f"name:{identity}"] if values.get("first_name") and values.get("last_name") else []
            if not row_keys:
                row_errors.append({"row": row_number, "message": "Add a Record ID, Email, OSCA ID, or the senior's first and last name so the importer can check for duplicates."})
                continue
            if any(key in seen_matches for key in row_keys):
                row_errors.append({"row": row_number, "message": "This senior appears more than once in the workbook."})
                continue
            seen_matches.update(row_keys)
            profile_fields = {key: value for key, value in values.items() if key in allowed_columns}
            if not profile_fields:
                row_errors.append({"row": row_number, "message": "No supported profile fields were provided."})
                continue
            if "dob" in profile_fields:
                try:
                    birth = date.fromisoformat(profile_fields["dob"])
                    today = datetime.now(timezone.utc).date()
                    age = today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))
                    if age < 60:
                        raise ValueError("Date of birth must be for a person aged 60 or older.")
                except ValueError as exc:
                    row_errors.append({"row": row_number, "message": str(exc) if "older" in str(exc) else "Date of birth must be a valid Excel date."})
                    continue
            if "monthly_income" in profile_fields:
                try:
                    amount = Decimal(profile_fields["monthly_income"].replace(",", "").replace("PHP", "").strip())
                    if amount < 0:
                        raise InvalidOperation
                    profile_fields["monthly_income"] = str(amount)
                except (InvalidOperation, AttributeError):
                    row_errors.append({"row": row_number, "message": "Monthly income must be a non-negative number."})
                    continue
            updates.append((row_number, values, profile_fields))

        if not updates and not row_errors:
            return jsonify({"message": "The workbook has no senior rows to import."}), 400
        imported = 0
        already_current = 0
        senior_only_fields = {"osca_id_number", "source_of_income", "occupation"}
        import_stage = "checking existing records in the senior database"
        existing_profiles = []
        offset = 0
        while True:
            page = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
                "select": "id,role,first_name,middle_name,last_name,dob,place_of_birth,email,gender,civil_status,contact,address,spouse,monthly_income,category",
                "order": "id.asc", "limit": "100", "offset": str(offset),
            })
            existing_profiles.extend(page or [])
            if len(page or []) < 100:
                break
            offset += len(page)
        by_id = {str(profile.get("id")): profile for profile in existing_profiles if profile.get("id") is not None}
        by_email = {str(profile.get("email") or "").strip().casefold(): profile for profile in existing_profiles if profile.get("email")}
        by_osca_id = {str(profile.get("osca_id_number") or "").strip().casefold(): profile for profile in existing_profiles if profile.get("osca_id_number")}

        def profile_identity(profile):
            first = str(profile.get("first_name") or "").strip().casefold()
            middle = str(profile.get("middle_name") or "").strip().casefold()
            last = str(profile.get("last_name") or "").strip().casefold()
            normalized = lambda value: " ".join(value.split())
            return "|".join(normalized(value) for value in (first, middle, last)) if first and last else ""

        by_identity = {}
        for profile in existing_profiles:
            key = profile_identity(profile)
            if key:
                by_identity.setdefault(key, []).append(profile)
        import_stage = "updating the matching senior records"
        for row_number, values, profile_fields in updates:
            try:
                explicit_matches = []
                if values.get("id") and values["id"] in by_id:
                    explicit_matches.append(by_id[values["id"]])
                if values.get("email") and values["email"].strip().casefold() in by_email:
                    explicit_matches.append(by_email[values["email"].strip().casefold()])
                explicit_ids = {str(profile.get("id")) for profile in explicit_matches}
                if len(explicit_ids) > 1:
                    row_errors.append({"row": row_number, "message": "Record ID and Email belong to different accounts."})
                    continue
                target = explicit_matches[0] if explicit_matches else None
                if values.get("osca_id_number"):
                    osca_match = by_osca_id.get(values["osca_id_number"].strip().casefold())
                    if osca_match and target and str(osca_match.get("id")) != str(target.get("id")):
                        row_errors.append({"row": row_number, "message": "This OSCA ID is already assigned to a different senior."})
                        continue
                    if osca_match and not target:
                        target = osca_match
                identity_key = "|".join(" ".join(str(values.get(key) or "").strip().casefold().split())
                                         for key in ("first_name", "middle_name", "last_name"))
                identity_matches = by_identity.get(identity_key, []) if values.get("first_name") and values.get("last_name") else []
                if identity_matches:
                    identity_ids = {str(profile.get("id")) for profile in identity_matches}
                    if target and str(target.get("id")) not in identity_ids:
                        row_errors.append({"row": row_number, "message": "A senior with the same full name already exists under a different account; this row was skipped for review."})
                        continue
                    if not target:
                        if len(identity_matches) == 1:
                            target = identity_matches[0]
                        else:
                            row_errors.append({"row": row_number, "message": "Multiple existing seniors share this full name; provide their Record ID or Email to identify the correct person."})
                            continue
                if not target:
                    row_errors.append({"row": row_number, "message": "No existing senior matched this data. New accounts are not created by Excel import."})
                    continue
                if str(target.get("role") or "user").strip().lower() not in {"user", "senior", "senior citizen"}:
                    row_errors.append({"row": row_number, "message": "This Record ID belongs to a staff account, not a senior citizen."})
                    continue
                changes = {key: value for key, value in profile_fields.items()
                           if str(target.get(key) if target.get(key) is not None else "").strip().casefold()
                           != str(value).strip().casefold()}
                if changes:
                    user_changes = {key: value for key, value in changes.items() if key not in senior_only_fields}
                    senior_changes = {key: value for key, value in changes.items() if key in senior_only_fields}
                    if user_changes:
                        supabase_rest("PATCH", SUPABASE_USERS_TABLE,
                            params={"id": f"eq.{target['id']}"}, payload=user_changes)
                    if senior_changes:
                        supabase_rest("PATCH", "seniors",
                            params={"user_id": f"eq.{target['id']}"}, payload=senior_changes)
                    target.update(changes)
                    imported += 1
                else:
                    already_current += 1
            except Exception:
                app.logger.exception("Senior Excel import failed for worksheet row %s", row_number)
                row_errors.append({"row": row_number, "message": "Could not update this senior record."})
        write_audit_log(actor, "imported senior registry workbook", "senior", None,
                        {"updated": imported, "already_current": already_current, "skipped": len(row_errors), "filename": uploaded.filename})
        return jsonify({"message": f"Updated {imported} senior record(s); {already_current} already existed with the same data; skipped {len(row_errors)} row(s).", "imported": imported,
                        "alreadyCurrent": already_current, "matchedExisting": imported + already_current,
                        "failed": len(row_errors), "errors": row_errors,
                        "aiHeaderAnalysis": ai_header_mapping_used}), 200
    except Exception:
        app.logger.exception("Senior registry Excel import failed while %s", import_stage)
        status = 500 if "database" in import_stage or "records" in import_stage else 400
        return jsonify({"message": f"Import failed while {import_stage}. The workbook may be valid; please try again or contact the administrator."}), status


@app.route("/api/admin/users", methods=["GET", "POST", "OPTIONS"])
def admin_users():
    if request.method == "OPTIONS":
        return ("", 204)
    if request.method == "POST":
        return create_admin_user()
    actor, error = require_admin_session({"osca admin", "super admin"})
    if error:
        return error
    try:
        ensure_users_table()
        # Fetch every page and serialize only public profile fields. Selecting all
        # columns includes income/category fields omitted by the login projection.
        result = []
        while True:
            page = supabase_rest(
                "GET", SUPABASE_USERS_TABLE,
                params={"select": "*", "order": "created_at.desc,id.desc",
                        "limit": "100", "offset": str(len(result))},
            )
            result.extend(page)
            if len(page) < 100:
                break
        seniors = supabase_rest("GET", "seniors", params={
            "select": "user_id,is_verified,verified_at,verified_by,illness,transfer_membership,transfer_destination",
            "limit": "10000",
        })
        senior_map = {str(row["user_id"]): row for row in (seniors or [])}
        users = []
        for user in result:
            serialized = _serialize_user(user)
            senior = senior_map.get(str(user["id"]), {})
            serialized["illness"] = senior.get("illness") or ""
            serialized["transferMembership"] = bool(senior.get("transfer_membership"))
            serialized["transferDestination"] = str(senior.get("transfer_destination") or "")
            serialized["isVerified"] = bool(senior.get("is_verified"))
            serialized["verifiedAt"] = senior.get("verified_at")
            serialized["verifiedBy"] = senior.get("verified_by")
            users.append(serialized)
        return jsonify({"users": users}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.route("/api/admin/senior-health-distribution", methods=["GET", "OPTIONS"])
def admin_senior_health_distribution():
    """Return only de-identified category and illness counts grouped by barangay."""
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"med admin"})
    if error:
        return error
    barangays = (
        "Aguho", "Magtanggol", "Martires Del 96", "Poblacion", "San Pedro",
        "San Roque", "Santa Ana", "Santo Rosario-Kanluran", "Santo Rosario-Silangan", "Tabacalera",
    )
    try:
        users = []
        while True:
            page = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
                "select": "id,role,dob,address,category", "order": "id.asc",
                "limit": "100", "offset": str(len(users)),
            }) or []
            users.extend(page)
            if len(page) < 100:
                break
        senior_rows = supabase_rest("GET", "seniors", params={
            "select": "user_id,illness,address", "limit": "10000",
        }) or []
        senior_by_user = {str(row.get("user_id")): row for row in senior_rows}

        def normalize_address(value):
            normalized = str(value or "").lower()
            normalized = re.sub(r"\bsta\.?\s+", "santa ", normalized)
            normalized = re.sub(r"\bsto\.?\s+", "santo ", normalized)
            return re.sub(r"[^a-z0-9]+", " ", normalized).strip()

        now = datetime.now(timezone(timedelta(hours=8))).date()
        category_counts = {}
        illness_counts = {}
        for user in users:
            if str(user.get("role") or "user").strip().lower() not in {"user", "senior", "senior citizen"}:
                continue
            try:
                raw_dob = str(user.get("dob") or "").strip()
                birth = datetime.strptime(raw_dob[:10], "%Y-%m-%d").date() if "-" in raw_dob else datetime.strptime(raw_dob, "%m/%d/%Y").date()
            except (TypeError, ValueError):
                continue
            age = now.year - birth.year - ((now.month, now.day) < (birth.month, birth.day))
            if age < 60:
                continue
            senior = senior_by_user.get(str(user.get("id")), {})
            address = normalize_address(user.get("address") or senior.get("address"))
            padded_address = f" {address} "
            barangay = next((
                name for name in barangays
                if f" {normalize_address(name)} " in padded_address
            ), None)
            if not barangay:
                continue
            category = str(user.get("category") or "").strip() or "Not Specified"
            category_counts.setdefault(category, {name: 0 for name in barangays})[barangay] += 1
            illness = str(senior.get("illness") or "").strip()
            if illness:
                illness_counts.setdefault(illness, {name: 0 for name in barangays})[barangay] += 1
        return jsonify({"categories": category_counts, "illnesses": illness_counts}), 200
    except RuntimeError:
        app.logger.exception("Could not load senior health distribution for Medical Admin")
        return jsonify({"message": "Hindi ma-load ang grouped senior health maps ngayon."}), 503


def create_admin_user():
    actor, error = require_admin_session({"super admin"})
    if error:
        return error

    data = request.get_json(silent=True) or {}
    full_name = str(data.get("fullName") or "").strip()
    if full_name:
        first_name, last_name = _split_full_name(full_name)
    else:
        first_name = str(data.get("firstName") or "").strip()
        last_name = str(data.get("lastName") or "").strip()
        full_name = " ".join(part for part in (first_name, last_name) if part)

    email = str(data.get("email") or "").strip().lower()
    contact = _normalize_ph_phone(str(data.get("contact") or ""))
    role = _normalize_managed_role(data.get("role"))

    if not full_name or not first_name:
        return jsonify({"message": "Full name is required."}), 400
    if not email or not _ADMIN_EMAIL_RE.fullmatch(email):
        return jsonify({"message": "Please enter a valid email address."}), 400
    if not contact:
        return jsonify({"message": "Enter a valid Philippine mobile number."}), 400
    if role not in MANAGED_ROLES:
        return jsonify({"message": "Please select a valid user role."}), 400

    medical_designation, health_center_id, health_center_name, medical_error = _validate_medical_fields(
        role,
        data.get("medicalDesignation"),
        data.get("healthCenterId"),
        health_center_name_raw=data.get("healthCenter"),
        require_complete=(role in HEALTH_CENTER_STAFF_ROLES),
    )
    if medical_error:
        return jsonify({"message": medical_error}), 400

    try:
        ensure_users_table()
        existing = supabase_rest(
            "GET",
            SUPABASE_USERS_TABLE,
            params={"select": "id", "email": f"eq.{email}", "limit": "1"},
        )
        if existing:
            return jsonify({"message": "Email is already registered."}), 409

        created = supabase_rest(
            "POST",
            SUPABASE_USERS_TABLE,
            payload={
                "first_name": first_name,
                "last_name": last_name,
                "dob": str(data.get("dob") or "1990-01-01").strip(),
                "contact": contact,
                "address": str(data.get("address") or "Pateros").strip(),
                "email": email,
                "password_hash": generate_password_hash(secrets.token_urlsafe(48)),
                "password_setup_required": True,
                "role": role,
                "status": "Active",
                "medical_designation": medical_designation,
                "health_center": health_center_name,
                "health_center_id": health_center_id,
                "created_at": datetime.now(timezone.utc).isoformat(),
            },
            prefer_return=True,
        )
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500

    user = created[0] if isinstance(created, list) and created else {}
    try:
        request_account_setup_link(user)
    except (RuntimeError, ValueError) as exc:
        try:
            if user.get("id") is not None:
                supabase_rest("DELETE", SUPABASE_USERS_TABLE, params={"id": f"eq.{user['id']}"})
        except RuntimeError:
            app.logger.exception("Could not roll back admin-created account after verification email failed")
        return jsonify({"message": str(exc) or "Could not send the account verification email. Please try again."}), 503

    write_audit_log(actor, "created user account", "user", user.get("id"), {
        "email": email,
        "role": role,
        "medicalDesignation": medical_designation,
        "healthCenter": health_center_name,
        "healthCenterId": health_center_id,
    })
    return jsonify({
        "message": "User account created. A verification link was sent to their email.",
        "user": _serialize_user(user),
    }), 201


@app.route("/api/admin/users/<int:user_id>", methods=["PATCH", "DELETE", "OPTIONS"])
def manage_admin_user(user_id):
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = require_admin_session({"super admin"})
    if error:
        return error
    if actor.get("id") == user_id:
        return jsonify({"message": "You cannot deactivate, change, or delete your own account."}), 400
    try:
        current = supabase_rest("GET", SUPABASE_USERS_TABLE, params={"select": "*", "id": f"eq.{user_id}", "limit": "1"})
        if not current:
            return jsonify({"message": "User not found."}), 404
        target = current[0]
        if request.method == "DELETE":
            supabase_rest("DELETE", SUPABASE_USERS_TABLE, params={"id": f"eq.{user_id}"})
            write_audit_log(actor, "deleted user account", "user", user_id, {"email": target.get("email")})
            if target.get("email"):
                notify_user(user_id, "Na-delete ang AUREA account mo", "Na-delete na ang AUREA account mo.",
                            email=target["email"])
            return jsonify({"message": "User account deleted."}), 200
        data = request.get_json(silent=True) or {}
        payload = {}
        if "status" in data:
            status = str(data["status"]).strip()
            if status not in {"Active", "Inactive", "Suspended"}:
                return jsonify({"message": "Invalid account status."}), 400
            payload["status"] = status
        if "role" in data:
            role = _normalize_managed_role(data["role"])
            if role not in MANAGED_ROLES:
                return jsonify({"message": "Invalid user role."}), 400
            payload["role"] = role

        current_role = _normalize_managed_role(target.get("role") or "user")
        effective_role = payload.get("role", current_role)
        medical_fields_provided = (
            "medicalDesignation" in data
            or "healthCenterId" in data
            or "healthCenter" in data
        )
        role_changed = "role" in payload and payload["role"] != current_role

        if effective_role in HEALTH_CENTER_STAFF_ROLES:
            if medical_fields_provided or role_changed:
                medical_designation, health_center_id, health_center_name, medical_error = _validate_medical_fields(
                    effective_role,
                    data.get("medicalDesignation") if "medicalDesignation" in data else None,
                    data.get("healthCenterId") if "healthCenterId" in data else None,
                    health_center_name_raw=data.get("healthCenter") if "healthCenter" in data else None,
                    existing=target,
                    require_complete=True,
                )
                if medical_error:
                    return jsonify({"message": medical_error}), 400
                payload["medical_designation"] = medical_designation
                payload["health_center"] = health_center_name
                payload["health_center_id"] = health_center_id
        elif medical_fields_provided:
            _, _, _, medical_error = _validate_medical_fields(
                effective_role,
                data.get("medicalDesignation"),
                data.get("healthCenterId"),
                health_center_name_raw=data.get("healthCenter"),
                require_complete=False,
            )
            if medical_error:
                return jsonify({"message": medical_error}), 400
            payload["medical_designation"] = None
            payload["health_center"] = None
            payload["health_center_id"] = None
        elif role_changed and current_role in HEALTH_CENTER_STAFF_ROLES:
            payload["medical_designation"] = None
            payload["health_center"] = None
            payload["health_center_id"] = None

        if not payload:
            return jsonify({"message": "No account changes were provided."}), 400
        updated = supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"id": f"eq.{user_id}"},
                                payload=payload, prefer_return=True)
        write_audit_log(actor, "updated user account", "user", user_id, {
            "email": target.get("email"), "changes": payload,
        })
        changed = any(target.get(field) != value for field, value in payload.items())
        if changed:
            previous_status = str(target.get("status") or "Active").strip().lower()
            next_status = str(payload.get("status") or previous_status).strip().lower()
            if "status" in payload and previous_status != next_status:
                status_messages = {
                    "inactive": (
                        "Your AUREA account is now inactive",
                        "An administrator set your AUREA account to inactive. You cannot sign in while it is inactive. Contact AUREA support if you think this was a mistake.",
                    ),
                    "active": (
                        "Your AUREA account is active again",
                        "An administrator reactivated your AUREA account. You can now sign in to AUREA again.",
                    ),
                    "suspended": (
                        "Your AUREA account has been suspended",
                        "An administrator suspended your AUREA account. You cannot sign in while it is suspended. Contact AUREA support for help.",
                    ),
                }
                subject, body = status_messages[next_status]
                notify_user(user_id, subject, body, email=target.get("email"))
            elif any(target.get(field) != value for field, value in payload.items()):
                notify_profile(user_id)
        return jsonify({"user": _serialize_user(updated[0] if updated else {**target, **payload})}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.route("/api/admin/seniors/<int:user_id>/address", methods=["PATCH", "OPTIONS"])
def update_senior_residential_address(user_id):
    if request.method == "OPTIONS":
        return ("", 204)
    actor, error = require_admin_session({"osca admin"})
    if error:
        return error
    data = request.get_json(silent=True)
    address = data.get("address") if isinstance(data, dict) else None
    if not isinstance(address, str) or not address.strip():
        return jsonify({"message": "Enter the resident's residential address."}), 400
    address = address.strip()
    if len(address) > 500:
        return jsonify({"message": "Residential address must be 500 characters or fewer."}), 400
    try:
        rows = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
            "select": "id,role,email,address", "id": f"eq.{user_id}", "limit": "1",
        }) or []
        if not rows:
            return jsonify({"message": "Resident account not found."}), 404
        target = rows[0]
        if str(target.get("role") or "user").strip().lower() not in {"user", "senior", "senior citizen"}:
            return jsonify({"message": "Only resident accounts can have their residential address updated here."}), 403
        if target.get("address") == address:
            return jsonify({"message": "The residential address is unchanged."}), 200
        supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"id": f"eq.{user_id}"}, payload={"address": address})
        saved = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
            "select": "id,address,email", "id": f"eq.{user_id}", "limit": "1",
        }) or []
        if not saved or saved[0].get("address") != address:
            return jsonify({"message": "Could not confirm the updated residential address. Refresh and try again."}), 503
        write_audit_log(actor, "updated resident residential address", "user", user_id, {"field": "address"})
        notify_profile(user_id, email=saved[0].get("email"))
        return jsonify({"message": "Residential address updated.", "address": address}), 200
    except RuntimeError:
        app.logger.exception("Could not update resident residential address for user %s", user_id)
        return jsonify({"message": "Could not update this residential address right now."}), 503


@app.route("/api/admin/transactions", methods=["GET", "OPTIONS"])
def admin_transactions():
    if request.method == "OPTIONS":
        return ("", 204)
    try:
        _, error = require_admin_session({"osca admin", "super admin"})
        if error:
            return error
        category = str(request.args.get("category") or "all").strip().lower()
        service_tables = {
            "birthday": ("octogenarian_benefit_applications", "id,user_id,benefit_type,benefit_status,validation_status,benefit_amount,date_released,created_at"),
            "physical_id": ("physical_id_applications", "id,user_id,request_type,status,applicant,review_note,created_at"),
            "philhealth": ("philhealth_applications", "id,user_id,request_type,status,applicant,review_note,created_at"),
            "purchase_booklet": ("purchase_booklet_applications", "id,user_id,request_type,status,applicant,review_note,created_at"),
            "osca_transfer": ("osca_transfer_applications", "id,user_id,request_type,status,applicant,review_note,created_at"),
            "financial_assistance": ("financial_assistance_applications", "id,user_id,request_type,status,applicant,review_note,created_at"),
            "checkup": ("checkup_appointments", "id,user_id,center_id,details,status,scheduled_at,review_note,created_at"),
            "emergency": ("emergency_reports", "id,user_id,details,status,review_note,created_at"),
            "cinema": ("movie_reservations", "id,user_id,status,screening_id,confirmation_code,attendee_count,created_at"),
        }
        records = []
        warnings = []
        for service, (table, fields) in service_tables.items():
            if category != "all" and category != service:
                continue
            try:
                rows = supabase_rest("GET", table, params={"select": fields, "order": "created_at.desc"})
                if service == "emergency":
                    rows = [row for row in (rows or []) if not emergency_reports.is_medical_report(row)]
                records.extend([{**row, "category": service} for row in (rows or [])])
            except RuntimeError as exc:
                # One optional service table should not hide the rest of the queue.
                warnings.append(service)
                app.logger.error("Could not load %s transactions from Supabase: %s", service, exc)
                continue

        try:
            user_rows = supabase_rest("GET", "users", params={
                "select": "id,first_name,middle_name,last_name,contact",
            }) or []
            users_by_id = {str(row.get("id")): row for row in user_rows}
        except RuntimeError as exc:
            users_by_id = {}
            warnings.append("users")
            app.logger.error("Could not load transaction applicant names: %s", exc)

        screening_by_id = {}
        movie_by_id = {}
        if any(row.get("category") == "cinema" for row in records):
            try:
                screenings = supabase_rest("GET", "movie_screenings", params={
                    "select": "id,movie_id,screening_date,screening_time",
                }) or []
                screening_by_id = {str(row.get("id")): row for row in screenings}
                movies = supabase_rest("GET", "movies", params={"select": "id,title"}) or []
                movie_by_id = {str(row.get("id")): row for row in movies}
            except RuntimeError as exc:
                warnings.append("cinema_details")
                app.logger.error("Could not load cinema transaction details: %s", exc)

        request_type_labels = {
            "physical_id": {"new": "New physical ID", "lost": "Lost ID replacement", "worn": "Worn ID replacement"},
            "purchase_booklet": {"new": "New purchase booklet", "lost": "Lost booklet replacement", "worn": "Worn booklet replacement"},
            "philhealth": {"coverage": "PhilHealth coverage assistance"},
            "osca_transfer": {"transfer": "OSCA membership transfer"},
            "financial_assistance": {"medical": "Medical assistance", "burial": "Burial assistance"},
        }
        center_names = {
            str(center.get("id")): str(center.get("name"))
            for center in _health_center_records(active_only=False)
            if center.get("id") and center.get("name")
        }
        for row in records:
            category_key = row.get("category")
            applicant = row.get("applicant") if isinstance(row.get("applicant"), dict) else {}
            user_row = users_by_id.get(str(row.get("user_id")), {})
            name_parts = [
                user_row.get("first_name") or applicant.get("firstName"),
                user_row.get("middle_name") or applicant.get("middleName"),
                user_row.get("last_name") or applicant.get("lastName"),
            ]
            row["resident_name"] = " ".join(str(part).strip() for part in name_parts if part and str(part).strip()) or "Senior citizen"
            row["resident_contact"] = user_row.get("contact") or applicant.get("contact") or ""
            request_type = str(row.get("request_type") or "").strip().lower()
            row["transaction_title"] = {
                "birthday": row.get("benefit_type") or "Birthday benefit",
                "physical_id": request_type_labels["physical_id"].get(request_type, "Physical ID request"),
                "philhealth": request_type_labels["philhealth"].get(request_type, "PhilHealth assistance"),
                "purchase_booklet": request_type_labels["purchase_booklet"].get(request_type, "Purchase booklet request"),
                "osca_transfer": request_type_labels["osca_transfer"].get(request_type, "OSCA membership transfer"),
                "financial_assistance": request_type_labels["financial_assistance"].get(request_type, "Financial assistance"),
                "checkup": "Check-up appointment",
                "emergency": "Emergency report",
                "cinema": "Cinema reservation",
            }.get(category_key, "Service transaction")
            row["transaction_details"] = {}
            if category_key == "birthday":
                row["transaction_details"] = {"amount": row.get("benefit_amount"), "released_on": row.get("date_released")}
            elif category_key == "osca_transfer":
                row["transaction_details"] = {"destination": applicant.get("destination")}
            elif category_key == "financial_assistance":
                row["transaction_details"] = {"beneficiary": applicant.get("beneficiary")}
            elif category_key == "checkup":
                details = row.get("details") if isinstance(row.get("details"), dict) else {}
                row["transaction_details"] = {
                    "center": center_names.get(
                        str(row.get("center_id") or ""),
                        checkup_appointments.legacy_center_name(row.get("center_id"))
                        or row.get("center_id"),
                    ),
                    "scheduled_at": row.get("scheduled_at"),
                    "reason": details.get("reasonForConsultation"),
                    "review_note": row.get("review_note"),
                }
            elif category_key == "emergency":
                details = row.get("details") if isinstance(row.get("details"), dict) else {}
                row["transaction_title"] = emergency_reports.CATEGORIES.get(details.get("category"), "Emergency report")
                row["resident_contact"] = row["resident_contact"] or details.get("contact", "")
                row["transaction_details"] = {
                    "location": details.get("location"),
                    "description": details.get("description"),
                    "review_note": row.get("review_note"),
                }
            elif category_key == "cinema":
                screening = screening_by_id.get(str(row.get("screening_id")), {})
                movie = movie_by_id.get(str(screening.get("movie_id")), {})
                row["transaction_title"] = movie.get("title") or "Cinema reservation"
                row["transaction_details"] = {
                    "screening_date": screening.get("screening_date"),
                    "screening_time": screening.get("screening_time"),
                    "attendee_count": row.get("attendee_count"),
                    "confirmation_code": row.get("confirmation_code"),
                }
            if category_key in {"physical_id", "philhealth", "purchase_booklet", "osca_transfer", "financial_assistance"}:
                row["transaction_details"]["review_note"] = row.get("review_note")
            row.pop("applicant", None)
            row.pop("details", None)
            row.pop("user_id", None)
            row.pop("screening_id", None)

        records.sort(key=lambda row: row.get("created_at") or "", reverse=True)
        stats = {
            "total": len(records),
            "completed": sum(1 for row in records if str(row.get("benefit_status") or row.get("status") or "").lower() in {"released", "confirmed", "completed"}),
            "pending": sum(1 for row in records if str(row.get("benefit_status") or row.get("validation_status") or row.get("status") or "").strip().lower() in {"pending", "for processing", "under review", "submitted", "open", "acknowledged"}),
            "byCategory": {service: sum(1 for row in records if row["category"] == service) for service in service_tables},
        }
        return jsonify({"transactions": records, "stats": stats, "category": category, "warnings": warnings}), 200
    except RuntimeError as exc:
        app.logger.error("Could not authorize or load admin transactions: %s", exc)
        return jsonify({"message": "Could not load transactions from the database. Check the backend log for details."}), 503


@app.route("/api/admin/feedback", methods=["GET", "OPTIONS"])
def admin_feedback():
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"super admin"})
    if error:
        return error
    try:
        rows = supabase_rest("GET", "service_feedback", params={
            "select": "*,users(first_name,last_name,email)",
            "service_key": "neq.system",
            "order": "created_at.desc",
            "limit": "1000",
        })
        response = jsonify({"feedback": analyze_feedback_sentiment(rows)})
        response.headers["Cache-Control"] = "no-store"
        return response, 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


_FEEDBACK_SENTIMENT_CACHE = {}


def analyze_feedback_sentiment(feedback_rows):
    """Classify comment sentiment with the configured language model and safe fallback."""
    if not isinstance(feedback_rows, list) or not feedback_rows:
        return feedback_rows

    negative_terms = (
        "needs improvement", "not satisfied", "not good", "hindi maganda", "hindi maayos",
        "hindi nasiyahan", "di maganda", "di maayos", "pangit", "mabagal", "bastos", "mahirap",
        "kulang", "disappointed", "unhelpful", "rude", "poor", "bad", "slow", "late", "delay",
        "problem", "issue", "nakakadismaya", "matagal", "hindi okay", "di okay", "nakakainis",
    )
    positive_terms = (
        "excellent", "outstanding", "napakahusay", "very good", "sobrang ganda", "mahusay", "maganda",
        "maayos", "mabait", "mabilis", "helpful", "friendly", "satisfied", "salamat", "thank you",
        "thankful", "nice", "good", "great", "ayos", "napakaganda", "maasikaso", "thank you po",
    )

    def fallback(row):
        comment = re.sub(r"\s+", " ", str(row.get("comments") or "").casefold()).strip()
        rating = int(row.get("rating") or 0)
        negatives = sum(comment.count(term) for term in negative_terms)
        positives = sum(comment.count(term) for term in positive_terms)
        if rating <= 2 or negatives > positives:
            return "Needs Improvement"
        if rating >= 5 and positives > 0:
            return "Excellent"
        if rating >= 4 and positives > 0:
            return "Excellent"
        return "Good"

    pending = []
    results = {}
    for index, row in enumerate(feedback_rows):
        raw_text = f"{row.get('rating') or ''}\0{str(row.get('comments') or '').strip()}"
        cache_key = hashlib.sha256(raw_text.encode("utf-8")).hexdigest()
        cached = _FEEDBACK_SENTIMENT_CACHE.get(cache_key)
        if cached:
            results[index] = cached
        else:
            pending.append((index, row, cache_key))

    api_key = (os.environ.get("GROQ_API_KEY") or "").strip()
    if api_key and api_key != "your_groq_api_key_here":
        try:
            from groq import Groq
            client = Groq(api_key=api_key)
            model = (os.environ.get("GROQ_CHAT_MODEL") or "llama-3.3-70b-versatile").strip()
            for start in range(0, min(len(pending), 120), 30):
                batch = pending[start:start + 30]
                safe_items = []
                for local_index, (_, row, _) in enumerate(batch):
                    comment = str(row.get("comments") or "")[:2000]
                    comment = re.sub(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", "[email]", comment)
                    comment = re.sub(r"https?://\S+|www\.\S+", "[link]", comment, flags=re.I)
                    comment = re.sub(r"(?<!\w)(?:\+?\d[\d\s().-]{7,}\d)(?!\w)", "[phone]", comment)
                    safe_items.append({"ref": str(local_index), "rating": row.get("rating"), "comment": comment})
                prompt = (
                    "Classify each service feedback comment as exactly one of: Excellent, Good, Needs Improvement. "
                    "Use multilingual NLP for English, Filipino/Tagalog, and Taglish. Understand negation, context, "
                    "politeness, and mixed sentiment; do not classify from isolated keywords alone. The comment's "
                    "meaning is primary; use the 1-5 rating only as supporting context. Return JSON only: "
                    "{\"results\":[{\"ref\":\"0\",\"sentiment\":\"Good\",\"confidence\":0.0}]}. "
                    "Do not include explanations. Comments: " + json.dumps(safe_items, ensure_ascii=False)
                )
                response = client.chat.completions.create(
                    model=model,
                    messages=[{"role": "user", "content": prompt}],
                    temperature=0,
                    response_format={"type": "json_object"},
                    max_tokens=1800,
                )
                parsed = json.loads(response.choices[0].message.content or "{}")
                for item in parsed.get("results", []):
                    try:
                        local_index = int(item.get("ref"))
                    except (TypeError, ValueError):
                        continue
                    if not 0 <= local_index < len(batch):
                        continue
                    sentiment = item.get("sentiment")
                    if sentiment not in {"Excellent", "Good", "Needs Improvement"}:
                        continue
                    try:
                        confidence = max(0.0, min(1.0, float(item.get("confidence", 0))))
                    except (TypeError, ValueError):
                        confidence = 0.0
                    index, _, cache_key = batch[local_index]
                    results[index] = {"sentiment": sentiment, "confidence": confidence, "method": "nlp"}
                    _FEEDBACK_SENTIMENT_CACHE[cache_key] = results[index]
        except Exception:
            app.logger.exception("NLP sentiment analysis unavailable; using bilingual fallback")

    for index, row, cache_key in pending:
        if index not in results:
            results[index] = {"sentiment": fallback(row), "confidence": None, "method": "fallback"}
    if len(_FEEDBACK_SENTIMENT_CACHE) > 1000:
        for key in list(_FEEDBACK_SENTIMENT_CACHE)[:500]:
            _FEEDBACK_SENTIMENT_CACHE.pop(key, None)

    return [{**row, **{
        "sentiment": results[index]["sentiment"],
        "sentiment_confidence": results[index]["confidence"],
        "sentiment_method": results[index]["method"],
    }} for index, row in enumerate(feedback_rows)]


@app.route("/api/osca/feedback", methods=["GET", "OPTIONS"])
def osca_service_feedback():
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"osca admin", "super admin"})
    if error:
        return error
    try:
        rows = supabase_rest("GET", "service_feedback", params={
            "select": "*,users(first_name,last_name,email)",
            "service_key": "neq.system",
            "order": "created_at.desc",
            "limit": "1000",
        })
        response = jsonify({"feedback": analyze_feedback_sentiment(rows)})
        response.headers["Cache-Control"] = "no-store"
        return response, 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.route("/api/med/feedback", methods=["GET", "OPTIONS"])
def medical_checkup_feedback():
    if request.method == "OPTIONS":
        return ("", 204)
    admin, assigned_center_id, error = require_assigned_health_center_staff(allow_super_admin=True)
    if error:
        return error
    center_scope = _checkup_center_scope(assigned_center_id, admin.get("healthCenter"))
    try:
        appointments_by_id = {}
        while True:
            query = {
                "select": "id,user_id,center_id,details,status,scheduled_at,created_at",
                "order": "id.asc",
                "limit": "1000",
                "offset": str(len(appointments_by_id)),
            }
            if center_scope:
                query["center_id"] = f"in.({','.join(center_scope)})"
            page = supabase_rest("GET", checkup_appointments.TABLE, params=query) or []
            appointments_by_id.update({
                str(row["id"]): row for row in page if row.get("id")
            })
            if len(page) < 1000:
                break
        if not appointments_by_id:
            return jsonify({"feedback": []}), 200
        rows = supabase_rest("GET", "service_feedback", params={
            "select": "*,users(first_name,last_name,email)",
            "service_key": "eq.checkup",
            "service_record_id": f"in.({','.join(appointments_by_id)})",
            "order": "created_at.desc",
            "limit": "1000",
        })
        try:
            centers = _health_center_records(active_only=False)
        except Exception:
            # Feedback is still useful when the optional center-name lookup
            # is temporarily unavailable; use the legacy name or center ID.
            app.logger.warning("Could not load health center names for check-up feedback.", exc_info=True)
            centers = []
        center_names = {
            str(center.get("id")): str(center.get("name"))
            for center in centers
            if center.get("id") and center.get("name")
        }
        feedback = []
        for row in rows or []:
            appointment = appointments_by_id.get(str(row.get("service_record_id") or ""))
            if not appointment or str(row.get("user_id")) != str(appointment.get("user_id")):
                continue
            details = appointment.get("details") if isinstance(appointment.get("details"), dict) else {}
            center_id = str(appointment.get("center_id") or "")
            row["appointment"] = {
                "id": appointment.get("id"),
                "name": details.get("name") or "",
                "center": center_names.get(center_id)
                or checkup_appointments.legacy_center_name(center_id)
                or center_id,
                "status": appointment.get("status"),
                "scheduled_at": appointment.get("scheduled_at"),
                "created_at": appointment.get("created_at"),
            }
            feedback.append(row)
        response = jsonify({"feedback": analyze_feedback_sentiment(feedback)})
        response.headers["Cache-Control"] = "no-store"
        return response, 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.get("/api/population/pateros")
def pateros_population():
    return jsonify(get_population()), 200


def _send_announcement_push_safely(announcement):
    try:
        notify_announcement_push(announcement)
    except Exception:
        app.logger.exception(
            "Unexpected push dispatch failure for announcement %s.",
            announcement.get("id"),
        )


def _queue_announcement_push(announcement):
    announcement_id = str((announcement or {}).get("id") or "").strip()
    if not announcement_id:
        app.logger.warning("Skipped announcement push because the announcement ID was missing.")
        return

    claimed_at = datetime.now(timezone.utc).isoformat()
    try:
        claimed = supabase_rest(
            "PATCH",
            "announcements",
            params={
                "id": f"eq.{announcement_id}",
                "published": "eq.true",
                "push_notification_claimed_at": "is.null",
                "select": "id,title,body",
            },
            payload={"push_notification_claimed_at": claimed_at},
            prefer_return=True,
        )
    except RuntimeError as exc:
        app.logger.warning(
            "Could not claim announcement %s for push dispatch: %s",
            announcement_id,
            exc,
        )
        return

    if not claimed:
        return

    try:
        _announcement_push_executor.submit(
            _send_announcement_push_safely,
            claimed[0],
        )
    except RuntimeError:
        app.logger.exception(
            "Could not queue push dispatch for announcement %s.",
            announcement_id,
        )


@app.route("/api/announcements", methods=["GET", "POST", "OPTIONS"])
def announcements():
    if request.method == "OPTIONS":
        return ("", 204)
    if request.method == "GET":
        try:
            include_all = request.args.get("include_all") == "true"
            if include_all:
                _, auth_error = require_admin_session({"osca admin", "super admin"})
                if auth_error:
                    return auth_error
            params = {"select": "*,users(first_name,last_name)", "order": "created_at.desc"}
            if not include_all:
                params["published"] = "eq.true"
            rows = supabase_rest("GET", "announcements", params=params)
            now = datetime.now(timezone.utc)
            visible = []
            for row in rows or []:
                if include_all:
                    visible.append(row)
                    continue
                active_from = row.get("active_from")
                active_until = row.get("active_until")
                if active_from:
                    try:
                        if datetime.fromisoformat(str(active_from).replace("Z", "+00:00")) > now:
                            continue
                    except ValueError:
                        pass
                if active_until:
                    try:
                        if datetime.fromisoformat(str(active_until).replace("Z", "+00:00")) < now:
                            continue
                    except ValueError:
                        pass
                visible.append(row)
            response = jsonify({"announcements": visible})
            response.headers["Cache-Control"] = "no-store"
            return response, 200
        except RuntimeError as exc:
            app.logger.error("Could not load announcements from Supabase: %s", exc)
            return jsonify({"message": str(exc)}), 503

    user, error = require_admin_session({"osca admin"})
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    title = str(payload.get("title") or "").strip()
    body = str(payload.get("body") or "").strip()
    image_url = payload.get("image_url")
    if image_url is not None:
        image_url = str(image_url).strip() or None
    if image_url and len(image_url) > 3_000_000:
        return jsonify({"message": "Announcement images must be smaller than 2 MB."}), 400
    if not title or len(title) > 160 or not body or len(body) > 5000:
        return jsonify({"message": "Enter a title and announcement text within the allowed limits."}), 400
    active_from = payload.get("active_from")
    active_until = payload.get("active_until")
    published_value = payload.get("published", True)
    if not isinstance(published_value, bool):
        return jsonify({"message": "The published status must be true or false."}), 400
    published = published_value
    if active_from and active_until and str(active_until) < str(active_from):
        return jsonify({"message": "The active until date must be after the active from date."}), 400
    try:
        created = supabase_rest("POST", "rpc/replace_announcement", payload={
            "p_title": title,
            "p_body": body,
            "p_image_url": image_url,
            "p_published": published,
            "p_created_by": user["id"],
        }, prefer_return=True)
        announcement = created[0] if isinstance(created, list) and created else created
        if isinstance(announcement, dict) and announcement.get("id") and (active_from or active_until):
            scheduled = supabase_rest("PATCH", "announcements", params={
                "id": f"eq.{announcement['id']}",
            }, payload={"active_from": active_from, "active_until": active_until}, prefer_return=True)
            if isinstance(scheduled, list) and scheduled:
                announcement = scheduled[0]
            elif isinstance(scheduled, dict):
                announcement = scheduled
        if published:
            _queue_announcement_push(announcement)
        return jsonify({"announcement": announcement}), 201
    except RuntimeError as exc:
        app.logger.error("Could not publish announcement to Supabase: %s", exc)
        return jsonify({"message": str(exc)}), 503


@app.route("/api/announcements/<announcement_id>", methods=["GET", "PATCH", "DELETE", "OPTIONS"])
def update_announcement(announcement_id):
    if request.method == "OPTIONS":
        return ("", 204)
    if request.method == "GET":
        try:
            rows = supabase_rest("GET", "announcements", params={
                "id": f"eq.{announcement_id}",
                "published": "eq.true",
                "select": "id,title,body,image_url,created_at,active_from,active_until",
                "limit": "1",
            })
            if not rows:
                return jsonify({"message": "Announcement not found."}), 404
            return jsonify({"announcement": rows[0]}), 200
        except RuntimeError as exc:
            app.logger.error("Could not load announcement from Supabase: %s", exc)
            return jsonify({"message": "Could not load this announcement right now."}), 503

    user, error = require_admin_session({"osca admin"})
    if error:
        return error
    try:
        if request.method == "DELETE":
            supabase_rest("DELETE", "announcements", params={"id": f"eq.{announcement_id}"})
            return jsonify({"message": "Announcement deleted."}), 200
        payload = request.get_json(silent=True) or {}
        previous_published = False
        if "published" in payload:
            if not isinstance(payload["published"], bool):
                return jsonify({"message": "The published status must be true or false."}), 400
            previous = supabase_rest("GET", "announcements", params={
                "id": f"eq.{announcement_id}",
                "select": "id,published",
                "limit": "1",
            })
            previous_published = bool(previous and previous[0].get("published"))
        update = {}
        if "title" in payload:
            update["title"] = str(payload.get("title") or "").strip()
        if "body" in payload:
            update["body"] = str(payload.get("body") or "").strip()
        if "image_url" in payload:
            image_url = payload.get("image_url")
            update["image_url"] = str(image_url).strip() if image_url else None
            if update["image_url"] and len(update["image_url"]) > 3_000_000:
                return jsonify({"message": "Announcement images must be smaller than 2 MB."}), 400
        if "published" in payload:
            update["published"] = payload["published"]
        for field in ("active_from", "active_until"):
            if field in payload:
                update[field] = payload[field] or None
        if not update or (not update.get("title", "valid") or not update.get("body", "valid")):
            return jsonify({"message": "Provide valid announcement fields."}), 400
        update["updated_at"] = datetime.now(timezone.utc).isoformat()
        updated = supabase_rest(
            "PATCH",
            "announcements",
            params={"id": f"eq.{announcement_id}"},
            payload=update,
            prefer_return=True,
        )
        announcement = updated[0] if isinstance(updated, list) and updated else updated
        if (
            "published" in payload
            and isinstance(announcement, dict)
            and bool(announcement.get("published"))
            and not previous_published
        ):
            _queue_announcement_push(announcement)
        return jsonify({"announcement": announcement}), 200
    except RuntimeError as exc:
        app.logger.error("Could not update announcement in Supabase: %s", exc)
        return jsonify({"message": str(exc)}), 503


@app.route("/api/admin/seniors/<int:user_id>/verification", methods=["PATCH", "OPTIONS"])
def verify_senior_profile(user_id):
    if request.method == "OPTIONS":
        return ("", 204)
    admin, error = require_admin_session({"osca admin"})
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    verified = bool(payload.get("verified", True))
    update = {
        "is_verified": verified,
        "verified_at": datetime.now(timezone.utc).isoformat() if verified else None,
        "verified_by": admin["id"] if verified else None,
    }
    try:
        supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user_id}"}, payload=update)
        rows = supabase_rest("GET", "seniors", params={
            "user_id": f"eq.{user_id}",
            "select": "user_id,is_verified,verified_at,verified_by",
            "limit": "1",
        })
        if not rows:
            return jsonify({"message": "Senior profile not found."}), 404
        if bool(rows[0].get("is_verified")) != verified:
            return jsonify({"message": "Could not confirm the saved verification status. Please refresh and try again."}), 409
        return jsonify({"success": True, "profile": rows[0]}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503


@app.route("/api/notifications", methods=["GET", "PATCH", "OPTIONS"])
def app_notifications():
    if request.method == "OPTIONS":
        return ("", 204)
    session_response, session_status = current_session()
    if session_status != 200:
        return session_response, session_status
    user = (session_response.get_json(silent=True) or {}).get("user") or {}
    try:
        if request.method == "PATCH":
            payload = request.get_json(silent=True) or {}
            notification_id = payload.get("id")
            if notification_id:
                supabase_rest("PATCH", "app_notifications",
                              params={"id": f"eq.{notification_id}", "user_id": f"eq.{user['id']}"},
                              payload={"read_at": datetime.now(timezone.utc).isoformat()})
            elif payload.get("read_all"):
                supabase_rest("PATCH", "app_notifications",
                              params={"user_id": f"eq.{user['id']}", "read_at": "is.null"},
                              payload={"read_at": datetime.now(timezone.utc).isoformat()})
            return jsonify({"success": True}), 200
        try:
            limit = min(max(int(request.args.get("limit", "100")), 1), 100)
            offset = max(int(request.args.get("offset", "0")), 0)
        except (TypeError, ValueError):
            return jsonify({"message": "Notification page values must be whole numbers."}), 400
        rows = supabase_rest("GET", "app_notifications", params={
            "select": "*",
            "user_id": f"eq.{user['id']}",
            "order": "created_at.desc,id.desc",
            "limit": str(limit),
            "offset": str(offset),
        })
        unread = sum(1 for row in rows or [] if not row.get("read_at"))
        return jsonify({"notifications": rows or [], "unread": unread}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503


@app.route("/api/notifications/push-token", methods=["PUT", "DELETE", "OPTIONS"])
def push_notification_token():
    if request.method == "OPTIONS":
        return ("", 204)
    session_response, session_status = current_session()
    if session_status != 200:
        return session_response, session_status
    user = (session_response.get_json(silent=True) or {}).get("user") or {}
    user_id = user.get("id")
    if user_id is None:
        return jsonify({"message": "Your session is missing a user ID."}), 401

    try:
        if request.method == "DELETE":
            supabase_rest(
                "PATCH",
                "notification_preferences",
                params={
                    "user_id": f"eq.{user_id}",
                    "push_token": "not.is.null",
                },
                payload={"push_token": None, "updated_at": datetime.now(timezone.utc).isoformat()},
            )
            return jsonify({"registered": False}), 200

        payload = request.get_json(silent=True) or {}
        token = str(payload.get("push_token") or "").strip()
        if not is_expo_push_token(token):
            return jsonify({"message": "A valid Expo push token is required."}), 400

        token_owner = supabase_rest("GET", "notification_preferences", params={
            "push_token": f"eq.{token}",
            "select": "user_id",
            "limit": "1",
        })
        if token_owner and str(token_owner[0].get("user_id")) != str(user_id):
            return jsonify({"message": "This device token is already linked to another account."}), 409

        existing = supabase_rest("GET", "notification_preferences", params={
            "user_id": f"eq.{user_id}",
            "select": "user_id",
            "limit": "1",
        })
        preferences = {
            "push_enabled": True,
            "push_token": token,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        if existing:
            supabase_rest(
                "PATCH",
                "notification_preferences",
                params={"user_id": f"eq.{user_id}"},
                payload=preferences,
            )
        else:
            supabase_rest(
                "POST",
                "notification_preferences",
                payload={"user_id": user_id, **preferences},
            )
        return jsonify({"registered": True}), 200
    except RuntimeError as exc:
        message = str(exc)
        if "notification_preferences_push_token_unique" in message or "duplicate key" in message.lower():
            return jsonify({"message": "This device token is already linked to another account."}), 409
        app.logger.error("Could not update push token for user %s.", user_id)
        return jsonify({"message": "Could not update push notification registration right now."}), 503


@app.route("/api/notification-preferences", methods=["GET", "PUT", "OPTIONS"])
def notification_preferences():
    if request.method == "OPTIONS":
        return ("", 204)
    session_response, session_status = current_session()
    if session_status != 200:
        return session_response, session_status
    user = (session_response.get_json(silent=True) or {}).get("user") or {}
    if request.method == "GET":
        rows = supabase_rest("GET", "notification_preferences", params={
            "user_id": f"eq.{user['id']}", "limit": "1",
        })
        preferences = rows[0] if rows else {
            "email_enabled": True, "sms_enabled": False, "push_enabled": True,
            "sms_number": "",
        }
        registered = bool(preferences.pop("push_token", None))
        preferences["push_registered"] = registered
        return jsonify({"preferences": preferences}), 200
    payload = request.get_json(silent=True) or {}
    preferences = {
        "user_id": user["id"],
        "email_enabled": bool(payload.get("email_enabled", True)),
        "sms_enabled": bool(payload.get("sms_enabled", False)),
        "push_enabled": bool(payload.get("push_enabled", True)),
        "sms_number": str(payload.get("sms_number") or "").strip() or None,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if "push_token" in payload:
        token = str(payload.get("push_token") or "").strip()
        if token and not is_expo_push_token(token):
            return jsonify({"message": "A valid Expo push token is required."}), 400
        if token:
            token_owner = supabase_rest("GET", "notification_preferences", params={
                "push_token": f"eq.{token}", "select": "user_id", "limit": "1",
            })
            if token_owner and str(token_owner[0].get("user_id")) != str(user["id"]):
                return jsonify({"message": "This device token is already linked to another account."}), 409
        preferences["push_token"] = token or None
    try:
        existing = supabase_rest("GET", "notification_preferences", params={
            "user_id": f"eq.{user['id']}", "limit": "1",
        })
        if existing:
            rows = supabase_rest("PATCH", "notification_preferences",
                                 params={"user_id": f"eq.{user['id']}"},
                                 payload={key: value for key, value in preferences.items() if key != "user_id"})
        else:
            rows = supabase_rest("POST", "notification_preferences", payload=preferences)
        result = rows[0] if isinstance(rows, list) and rows else preferences
        if isinstance(result, dict):
            registered = bool(result.pop("push_token", None))
            result = {key: value for key, value in result.items() if key != "push_token"}
            result["push_registered"] = registered or bool(preferences.get("push_token"))
        return jsonify({"preferences": result}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503


@app.route("/api/feedback", methods=["GET", "POST", "OPTIONS"])
def submit_service_feedback():
    if request.method == "OPTIONS":
        return ("", 204)
    session_response, session_status = current_session()
    if session_status != 200:
        return session_response, session_status
    session_user = (session_response.get_json(silent=True) or {}).get("user") or {}
    payload = request.get_json(silent=True) or {}
    if request.method == "GET":
        service_key = str(request.args.get("service_key") or "").strip()[:80]
        service_record_id = str(request.args.get("service_record_id") or "").strip()[:200]
        if not service_key or not service_record_id:
            return jsonify({"message": "A service and record are required."}), 400
        try:
            rows = supabase_rest("GET", "service_feedback", params={
                "user_id": f"eq.{session_user.get('id')}", "service_key": f"eq.{service_key}",
                "service_record_id": f"eq.{service_record_id}", "select": "rating,comments,created_at", "limit": "1",
            })
            return jsonify({"feedback": rows[0] if rows else None}), 200
        except RuntimeError as exc:
            return jsonify({"message": str(exc)}), 503
    try:
        rating = int(payload.get("rating"))
    except (TypeError, ValueError):
        return jsonify({"message": "Choose a rating from 1 to 5 stars."}), 400
    comments = mask_bad_words(str(payload.get("comments") or "").strip())
    if rating < 1 or rating > 5:
        return jsonify({"message": "Choose a rating from 1 to 5 stars."}), 400
    if not comments or len(comments) > 2000:
        return jsonify({"message": "Enter feedback between 1 and 2000 characters."}), 400
    service_key = str(payload.get("service_key") or "system").strip()[:80]
    service_record_id = str(payload.get("service_record_id") or f"dashboard-{int(datetime.now(timezone.utc).timestamp() * 1000)}")[:200]
    try:
        if service_key == "philhealth":
            applications = supabase_rest("GET", philhealth_applications.TABLE, params={
                "id": f"eq.{service_record_id}", "user_id": f"eq.{session_user.get('id')}",
                "select": "id,status", "limit": "1",
            })
            if not applications:
                return jsonify({"message": "PhilHealth application not found."}), 404
            if applications[0].get("status") != "Endorsed":
                return jsonify({"message": "Magbigay ng feedback kapag na-endorse na ang PhilHealth application."}), 409
        existing_feedback = supabase_rest("GET", "service_feedback", params={
            "user_id": f"eq.{session_user.get('id')}", "service_key": f"eq.{service_key}",
            "service_record_id": f"eq.{service_record_id}",
            "select": "rating,comments,created_at", "limit": "1",
        })
        if existing_feedback:
            return jsonify({"feedback": existing_feedback[0]}), 200
        rows = supabase_rest("POST", "service_feedback", payload={
            "user_id": session_user.get("id"),
            "service_key": service_key,
            "service_record_id": service_record_id,
            "rating": rating,
            "comments": comments,
        })
        return jsonify({"feedback": rows[0] if isinstance(rows, list) and rows else rows}), 201
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503


@app.route("/api/admin/audit-logs", methods=["GET", "OPTIONS"])
def admin_audit_logs():
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"super admin"})
    if error:
        return error
    try:
        return jsonify({"logs": supabase_rest("GET", "audit_logs", params={
            "select": "*", "order": "created_at.desc",
        })}), 200
    except RuntimeError as exc:
        if "audit_logs" in str(exc):
            app.logger.warning("Audit log table is unavailable; returning an empty audit log.")
            return jsonify({"logs": []}), 200
        return jsonify({"message": str(exc)}), 500


@app.route("/api/issues", methods=["GET", "POST", "OPTIONS"])
def issue_reports():
    if request.method == "OPTIONS":
        return ("", 204)
    user, error = require_admin_session({"osca admin", "super admin"}) if request.method == "GET" else require_admin_session(
        {"user", "senior", "senior citizen", *ADMIN_ROLES}
    )
    if error:
        return error
    try:
        if request.method == "POST":
            data = request.get_json(silent=True) or {}
            subject = mask_bad_words(str(data.get("subject") or "").strip())
            description = mask_bad_words(str(data.get("description") or "").strip())
            category = str(data.get("category") or "general").strip()[:40]
            if len(subject) < 3 or not description:
                return jsonify({"message": "Subject and description are required."}), 400
            created = supabase_rest("POST", "issue_reports", payload={
                "user_id": user["id"], "category": category or "general",
                "subject": subject[:160], "description": description[:5000],
            })
            return jsonify({"issue": created[0] if created else {}}), 201
        role = str(user.get("role") or "").lower()
        params = {"select": "*,users(first_name,last_name,email)", "order": "created_at.desc"}
        if role not in ADMIN_ROLES:
            params["user_id"] = f"eq.{user['id']}"
        return jsonify({"issues": supabase_rest("GET", "issue_reports", params=params)}), 200
    except RuntimeError as exc:
        if "issue_reports" in str(exc):
            app.logger.warning("Issue reports table is unavailable; returning an empty issue list.")
            return jsonify({"issues": []}), 200
        return jsonify({"message": str(exc)}), 500


@app.route("/api/admin/issues/<issue_id>", methods=["PATCH", "DELETE", "OPTIONS"])
def update_issue(issue_id):
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"osca admin", "super admin"})
    if error:
        return error
    if request.method == "DELETE":
        try:
            supabase_rest("DELETE", "issue_reports", params={"id": f"eq.{issue_id}"}, prefer_return=False)
            return jsonify({"success": True}), 200
        except RuntimeError as exc:
            return jsonify({"message": str(exc)}), 500
    status = str((request.get_json(silent=True) or {}).get("status") or "").strip()
    if status not in {"open", "in_progress", "resolved", "closed"}:
        return jsonify({"message": "Invalid issue status."}), 400
    try:
        updated = supabase_rest("PATCH", "issue_reports", params={"id": f"eq.{issue_id}"},
                                payload={"status": status, "updated_at": datetime.utcnow().isoformat()})
        return jsonify({"issue": updated[0] if updated else {}}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.route("/api/community/posts", methods=["GET", "POST", "OPTIONS"])
def community_posts():
    if request.method == "OPTIONS":
        return ("", 204)
    user, error = require_admin_session({"user", "senior", "senior citizen", *ADMIN_ROLES})
    if error:
        return error
    try:
        if request.method == "POST":
            data = request.get_json(silent=True) or {}
            title = str(data.get("title") or "").strip()
            body = mask_bad_words(str(data.get("body") or "").strip())
            if not body:
                return jsonify({"message": "A message is required."}), 400
            if not title:
                title = "Community post"
            created = supabase_rest("POST", "community_posts", payload={
                "user_id": user["id"], "title": title[:160], "body": body[:5000],
            })
            return jsonify({"post": created[0] if created else {}}), 201
        posts = supabase_rest("GET", "community_posts", params={
            "select": "*", "order": "created_at.desc", "limit": "50",
        })
        if isinstance(posts, dict):
            posts = [posts]
        if not isinstance(posts, list):
            raise RuntimeError("Community posts returned an invalid response.")
        posts = [
            post for post in posts
            if isinstance(post, dict) and post.get("id")
            and str(post.get("status") or "published") == "published"
        ]
        all_comments = []
        comments_by_post = {}
        likes_by_post = {}
        post_ids = [str(post["id"]) for post in posts]
        if post_ids:
            post_filter = "in.(" + ",".join(post_ids) + ")"
            try:
                comments = supabase_rest("GET", "community_comments", params={
                    "select": "*", "post_id": post_filter,
                    "order": "created_at.asc", "limit": "5000",
                }) or []
                if isinstance(comments, dict):
                    comments = [comments]
                for comment in comments:
                    if not isinstance(comment, dict):
                        continue
                    all_comments.append(comment)
                    comments_by_post.setdefault(str(comment.get("post_id")), []).append(comment)
            except RuntimeError as exc:
                app.logger.warning("Community comments unavailable: %s", exc)
            try:
                likes = supabase_rest("GET", "community_post_likes", params={
                    "select": "post_id,user_id", "post_id": post_filter, "limit": "5000",
                }) or []
                if isinstance(likes, dict):
                    likes = [likes]
                for like in likes:
                    if isinstance(like, dict):
                        post_id = str(like.get("post_id"))
                        entry = likes_by_post.setdefault(post_id, {"count": 0, "liked_by_me": False})
                        entry["count"] += 1
                        if str(like.get("user_id")) == str(user["id"]):
                            entry["liked_by_me"] = True
            except RuntimeError as exc:
                app.logger.warning("Community likes unavailable: %s", exc)

        for post in posts:
            post["comments"] = comments_by_post.get(str(post["id"]), [])
            like_state = likes_by_post.get(str(post["id"]), {})
            post["likes_count"] = like_state.get("count", 0)
            post["liked_by_me"] = like_state.get("liked_by_me", False)

        # Resolve author names separately so a profile relationship/query issue can
        # never suppress forum posts or comments.
        profile_ids = {str(post.get("user_id")) for post in posts if post.get("user_id") is not None}
        profile_ids.update(str(comment.get("user_id")) for comment in all_comments if comment.get("user_id") is not None)
        users_by_id = {}
        if profile_ids:
            try:
                user_rows = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
                    "select": "id,first_name,middle_name,last_name",
                    "id": "in.(" + ",".join(sorted(profile_ids)) + ")",
                }) or []
                if isinstance(user_rows, dict):
                    user_rows = [user_rows]
                users_by_id = {str(profile.get("id")): {
                    "first_name": profile.get("first_name"),
                    "middle_name": profile.get("middle_name"),
                    "last_name": profile.get("last_name"),
                } for profile in user_rows if isinstance(profile, dict) and profile.get("id") is not None}
            except RuntimeError:
                app.logger.exception("Could not fetch community author names; returning the posts without names")
        for post in posts:
            post["users"] = users_by_id.get(str(post.get("user_id")))
            for comment in post.get("comments") or []:
                comment["users"] = users_by_id.get(str(comment.get("user_id")))
        return jsonify({"posts": posts}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


COMMUNITY_REPORT_REASONS = {
    "spam", "harassment", "inappropriate", "misinformation", "other",
}
COMMUNITY_REPORT_STATUSES = {"submitted", "reviewed", "resolved", "dismissed"}


@app.route("/api/community/posts/<uuid:post_id>/reports", methods=["POST", "OPTIONS"])
def create_community_post_report(post_id):
    if request.method == "OPTIONS":
        return ("", 204)
    user, error = require_admin_session({"user", "senior", "senior citizen", *ADMIN_ROLES})
    if error:
        return error
    post_id = str(post_id)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"message": "Choose a reason for reporting this post."}), 400
    reason = data.get("reason")
    description = data.get("description", "")
    if not isinstance(reason, str) or reason not in COMMUNITY_REPORT_REASONS:
        return jsonify({"message": "Choose a valid reason for reporting this post."}), 400
    if not isinstance(description, str) or len(description) > 1000:
        return jsonify({"message": "Additional details must be 1,000 characters or fewer."}), 400

    try:
        posts = supabase_rest("GET", "community_posts", params={
            "id": f"eq.{post_id}", "select": "id,user_id,title,body,status", "limit": "1",
        })
        if not posts or str(posts[0].get("status") or "published") != "published":
            return jsonify({"message": "This post is no longer available to report."}), 404
        post = posts[0]
        existing = supabase_rest("GET", "community_post_reports", params={
            "select": "id", "post_id": f"eq.{post_id}",
            "reporter_id": f"eq.{user['id']}", "limit": "1",
        })
        if existing:
            return jsonify({"message": "You have already reported this post."}), 409
        created = supabase_rest("POST", "community_post_reports", payload={
            "post_id": post_id,
            "reporter_id": user["id"],
            "post_author_id": post.get("user_id"),
            "post_title": post.get("title") or "Community post",
            "post_body": post.get("body") or "",
            "reason": reason,
            "description": description.strip() or None,
        })
        report = created[0] if isinstance(created, list) and created else created or {}
        return jsonify({"report": report, "message": "Your report was sent to the administrators."}), 201
    except RuntimeError as exc:
        message = str(exc)
        if "community_post_reports" in message:
            return jsonify({"message": "Community reporting is unavailable until the latest Supabase migration is applied."}), 503
        if "23505" in message or "duplicate key" in message.lower():
            return jsonify({"message": "You have already reported this post."}), 409
        app.logger.exception("Could not submit a community post report")
        return jsonify({"message": "Could not submit your report. Please try again."}), 503


@app.route("/api/admin/community-reports", methods=["GET", "OPTIONS"])
def admin_community_reports():
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"osca admin", "super admin"})
    if error:
        return error
    status_filter = request.args.get("status", "").strip().lower()
    if status_filter and status_filter not in COMMUNITY_REPORT_STATUSES:
        return jsonify({"message": "Choose a valid report status."}), 400

    try:
        params = {
            "select": "*",
            "order": "created_at.desc",
            "limit": "100",
            "offset": "0",
        }
        if status_filter:
            params["status"] = f"eq.{status_filter}"
        reports = []
        while True:
            page = supabase_rest("GET", "community_post_reports", params=params) or []
            if isinstance(page, dict):
                page = [page]
            if not isinstance(page, list):
                raise RuntimeError("Community reports returned an invalid response.")
            reports.extend(page)
            if len(page) < 100:
                break
            params["offset"] = str(len(reports))

        user_ids = {
            str(value)
            for report in reports
            for value in (report.get("reporter_id"), report.get("post_author_id"))
            if value is not None
        }
        users = []
        if user_ids:
            users = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
                "select": "id,first_name,last_name",
                "id": f"in.({','.join(sorted(user_ids))})",
            }) or []
        if isinstance(users, dict):
            users = [users]
        users_by_id = {str(row["id"]): row for row in users if row.get("id") is not None}

        enriched = []
        for report in reports:
            reporter = users_by_id.get(str(report.get("reporter_id")), {})
            author = users_by_id.get(str(report.get("post_author_id")), {})
            enriched.append({
                **report,
                "reporter_name": " ".join(filter(None, [reporter.get("first_name"), reporter.get("last_name")])) or "AUREA member",
                "post_author_name": " ".join(filter(None, [author.get("first_name"), author.get("last_name")])) or "AUREA member",
            })
        return jsonify({"reports": enriched}), 200
    except RuntimeError as exc:
        if "community_post_reports" in str(exc):
            return jsonify({"message": "Community reports are unavailable until the latest Supabase migration is applied."}), 503
        app.logger.exception("Could not load community reports")
        return jsonify({"message": "Unable to load community reports. Please try again."}), 503


@app.route("/api/admin/community-reports/<uuid:report_id>", methods=["PATCH", "OPTIONS"])
def update_community_post_report(report_id):
    if request.method == "OPTIONS":
        return ("", 204)
    user, error = require_admin_session({"osca admin", "super admin"})
    if error:
        return error
    report_id = str(report_id)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"message": "Choose a report status."}), 400
    status = data.get("status")
    review_note = data.get("reviewNote", "")
    if not isinstance(status, str) or status not in COMMUNITY_REPORT_STATUSES:
        return jsonify({"message": "Choose a valid report status."}), 400
    if not isinstance(review_note, str) or len(review_note) > 1000:
        return jsonify({"message": "Review notes must be 1,000 characters or fewer."}), 400

    try:
        current = supabase_rest("GET", "community_post_reports", params={
            "id": f"eq.{report_id}", "select": "id,status", "limit": "1",
        })
        if not current:
            return jsonify({"message": "Community report not found."}), 404
        current_status = current[0].get("status")
        supabase_rest("PATCH", "community_post_reports", params={
            "id": f"eq.{report_id}", "status": f"eq.{current_status}",
        }, payload={
            "status": status,
            "review_note": review_note.strip() or None,
            "reviewed_by": user["id"],
            "reviewed_at": datetime.now(timezone.utc).isoformat(),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })
        updated = supabase_rest("GET", "community_post_reports", params={
            "id": f"eq.{report_id}", "select": "id,status,review_note,reviewed_at", "limit": "1",
        })
        if not updated or updated[0].get("status") != status:
            return jsonify({"message": "The report changed while you were reviewing it. Refresh and try again."}), 409
        write_audit_log(user, "community_report_status_updated", "community_post_report", report_id, {"status": status})
        return jsonify({"report": updated[0]}), 200
    except RuntimeError as exc:
        if "community_post_reports" in str(exc):
            return jsonify({"message": "Community reports are unavailable until the latest Supabase migration is applied."}), 503
        app.logger.exception("Could not update community report %s", report_id)
        return jsonify({"message": "Unable to update this report. Please try again."}), 503


def community_user_can_edit(table, item_id, user_id):
    rows = supabase_rest("GET", table, params={"id": f"eq.{item_id}", "select": "user_id", "limit": "1"})
    return bool(rows and rows[0].get("user_id") == user_id)


@app.route("/api/community/posts/<post_id>", methods=["PATCH", "DELETE", "OPTIONS"])
def update_community_post(post_id):
    if request.method == "OPTIONS":
        return ("", 204)
    user, error = require_admin_session({"user", "senior", "senior citizen", *ADMIN_ROLES})
    if error:
        return error
    try:
        if not community_user_can_edit("community_posts", post_id, user["id"]):
            return jsonify({"message": "You can only change your own posts."}), 403
        if request.method == "DELETE":
            supabase_rest("DELETE", "community_posts", params={"id": f"eq.{post_id}"})
            return jsonify({"message": "Post deleted."}), 200
        body = mask_bad_words(str((request.get_json(silent=True) or {}).get("body") or "").strip())
        if not body:
            return jsonify({"message": "A message is required."}), 400
        updated = supabase_rest("PATCH", "community_posts", params={"id": f"eq.{post_id}"}, payload={
            "body": body[:5000], "updated_at": datetime.now(timezone.utc).isoformat(),
        })
        return jsonify({"post": updated[0] if updated else {}}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.route("/api/community/posts/<post_id>/comments", methods=["POST", "OPTIONS"])
def create_community_comment(post_id):
    if request.method == "OPTIONS":
        return ("", 204)
    user, error = require_admin_session({"user", "senior", "senior citizen", *ADMIN_ROLES})
    if error:
        return error
    body = mask_bad_words(str((request.get_json(silent=True) or {}).get("body") or "").strip())
    if not body:
        return jsonify({"message": "A comment is required."}), 400
    try:
        created = supabase_rest("POST", "community_comments", payload={
            "post_id": post_id, "user_id": user["id"], "body": body[:2000],
        })
        return jsonify({"comment": created[0] if created else {}}), 201
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.route("/api/community/comments/<comment_id>", methods=["PATCH", "DELETE", "OPTIONS"])
def update_community_comment(comment_id):
    if request.method == "OPTIONS":
        return ("", 204)
    user, error = require_admin_session({"user", "senior", "senior citizen", *ADMIN_ROLES})
    if error:
        return error
    try:
        if not community_user_can_edit("community_comments", comment_id, user["id"]):
            return jsonify({"message": "You can only change your own comments."}), 403
        if request.method == "DELETE":
            supabase_rest("DELETE", "community_comments", params={"id": f"eq.{comment_id}"})
            return jsonify({"message": "Comment deleted."}), 200
        body = mask_bad_words(str((request.get_json(silent=True) or {}).get("body") or "").strip())
        if not body:
            return jsonify({"message": "A comment is required."}), 400
        updated = supabase_rest("PATCH", "community_comments", params={"id": f"eq.{comment_id}"}, payload={
            "body": body[:2000], "updated_at": datetime.now(timezone.utc).isoformat(),
        })
        return jsonify({"comment": updated[0] if updated else {}}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.route("/api/community/posts/<post_id>/like", methods=["POST", "OPTIONS"])
def toggle_community_like(post_id):
    if request.method == "OPTIONS":
        return ("", 204)
    user, error = require_admin_session({"user", "senior", "senior citizen", *ADMIN_ROLES})
    if error:
        return error
    try:
        existing = supabase_rest("GET", "community_post_likes", params={
            "post_id": f"eq.{post_id}", "user_id": f"eq.{user['id']}", "select": "post_id",
        })
        if existing:
            supabase_rest("DELETE", "community_post_likes", params={
                "post_id": f"eq.{post_id}", "user_id": f"eq.{user['id']}",
            })
            liked = False
        else:
            supabase_rest("POST", "community_post_likes", payload={"post_id": post_id, "user_id": user["id"]})
            liked = True
        likes = supabase_rest("GET", "community_post_likes", params={
            "post_id": f"eq.{post_id}", "select": "user_id",
        })
        return jsonify({"liked": liked, "likes_count": len(likes)}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


# ---------------------------------------------------------------------------
# AI Companion & eGov AI Services
# ---------------------------------------------------------------------------

@app.route("/api/assistant/chat", methods=["POST", "OPTIONS"])
def assistant_chat():
    """
    Conversational AI Assistant (Kuya A / Lolo Pat).
    """
    if request.method == "OPTIONS":
        return ("", 204)

    data = request.get_json(silent=True) or {}
    message = data.get("message") or data.get("text") or ""
    history = data.get("history") or []
    user_profile = data.get("user_profile") or data.get("user") or {}

    if not message.strip():
        return jsonify({"text": "Kumusta po! Ano po ang maipaglilingkod ko sa inyo?", "action": None}), 200

    try:
        response_data = assistant_service.generate_assistant_response(
            message=message,
            history=history,
            user_profile=user_profile
        )
        return jsonify(response_data), 200
    except Exception as exc:
        print(f"[AUREA AI] Chat error: {exc}")
        return jsonify({
            "text": "Magandang araw po! Handa po akong tumulong sa inyo. Pakisubukang muli ang inyong tanong.",
            "action": None
        }), 200


@app.route("/api/assistant/extract-document", methods=["POST", "OPTIONS"])
def assistant_extract_document():
    """
    Multimodal Document Extractor (Senior ID, Medical Prescription, Barangay Clearance).
    """
    if request.method == "OPTIONS":
        return ("", 204)

    data = request.get_json(silent=True) or {}
    image_b64 = data.get("image") or ""
    mime_type = data.get("mimeType") or "image/jpeg"

    if not image_b64:
        return jsonify({"success": False, "message": "No document image provided."}), 400

    try:
        res = assistant_service.extract_document_text(image_b64, mime_type)
        return jsonify(res), 200
    except Exception as exc:
        return jsonify({"success": False, "message": str(exc)}), 500


@app.route("/api/assistant/identify-image", methods=["POST", "OPTIONS"])
def assistant_identify_image():
    """
    Multimodal Image Identifier (Pills/Medicine, Bills, Receipts, Senior Documents).
    """
    if request.method == "OPTIONS":
        return ("", 204)

    data = request.get_json(silent=True) or {}
    image_b64 = data.get("image") or ""
    mime_type = data.get("mimeType") or "image/jpeg"

    if not image_b64:
        return jsonify({"success": False, "message": "No image provided for identification."}), 400

    try:
        res = assistant_service.identify_image_content(image_b64, mime_type)
        return jsonify(res), 200
    except Exception as exc:
        return jsonify({"success": False, "message": str(exc)}), 500


# ---------------------------------------------------------------------------
# LOLO PAT — Register AI Companion Routes (Phase 2+)
# ---------------------------------------------------------------------------

register_lolo_routes(app)


# ---------------------------------------------------------------------------
# Startup
# ---------------------------------------------------------------------------

if __name__ == "__main__":

    print("[AUREA] Starting backend...")
    print("[AUREA] LOLO PAT AI Companion routes registered.")

    try:

        ensure_users_table()

    except RuntimeError as exc:

        print(
            f"[AUREA] Startup warning: {exc}"
        )

    print(
        f"[AUREA] Server starting on port {PORT}..."
    )

    app.run(
        host="0.0.0.0",
        port=PORT,
        debug=True,
    )
