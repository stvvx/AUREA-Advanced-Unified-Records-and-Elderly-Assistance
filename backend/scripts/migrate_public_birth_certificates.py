"""Move legacy public birth certificates into the private documents bucket.

Dry-run by default. Pass --apply to copy each document, verify it, update its
users row, then delete the old object from the public bucket.
"""
import argparse
import os
from pathlib import PurePosixPath
from pathlib import Path
from urllib.parse import unquote, urlparse

import requests
from dotenv import load_dotenv


ROOT = Path(__file__).resolve().parents[1]
load_dotenv(str(ROOT / ".env"))

SUPABASE_URL = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/")
SERVICE_KEY = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
USERS_TABLE = (os.getenv("SUPABASE_USERS_TABLE") or "users").strip()
PUBLIC_BUCKET = (os.getenv("SUPABASE_STORAGE_BUCKET") or "avatars").strip()
PRIVATE_BUCKET = (os.getenv("SUPABASE_DOCUMENTS_BUCKET") or "senior-documents").strip()


def headers(content_type=None):
    result = {"apikey": SERVICE_KEY, "Authorization": f"Bearer {SERVICE_KEY}"}
    if content_type:
        result["Content-Type"] = content_type
    return result


def get_object_path(value):
    """Accept only public URLs belonging to this Supabase project and bucket."""
    parsed = urlparse(value)
    expected = f"/storage/v1/object/public/{PUBLIC_BUCKET}/"
    if parsed.netloc != urlparse(SUPABASE_URL).netloc or not parsed.path.startswith(expected):
        return None
    return unquote(parsed.path[len(expected):])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="perform and verify migration")
    parser.add_argument("--keep-public-copy", action="store_true", help="do not delete old public objects")
    args = parser.parse_args()
    if not SUPABASE_URL or not SERVICE_KEY:
        raise SystemExit("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in backend/.env")

    rest = f"{SUPABASE_URL}/rest/v1/{USERS_TABLE}"
    response = requests.get(rest, headers=headers(), params={"select": "id,birth_certificate", "birth_certificate": "not.is.null"}, timeout=30)
    response.raise_for_status()
    records = response.json()
    candidates = [(row, get_object_path(str(row.get("birth_certificate") or ""))) for row in records]
    candidates = [(row, path) for row, path in candidates if path]
    print(f"Found {len(candidates)} legacy public birth certificate(s).")
    if not args.apply:
        for row, path in candidates:
            print(f"DRY RUN user {row['id']}: {path}")
        print("Review the list, ensure the private bucket exists, then rerun with --apply.")
        return

    for row, old_path in candidates:
        old_url = str(row["birth_certificate"])
        source = requests.get(old_url, timeout=30)
        source.raise_for_status()
        suffix = PurePosixPath(old_path).suffix.lower()
        if suffix not in {".pdf", ".png", ".jpg", ".jpeg"}:
            print(f"SKIP user {row['id']}: unsupported file extension {suffix!r}")
            continue
        new_path = f"user_{row['id']}/birth_certificate{suffix}"
        upload = requests.put(
            f"{SUPABASE_URL}/storage/v1/object/{PRIVATE_BUCKET}/{new_path}",
            headers={**headers(source.headers.get("Content-Type", "application/octet-stream")), "x-upsert": "true"},
            data=source.content,
            timeout=60,
        )
        upload.raise_for_status()
        verify = requests.get(
            f"{SUPABASE_URL}/storage/v1/object/authenticated/{PRIVATE_BUCKET}/{new_path}",
            headers=headers(), timeout=30,
        )
        verify.raise_for_status()
        if verify.content != source.content:
            raise RuntimeError(f"Verification failed for user {row['id']}; old copy retained.")

        update = requests.patch(
            rest,
            headers={**headers("application/json"), "Prefer": "return=minimal"},
            params={"id": f"eq.{row['id']}"},
            json={"birth_certificate": new_path},
            timeout=30,
        )
        update.raise_for_status()
        if not args.keep_public_copy:
            # Delete from the public bucket only after the private copy is verified
            # and the database points to the private object.
            deleted = requests.delete(
                f"{SUPABASE_URL}/storage/v1/object/{PUBLIC_BUCKET}/{old_path}",
                headers=headers(), timeout=30,
            )
            deleted.raise_for_status()
        print(f"MIGRATED user {row['id']} -> {new_path}")


if __name__ == "__main__":
    main()
