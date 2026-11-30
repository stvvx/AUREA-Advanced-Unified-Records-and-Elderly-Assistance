import base64
import secrets
import ipaddress
from decimal import Decimal, InvalidOperation
import mimetypes
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import re
import requests
from dotenv import load_dotenv
from services.birthday_benefit_table import renamed_birthday_benefit_path
from services.email_notifications import ACTIVITY_LABELS, PROFILE_CHECKLIST, notify_activity, notify_profile, notify_user
from flask import Flask, jsonify, request, send_file
from itsdangerous import URLSafeTimedSerializer, BadSignature
from services.registration_id import scan_registration_id
from werkzeug.security import check_password_hash, generate_password_hash

import face_verifier
import assistant_service
from routes import register_lolo_routes
from services.senior_categories import SENIOR_CATEGORIES
from services.senior_profiles import with_senior_fields, income_source_patch
from services import checkup_appointments, emergency_reports, financial_assistance, osca_transfer_applications, philhealth_applications, physical_ids, purchase_booklet_applications, social_pension_applications
from services.senior_eligibility import senior_service_eligibility_message
from services.service_records import service_records
from services.psa_population import get_population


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

_table_ready = False

app = Flask(__name__)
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


def supabase_rest(
    method: str,
    table: str,
    *,
    params=None,
    payload=None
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
        response = requests.request(
            method.upper(),
            url,
            headers=_rest_headers(
                prefer_return=(method.upper() == "POST" or
                               (table in ACTIVITY_LABELS and method.upper() in {"PATCH", "DELETE"}
                                and bool(os.environ.get("SMTP_HOST", "").strip())))
            ),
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
            return supabase_rest(method, renamed_path, params=params, payload=payload)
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
    if request.path.startswith(("/api/physical-id", "/api/philhealth", "/api/social-pension", "/api/purchase-booklet", "/api/osca-transfer", "/api/checkup-appointments", "/api/emergency-reports", "/api/financial-assistance")):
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

    notify_user(user.get("id"), "Welcome po sa AUREA!",
                "Ready na ang AUREA account mo. Narito ang checklist para makapagsimula sa mga serbisyo ng Pateros.",
                email=user.get("email"), requirements=PROFILE_CHECKLIST)
    return jsonify({
        "message": "Account created successfully.",
        "userId": user.get("id"),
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


def issue_user_session(user):
    token = secrets.token_urlsafe(48)
    expires = datetime.now(timezone.utc) + timedelta(days=7)
    supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"id": f"eq.{user['id']}"}, payload={
        "token": token, "token_expires_at": expires.isoformat(), "ip_address": client_ip_address(),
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
    rows = supabase_rest("GET", SUPABASE_USERS_TABLE, params={
        "token": f"eq.{token}", "select": "*", "limit": "1",
    })
    if not rows:
        return jsonify({"message": "Your session has ended. Please log in again."}), 401
    try:
        expires = datetime.fromisoformat(str(rows[0].get("token_expires_at") or "").replace("Z", "+00:00"))
        if expires <= datetime.now(timezone.utc):
            raise ValueError()
    except (ValueError, TypeError):
        return jsonify({"message": "Your session has expired. Please log in again."}), 401
    return jsonify({"user": _serialize_user(rows[0])}), 200


@app.route("/api/auth/logout", methods=["POST"])
def logout_session():
    token = bearer_session_token()
    if len(token) < 32 or len(token) > 256:
        return jsonify({"message": "Invalid session token."}), 401
    # Matching the token also prevents an old device from clearing a newer login.
    supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"token": f"eq.{token}"}, payload={
        "token": None, "token_expires_at": None,
    })
    return jsonify({"message": "Logged out."}), 200


# ---------------------------------------------------------------------------
# Login
# ---------------------------------------------------------------------------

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

    if not email or not password:
        return jsonify({
            "message": "Email and password are required."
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

    # Validate login
    if (
        not user
        or not check_password_hash(
            user["password_hash"],
            password
        )
    ):

        return jsonify({
            "message": "Invalid email or password."
        }), 401

    try:
        response_user = _serialize_user(user)
        if not requires_face_verification(user.get("role")):
            response_user = issue_user_session(user)
        response_user.update({
            "requiresFaceVerification": requires_face_verification(user.get("role")),
            "hasEnrolledFace": bool(user.get("avatar_url")),
        })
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
    user_id = data.get("userId") or data.get("id")
    image_b64 = data.get("image")
    mime_type = data.get("mimeType", "image/jpeg")

    if not user_id:
        return jsonify({"message": "User ID is required."}), 400

    if not image_b64:
        return jsonify({"message": "No image provided for enrollment."}), 400

    validation = face_verifier.validate_enrollment_photo(image_b64)
    if not validation["valid"]:
        return jsonify({
            "success": False,
            "message": validation["message"],
        }), 400

    try:
        ensure_users_table()

        user_result = supabase_rest(
            "GET",
            SUPABASE_USERS_TABLE,
            params={
                "select": "id,role",
                "id": f"eq.{user_id}",
                "limit": "1",
            },
        )
        if not user_result:
            return jsonify({"message": "User not found."}), 404
        if not requires_face_verification(user_result[0].get("role")):
            return jsonify({
                "success": False,
                "message": "Face enrollment is not required for this account.",
            }), 403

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

SELECT_FIELDS = "id,first_name,middle_name,last_name,dob,gender,civil_status,contact,address,email,avatar_url,birth_certificate,children,role,created_at"


def _serialize_user(u: dict) -> dict:
    sig = (
        u.get("digital_signature")
        or u.get("signature")
        or u.get("signature_url")
        or u.get("digital_signature_url")
        or ""
    )
    birth_cert = u.get("birth_certificate") or u.get("birthcert") or None
    return {
        "id": u.get("id"),
        "firstName": u.get("first_name") or "",
        "middleName": u.get("middle_name") or "",
        "lastName": u.get("last_name") or "",
        "dob": u.get("dob") or "",
        "gender": u.get("gender") or "",
        "civilStatus": u.get("civil_status") or "",
        "contact": u.get("contact") or "",
        "address": u.get("address") or "",
        "email": u.get("email") or "",
        "avatarUrl": u.get("avatar_url") or "",
        "birthcert": birth_cert,
        "birthCertificate": birth_cert,
        "children": u.get("children") or [],
        "signature": sig,
        "digitalSignature": sig,
        "role": u.get("role") or "user",
        "status": u.get("status") or "Active",
        "accountStatus": u.get("status") or "Active",
        "createdAt": u.get("created_at") or "",
        "oscaIdNumber": u.get("osca_id_number") or "",
        "spouse": u.get("spouse") or "",
        "monthlyIncome": u.get("monthly_income"),
        "sourceOfIncome": u.get("source_of_income"),
        "occupation": u.get("occupation"),
        "category": u.get("category") or "",
        "isVerified": u.get("is_verified", False),
        "verifiedAt": u.get("verified_at"),
        "verifiedBy": u.get("verified_by"),
    }


@app.route("/api/user/<int:user_id>", methods=["GET", "PUT", "OPTIONS"])
def user_profile(user_id):
    if request.method == "OPTIONS":
        return ("", 204)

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
        profiles = supabase_rest("GET", "seniors", params={
            "select": "is_verified,verified_at,verified_by", "user_id": f"eq.{user_id}", "limit": "1",
        })
        if profiles:
            serialized["isVerified"] = bool(profiles[0].get("is_verified"))
            serialized["verifiedAt"] = profiles[0].get("verified_at")
            serialized["verifiedBy"] = profiles[0].get("verified_by")
        return jsonify({"user": serialized}), 200

    # --- PUT ---
    data = request.get_json(silent=True) or {}
    payload = {}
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
        "birthcert": "birth_certificate",
        "birthCertificate": "birth_certificate",
        "birth_certificate": "birth_certificate",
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

    if "address" in data or any(k in data for k in ["houseNo", "street", "subdivision", "barangay"]):
        payload["address"] = normalize_address(data)

    if not payload:
        if senior_income is not None:
            supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user_id}"}, payload=senior_income)
        if sig_val is not None or senior_income is not None:
            rows = supabase_rest("GET", SUPABASE_USERS_TABLE, params={"id": f"eq.{user_id}", "select": "*", "limit": "1"})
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

    if senior_income is not None:
        try:
            supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user_id}"}, payload=senior_income)
        except RuntimeError as exc:
            return jsonify({"message": str(exc)}), 500
    u = updated[0] if updated else {}
    u = with_senior_fields([u], supabase_rest)[0] if u else u
    if u:
        notify_profile(user_id, email=u.get("email"))
    return jsonify({"message": "Profile updated.", "user": _serialize_user(u)}), 200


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


@app.route("/api/user/<int:user_id>/avatar", methods=["POST", "OPTIONS"])
def upload_avatar(user_id):
    if request.method == "OPTIONS":
        return ("", 204)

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

    if request.method == "DELETE":
        try:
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

            # Try cleaning up storage file as well
            try:
                for ext in [".pdf", ".png", ".jpg"]:
                    file_path = f"user_{user_id}/birth_certificate{ext}"
                    storage_del_url = f"{SUPABASE_URL}/storage/v1/object/{SUPABASE_STORAGE_BUCKET}/{file_path}"
                    requests.delete(
                        storage_del_url,
                        headers={
                            "apikey": SUPABASE_SERVICE_ROLE_KEY,
                            "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
                        },
                        timeout=10,
                    )
            except Exception:
                pass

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
        storage_url = f"{SUPABASE_URL}/storage/v1/object/{SUPABASE_STORAGE_BUCKET}/{file_path}"
        headers = {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
            "Content-Type": mime_type,
            "x-upsert": "true",
        }
        response = requests.put(storage_url, headers=headers, data=file_bytes, timeout=30)
        if not response.ok:
            return jsonify({"message": f"Birth certificate upload failed: {response.text or response.reason}"}), 500

        public_url = f"{SUPABASE_URL}/storage/v1/object/public/{SUPABASE_STORAGE_BUCKET}/{file_path}?v={int(time.time())}"
        patch_url = f"{SUPABASE_URL}/rest/v1/{SUPABASE_USERS_TABLE}"
        headers = _rest_headers(prefer_return=True)

        # Try 'birth_certificate' first (the actual column in Supabase), fallback to 'birthcert'
        patch_response = requests.patch(
            patch_url,
            headers=headers,
            params={"id": f"eq.{user_id}"},
            json={"birth_certificate": public_url},
            timeout=15,
        )
        if not patch_response.ok:
            patch_response = requests.patch(
                patch_url,
                headers=headers,
                params={"id": f"eq.{user_id}"},
                json={"birthcert": public_url},
                timeout=15,
            )

        if not patch_response.ok:
            detail = patch_response.json().get("message", patch_response.text) if patch_response.content else patch_response.text
            return jsonify({"message": f"Could not save birth certificate: {detail}"}), 500

        if patch_response.content and (rows := patch_response.json()):
            notify_profile(user_id, email=rows[0].get("email"))
        return jsonify({
            "birthcert": public_url,
            "birth_certificate": public_url,
            "birthCertificate": public_url,
        }), 200
    except (ValueError, base64.binascii.Error):
        return jsonify({"message": "Invalid birth certificate file data."}), 400
    except Exception as exc:
        return jsonify({"message": str(exc)}), 500


# ---------------------------------------------------------------------------
# Digital Signature Upload / Save
# ---------------------------------------------------------------------------

@app.route("/api/user/<int:user_id>/signature", methods=["POST", "OPTIONS"])
def save_digital_signature(user_id):
    if request.method == "OPTIONS":
        return ("", 204)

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


@app.route("/api/emergency-reports", methods=["GET", "POST", "OPTIONS"])
def resident_emergency_reports():
    if request.method == "OPTIONS":
        return "", 204
    profile, error = require_admin_session({"user", "senior", "senior citizen"})
    if error:
        return error
    request.max_content_length = 16 * 1024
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
        details["reporter"] = " ".join(filter(None, (profile.get("firstName"), profile.get("lastName"))))
        try:
            rows = supabase_rest("POST", reports.TABLE, params={"select": reports.SUMMARY}, payload={
                "user_id": profile["id"], "request_key": key, "details": details,
            })
        except RuntimeError:
            existing = supabase_rest("GET", reports.TABLE, params={**params, "request_key": f"eq.{key}"})
            if existing:
                return jsonify({"report": existing[0]}), 200
            raise
        return jsonify({"report": rows[0]}), 201
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError:
        app.logger.error("Emergency report storage request failed")
        return jsonify({"message": "Hindi ma-save ngayon ang report. Kung kailangan ng agarang tulong, tumawag sa 911."}), 503


@app.route("/api/emergency-reports/staff", methods=["GET", "OPTIONS"], defaults={"report_id": None})
@app.route("/api/emergency-reports/staff/<uuid:report_id>", methods=["GET", "PATCH", "OPTIONS"])
def staff_emergency_reports(report_id):
    if request.method == "OPTIONS":
        return "", 204
    _, error = require_admin_session({"osca admin"})
    if error:
        return error
    reports = emergency_reports
    try:
        if report_id is None:
            offset = max(0, request.args.get("offset", default=0, type=int))
            rows = supabase_rest("GET", reports.TABLE, params={
                "select": f"{reports.SUMMARY},reporter:details->>reporter", "status": "in.(Submitted,Acknowledged)",
                "order": "created_at.desc,id.desc", "limit": "26", "offset": str(offset),
            }) or []
            return jsonify({"reports": rows[:25], "hasMore": len(rows) > 25, "categories": reports.CATEGORIES})
        params = {"id": f"eq.{report_id}"}
        rows = supabase_rest("GET", reports.TABLE, params=params)
        if not rows:
            return jsonify({"message": "Hindi makita ang report."}), 404
        report = rows[0]
        if request.method == "GET":
            return jsonify({"report": report})
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise ValueError("Ilagay ang status ng report.")
        status, note = data.get("status"), data.get("note", "")
        if not status or status != reports.TRANSITIONS.get(report["status"]):
            return jsonify({"message": "Nagbago na ang status. I-refresh ang listahan."}), 409
        if not isinstance(note, str) or len(note) > 500 or (status == "Closed" and not note.strip()):
            raise ValueError("Ilagay ang follow-up note bago isara ang report. Hanggang 500 characters.")
        update = {"status": status, "review_note": note.strip() or None}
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
            return jsonify({
                "appointment": latest,
                "centers": appointments.centers(),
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
        center_id = data.get("centerId")
        if not isinstance(center_id, str) or center_id not in appointments.CENTERS:
            raise ValueError("Piliin ang health center para sa barangay mo.")
        details = appointments.patient_details(data)
        details["dateOfBirth"] = profile["dob"]
        try:
            rows = supabase_rest("POST", appointments.TABLE, params={"select": appointments.SUMMARY}, payload={
                "user_id": profile["id"], "center_id": center_id, "details": details,
            })
        except RuntimeError:
            existing = supabase_rest("GET", appointments.TABLE, params={**params, "status": "in.(Pending,Confirmed)"})
            if existing:
                return jsonify({"appointment": existing[0]}), 200
            raise
        return jsonify({"appointment": rows[0]}), 201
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
    _, error = require_admin_session({"med admin"})
    if error:
        return error
    appointments = checkup_appointments
    try:
        if appointment_id is None:
            offset = max(0, request.args.get("offset", default=0, type=int))
            rows = supabase_rest("GET", appointments.TABLE, params={
                "select": f"{appointments.SUMMARY},name:details->>name", "status": "in.(Pending,Confirmed)",
                "order": "created_at.asc,id.asc", "limit": "26", "offset": str(offset),
            }) or []
            return jsonify({"appointments": rows[:25], "hasMore": len(rows) > 25, "centers": appointments.centers()})
        params = {"id": f"eq.{appointment_id}"}
        rows = supabase_rest("GET", appointments.TABLE, params=params)
        if not rows:
            return jsonify({"message": "Hindi makita ang appointment."}), 404
        current = rows[0]
        if request.method == "GET":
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
        return jsonify({"appointment": updated[0]})
    except ValueError as exc:
        return jsonify({"message": str(exc)}), 400
    except RuntimeError:
        app.logger.error("Check-up staff queue storage request failed")
        return jsonify({"message": "Hindi ma-process ngayon ang appointment. Subukan ulit."}), 503


OSCA_DOCUMENT_SERVICES = {
    "physical-id": (physical_ids, ("Pending", "Ready for pickup"), None),
    "philhealth": (philhealth_applications, ("Pending", "Endorsed"), "coverage"),
    "social-pension": (social_pension_applications, ("Pending", "Endorsed", "Approved"), "social-pension"),
    "purchase-booklet": (purchase_booklet_applications, ("Pending", "Ready for pickup"), None),
    "osca-transfer": (osca_transfer_applications, ("Pending", "Ready for pickup", "Released"), "transfer"),
    "financial-assistance": (financial_assistance, ("Pending", "Endorsed", "Ready for pickup"), None),
}
OSCA_DOCUMENT_ROUTE = '/api/<any("physical-id",philhealth,"social-pension","purchase-booklet","osca-transfer","financial-assistance"):service>'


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
    if service in {"social-pension", "financial-assistance"} and representative:
        return jsonify({"message": "Gamitin ang sariling account ng applicant para i-submit ito."}), 400
    represented = data.get("represented") == "true" if request.method == "GET" else bool(representative)
    if service == "social-pension":
        requirements, reused = social_pension_applications.requirement_check(profile)
    elif service == "philhealth":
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
            elif financial and request_type == "burial":
                select += ",beneficiary:applicant->>beneficiary"
            previous = supabase_rest("GET", table, params={
                "id": f"eq.{latest['id']}", "user_id": params["user_id"], "select": select,
            })
            if previous:
                previous_destination = previous[0].get("destination")
                previous_beneficiary = previous[0].get("beneficiary")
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
            return jsonify({"requirements": requirements, "application": latest})
        if latest and latest["status"] in open_statuses:
            return jsonify({"message": "May application ka na para sa serbisyong ito. I-check ang status nito."}), 409
        if requirements["eligibilityMessage"]:
            return jsonify({"message": requirements["eligibilityMessage"]}), 403
        if requirements["missingProfile"]:
            raise ValueError("Kumpletuhin muna ang kulang na detalye sa profile.")
        if requirements["needsSignature"]:
            raise ValueError("Lagyan muna ng pirma ang Digital ID mo.")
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
        if service in {"social-pension", "philhealth"}:
            applicant["indigency_declared"] = True
        if service == "osca-transfer":
            applicant["destination"] = destination
        if financial and request_type == "burial":
            applicant["beneficiary"] = beneficiary.strip()
        try:
            rows = supabase_rest("POST", table, params={"select": physical_ids.SUMMARY}, payload={
                "user_id": profile["id"], "request_type": request_type,
                "applicant": applicant,
                "attachments": attachments,
            })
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
            rows = supabase_rest("GET", table, params={
                "select": f"{physical_ids.SUMMARY},first_name:applicant->>firstName,last_name:applicant->>lastName",
                "order": "created_at.desc,id.desc", "limit": "51", "offset": str(offset),
                "status": f"in.({','.join(transitions)})",
            })
            return jsonify({"applications": rows[:50], "hasMore": len(rows) > 50})
        params = {"id": f"eq.{application_id}"}
        rows = supabase_rest("GET", table, params=params)
        if not rows:
            return jsonify({"message": "Application not found."}), 404
        record = rows[0]
        if request.method == "GET":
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


@app.route("/api/admin/service-records", methods=["GET", "OPTIONS"])
def admin_service_records():
    if request.method == "OPTIONS":
        return ("", 204)
    try:
        session, status = current_session()
        if status != 200:
            return session, status
        role = str(session.get_json()["user"].get("role") or "").strip().lower()
        if role not in {"osca admin", "super admin"}:
            return jsonify({"message": "Administrator access is required."}), 403
        return jsonify({"records": service_records(supabase_rest, SUPABASE_USERS_TABLE)}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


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


@app.route("/api/admin/users", methods=["GET", "OPTIONS"])
def admin_users():
    if request.method == "OPTIONS":
        return ("", 204)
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
        seniors = supabase_rest("GET", "seniors", params={"select": "user_id,is_verified,verified_at,verified_by", "limit": "10000"})
        senior_map = {str(row["user_id"]): row for row in (seniors or [])}
        users = []
        for user in result:
            serialized = _serialize_user(user)
            senior = senior_map.get(str(user["id"]), {})
            serialized["isVerified"] = bool(senior.get("is_verified"))
            serialized["verifiedAt"] = senior.get("verified_at")
            serialized["verifiedBy"] = senior.get("verified_by")
            users.append(serialized)
        return jsonify({"users": users}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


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
            role = str(data["role"]).strip().lower()
            if role not in MANAGED_ROLES:
                return jsonify({"message": "Invalid user role."}), 400
            payload["role"] = role
        if not payload:
            return jsonify({"message": "No account changes were provided."}), 400
        updated = supabase_rest("PATCH", SUPABASE_USERS_TABLE, params={"id": f"eq.{user_id}"},
                                payload=payload)
        write_audit_log(actor, "updated user account", "user", user_id, {
            "email": target.get("email"), "changes": payload,
        })
        if any(target.get(field) != value for field, value in payload.items()):
            notify_profile(user_id)
        return jsonify({"user": _serialize_user(updated[0] if updated else {**target, **payload})}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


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
            "birthday": ("octogenarian_benefit_applications", "id,benefit_type,benefit_status,validation_status,status,created_at"),
            "physical_id": ("physical_id_applications", "id,request_type,status,created_at"),
            "philhealth": ("philhealth_applications", "id,request_type,status,created_at"),
            "social_pension": ("social_pension_applications", "id,request_type,status,created_at"),
            "purchase_booklet": ("purchase_booklet_applications", "id,request_type,status,created_at"),
            "osca_transfer": ("osca_transfer_applications", "id,request_type,status,created_at"),
            "financial_assistance": ("financial_assistance_applications", "id,request_type,status,created_at"),
            "checkup": ("checkup_appointments", "id,status,created_at"),
            "emergency": ("emergency_reports", "id,status,created_at"),
            "cinema": ("movie_reservations", "id,status,created_at,screening_id"),
        }
        records = []
        warnings = []
        for service, (table, fields) in service_tables.items():
            if category != "all" and category != service:
                continue
            try:
                rows = supabase_rest("GET", table, params={"select": fields, "order": "created_at.desc"})
                records.extend([{**row, "category": service} for row in (rows or [])])
            except RuntimeError as exc:
                # One optional service table should not hide the rest of the queue.
                warnings.append(service)
                app.logger.error("Could not load %s transactions from Supabase: %s", service, exc)
                continue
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
        return jsonify({"feedback": supabase_rest("GET", "service_feedback", params={
            "select": "*,users(first_name,last_name,email)",
            "order": "created_at.desc",
        })}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 500


@app.get("/api/population/pateros")
def pateros_population():
    return jsonify(get_population()), 200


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
            return jsonify({"announcements": visible}), 200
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
    if active_from and active_until and str(active_until) < str(active_from):
        return jsonify({"message": "The active until date must be after the active from date."}), 400
    try:
        created = supabase_rest("POST", "rpc/replace_announcement", payload={
            "p_title": title, "p_body": body, "p_image_url": image_url,
            "p_published": bool(payload.get("published", True)), "p_created_by": user["id"],
        })
        announcement = created[0] if isinstance(created, list) and created else created
        if active_from or active_until:
            supabase_rest("PATCH", "announcements", params={"id": f"eq.{announcement['id']}"},
                          payload={"active_from": active_from, "active_until": active_until})
        return jsonify({"announcement": announcement}), 201
    except RuntimeError as exc:
        app.logger.error("Could not publish announcement to Supabase: %s", exc)
        return jsonify({"message": str(exc)}), 503


@app.route("/api/announcements/<announcement_id>", methods=["PATCH", "DELETE", "OPTIONS"])
def update_announcement(announcement_id):
    if request.method == "OPTIONS":
        return ("", 204)
    user, error = require_admin_session({"osca admin"})
    if error:
        return error
    try:
        if request.method == "DELETE":
            supabase_rest("DELETE", "announcements", params={"id": f"eq.{announcement_id}"})
            return jsonify({"message": "Announcement deleted."}), 200
        payload = request.get_json(silent=True) or {}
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
            update["published"] = bool(payload["published"])
        for field in ("active_from", "active_until"):
            if field in payload:
                update[field] = payload[field] or None
        if not update or (not update.get("title", "valid") or not update.get("body", "valid")):
            return jsonify({"message": "Provide valid announcement fields."}), 400
        update["updated_at"] = datetime.now(timezone.utc).isoformat()
        updated = supabase_rest("PATCH", "announcements", params={"id": f"eq.{announcement_id}"}, payload=update)
        return jsonify({"announcement": updated[0] if isinstance(updated, list) and updated else updated}), 200
    except RuntimeError as exc:
        app.logger.error("Could not update announcement in Supabase: %s", exc)
        return jsonify({"message": str(exc)}), 503


@app.route("/api/admin/seniors/<int:user_id>/verification", methods=["PATCH", "OPTIONS"])
def verify_senior_profile(user_id):
    if request.method == "OPTIONS":
        return ("", 204)
    admin, error = require_admin_session({"osca admin", "super admin"})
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
        rows = supabase_rest("PATCH", "seniors", params={"user_id": f"eq.{user_id}"}, payload=update)
        if not rows:
            return jsonify({"message": "Senior profile not found."}), 404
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
        rows = supabase_rest("GET", "app_notifications", params={
            "select": "*",
            "user_id": f"eq.{user['id']}",
            "order": "created_at.desc",
            "limit": "100",
        })
        unread = sum(1 for row in rows or [] if not row.get("read_at"))
        return jsonify({"notifications": rows or [], "unread": unread}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503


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
        return jsonify({"preferences": rows[0] if rows else {
            "email_enabled": True, "sms_enabled": False, "push_enabled": True,
            "sms_number": "", "push_token": "",
        }}), 200
    payload = request.get_json(silent=True) or {}
    preferences = {
        "user_id": user["id"],
        "email_enabled": bool(payload.get("email_enabled", True)),
        "sms_enabled": bool(payload.get("sms_enabled", False)),
        "push_enabled": bool(payload.get("push_enabled", True)),
        "sms_number": str(payload.get("sms_number") or "").strip() or None,
        "push_token": str(payload.get("push_token") or "").strip() or None,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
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
        return jsonify({"preferences": rows[0] if isinstance(rows, list) and rows else preferences}), 200
    except RuntimeError as exc:
        return jsonify({"message": str(exc)}), 503


@app.route("/api/feedback", methods=["POST", "OPTIONS"])
def submit_service_feedback():
    if request.method == "OPTIONS":
        return ("", 204)
    session_response, session_status = current_session()
    if session_status != 200:
        return session_response, session_status
    session_user = (session_response.get_json(silent=True) or {}).get("user") or {}
    payload = request.get_json(silent=True) or {}
    try:
        rating = int(payload.get("rating"))
    except (TypeError, ValueError):
        return jsonify({"message": "Choose a rating from 1 to 5 stars."}), 400
    comments = str(payload.get("comments") or "").strip()
    if rating < 1 or rating > 5:
        return jsonify({"message": "Choose a rating from 1 to 5 stars."}), 400
    if not comments or len(comments) > 2000:
        return jsonify({"message": "Enter feedback between 1 and 2000 characters."}), 400
    try:
        rows = supabase_rest("POST", "service_feedback", payload={
            "user_id": session_user.get("id"),
            "service_key": str(payload.get("service_key") or "system").strip()[:80],
            "service_record_id": str(payload.get("service_record_id") or f"dashboard-{int(datetime.now(timezone.utc).timestamp() * 1000)}")[:200],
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
    user, error = require_admin_session(ADMIN_ROLES) if request.method == "GET" else require_admin_session(
        {"user", "senior", "senior citizen", *ADMIN_ROLES}
    )
    if error:
        return error
    try:
        if request.method == "POST":
            data = request.get_json(silent=True) or {}
            subject = str(data.get("subject") or "").strip()
            description = str(data.get("description") or "").strip()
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


@app.route("/api/admin/issues/<issue_id>", methods=["PATCH", "OPTIONS"])
def update_issue(issue_id):
    if request.method == "OPTIONS":
        return ("", 204)
    _, error = require_admin_session({"super admin"})
    if error:
        return error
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
            body = str(data.get("body") or "").strip()
            if not body:
                return jsonify({"message": "A message is required."}), 400
            if not title:
                title = "Community post"
            created = supabase_rest("POST", "community_posts", payload={
                "user_id": user["id"], "title": title[:160], "body": body[:5000],
            })
            return jsonify({"post": created[0] if created else {}}), 201
        posts = supabase_rest("GET", "community_posts", params={
            "select": "*", "order": "created_at.desc",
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
        try:
            reports = supabase_rest("GET", "community_post_reports", params={
                "select": "post_id",
                "reporter_id": f"eq.{user['id']}",
            }) or []
        except RuntimeError as exc:
            if "community_post_reports" not in str(exc):
                raise
            app.logger.warning("Community post reporting is unavailable until its migration is applied.")
            reports = []
        if isinstance(reports, dict):
            reports = [reports]
        reported_post_ids = {
            str(report.get("post_id"))
            for report in reports
            if isinstance(report, dict) and report.get("post_id")
        }
        for post in posts:
            post_id = post["id"]
            post["reported_by_me"] = str(post_id) in reported_post_ids
            try:
                post["comments"] = supabase_rest("GET", "community_comments", params={
                    "select": "*,users(first_name,last_name)", "post_id": f"eq.{post_id}",
                    "order": "created_at.asc",
                })
            except RuntimeError as exc:
                app.logger.warning("Community comments unavailable: %s", exc)
                post["comments"] = []
            try:
                likes = supabase_rest("GET", "community_post_likes", params={
                    "select": "user_id", "post_id": f"eq.{post_id}",
                })
            except RuntimeError as exc:
                app.logger.warning("Community likes unavailable: %s", exc)
                likes = []
            if isinstance(likes, dict):
                likes = [likes]
            if not isinstance(likes, list):
                likes = []
            post["likes_count"] = len(likes)
            post["liked_by_me"] = any(row.get("user_id") == user["id"] for row in likes)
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
        body = str((request.get_json(silent=True) or {}).get("body") or "").strip()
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
    body = str((request.get_json(silent=True) or {}).get("body") or "").strip()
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
        body = str((request.get_json(silent=True) or {}).get("body") or "").strip()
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
    Conversational AI Assistant (Kuya A / Lolo Aurea).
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
# LOLO AUREA — Register AI Companion Routes (Phase 2+)
# ---------------------------------------------------------------------------

register_lolo_routes(app)


# ---------------------------------------------------------------------------
# Startup
# ---------------------------------------------------------------------------

if __name__ == "__main__":

    print("[AUREA] Starting backend...")
    print("[AUREA] LOLO AUREA AI Companion routes registered.")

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
