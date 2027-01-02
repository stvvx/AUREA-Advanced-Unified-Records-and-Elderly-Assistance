"""Tests for OSCA Admin Senior Citizen Records Management and registration linking."""

from __future__ import annotations

from io import BytesIO
import sys
import unittest
from unittest.mock import patch

from openpyxl import Workbook

sys.path.insert(0, ".")
import app as backend_app  # noqa: E402


class InMemorySupabase:
    """Minimal stateful in-memory Supabase REST simulator for end-to-end scenario testing."""

    def __init__(self):
        self.tables = {
            "users": [
                {"id": 45, "first_name": "Cristel", "middle_name": "Mercado", "last_name": "Famini", "dob": "12/28/1931", "email": "cristel@example.com", "role": "user", "address": "135 M. Almeda Street, Pateros"},
                {"id": 8, "first_name": "Aia", "middle_name": None, "last_name": "Garcia", "dob": "09/14/1966", "email": "aia@example.com", "role": "user", "address": "123, Batumbakal ST, Brgy. Martires Del 96, Pateros"},
                {"id": 36, "first_name": "Melchor", "middle_name": None, "last_name": "Quangco", "dob": "01/26/1940", "email": "melchor@example.com", "role": "user", "address": "Pateros"},
                {"id": 16, "first_name": "Salcedo", "middle_name": None, "last_name": "Deguzman", "dob": "10/16/1944", "email": "salcedo@example.com", "role": "user", "address": "Pateros"},
                {"id": 31, "first_name": "Jerome Steven", "middle_name": None, "last_name": "Rosario", "dob": "06/12/1938", "email": "jerome@example.com", "role": "user", "address": "Pateros"},
                {"id": 99, "first_name": "OSCA", "last_name": "Admin", "email": "osca@example.com", "role": "osca admin"},
                {"id": 98, "first_name": "Med", "last_name": "Admin", "email": "med@example.com", "role": "med admin"},
                {"id": 97, "first_name": "Super", "last_name": "Admin", "email": "super@example.com", "role": "super admin"},
            ],
            "senior_citizen_records": [
                {"id": 1, "first_name": "Cristel", "middle_name": "Mercado", "last_name": "Famini", "dob": "12/28/1931", "address": "135 M. Almeda Street, Pateros", "civil_status": "Married", "spouse": "Senku Ishigami", "user_id": 45},
                {"id": 2, "first_name": "Aia", "middle_name": None, "last_name": "Garcia", "dob": "09/14/1966", "address": "123, Batumbakal ST, Brgy. Martires Del 96, Pateros", "civil_status": "Divorced", "spouse": None, "user_id": 8},
                {"id": 3, "first_name": "Melchor", "middle_name": None, "last_name": "Quangco", "dob": "01/26/1940", "address": "Pateros", "civil_status": None, "spouse": None, "user_id": 36},
                {"id": 4, "first_name": "Salcedo", "middle_name": None, "last_name": "Deguzman", "dob": "10/16/1944", "address": "Pateros", "civil_status": None, "spouse": None, "user_id": 16},
                {"id": 5, "first_name": "Jerome Steven", "middle_name": None, "last_name": "Rosario", "dob": "06/12/1938", "address": "Pateros", "civil_status": None, "spouse": None, "user_id": 31},
            ],
            "seniors": [],
            "senior_record_update_requests": [],
            "audit_logs": [],
            "notifications": [],
        }
        self._next_ids = {"users": 100, "senior_citizen_records": 6, "senior_record_update_requests": 1, "audit_logs": 1, "notifications": 1}

    def _matches(self, row, params):
        for key, expr in (params or {}).items():
            if key in {"select", "order", "limit", "offset"}:
                continue
            if str(expr).startswith("eq."):
                expected = str(expr)[3:]
                if str(row.get(key)) != expected:
                    return False
            elif str(expr).startswith("in.(") and str(expr).endswith(")"):
                items = str(expr)[4:-1].split(",")
                if str(row.get(key)) not in items:
                    return False
        return True

    def rest(self, method, table, *, params=None, payload=None, **_kwargs):
        rows = self.tables.setdefault(table, [])
        m = method.upper()
        if m == "GET":
            matched = [dict(r) for r in rows if self._matches(r, params)]
            offset = int((params or {}).get("offset") or 0)
            limit = int((params or {}).get("limit") or 1000)
            return matched[offset:offset + limit]
        if m == "POST":
            items = payload if isinstance(payload, list) else [payload]
            inserted = []
            for item in items:
                rec = dict(item)
                if "id" not in rec or rec["id"] is None:
                    nid = self._next_ids.get(table, len(rows) + 1)
                    self._next_ids[table] = nid + 1
                    rec["id"] = nid
                rows.append(rec)
                inserted.append(dict(rec))
            return inserted
        if m == "PATCH":
            updated = []
            for r in rows:
                if self._matches(r, params):
                    r.update(payload or {})
                    updated.append(dict(r))
            return updated
        if m == "DELETE":
            before = len(rows)
            self.tables[table] = [r for r in rows if not self._matches(r, params)]
            return [{"deleted": before - len(self.tables[table])}]
        return []


class SeniorCitizenRecordsTests(unittest.TestCase):
    def setUp(self):
        self.db = InMemorySupabase()
        self.client = backend_app.app.test_client()
        self.current_actor = {"id": 99, "first_name": "OSCA", "last_name": "Admin", "email": "osca@example.com", "role": "osca admin"}

    def _auth_patch(self):
        def fake_auth(token, _rest):
            if not token:
                return None, ("Authentication required.", 401)
            if token == "osca-token":
                return {"id": 99, "first_name": "OSCA", "last_name": "Admin", "email": "osca@example.com", "role": "osca admin"}, None
            if token == "med-token":
                return {"id": 98, "first_name": "Med", "last_name": "Admin", "email": "med@example.com", "role": "med admin"}, None
            if token == "super-token":
                return {"id": 97, "first_name": "Super", "last_name": "Admin", "email": "super@example.com", "role": "super admin"}, None
            return None, ("Invalid session.", 401)
        return fake_auth

    def test_1_manual_add_creates_record_without_user_account(self):
        with patch("routes.senior_citizen_records._supabase", side_effect=self.db.rest), \
             patch("routes.senior_citizen_records.authenticated_user_from_token", side_effect=self._auth_patch()):
            initial_users = len(self.db.tables["users"])
            resp = self.client.post(
                "/api/admin/senior-records",
                headers={"Authorization": "Bearer osca-token"},
                json={
                    "lastName": "Dela Cruz",
                    "firstName": "Juan",
                    "middleName": "Santos",
                    "dob": "01/15/1940",
                    "barangay": "Aguho",
                    "houseNo": "42",
                    "street": "M. Almeda St",
                    "subdivision": "",
                    "civilStatus": "Single",
                    "spouse": "",
                },
            )
            self.assertEqual(resp.status_code, 201, resp.get_json())
            record = resp.get_json()["record"]
            self.assertEqual(record["firstName"], "Juan")
            self.assertEqual(record["lastName"], "Dela Cruz")
            self.assertEqual(record["address"], "42, M. Almeda St, Brgy. Aguho, Pateros")
            self.assertIsNone(record["userId"])
            self.assertEqual(record["accountStatus"], "No Account")
            self.assertEqual(len(self.db.tables["users"]), initial_users)

    def test_2_and_3_csv_and_xlsx_import_and_duplicate_prevention(self):
        csv_bytes = (
            "Last Name,First Name,Middle Name,Birthday,Address,Civil Status,Spouse\n"
            'Reyes,Maria,Clara,03/10/1942,"10 Rizal St, Brgy. Poblacion, Pateros",Widowed,\n'
            'Santos,Pedro,Cruz,1945-07-22,"22 B. Morcilla St, Brgy. San Roque, Pateros",Married,Elena Santos\n'
            'Invalid,MissingDob,,"","Pateros",Single,\n'
        ).encode("utf-8")

        with patch("routes.senior_citizen_records._supabase", side_effect=self.db.rest), \
             patch("routes.senior_citizen_records.authenticated_user_from_token", side_effect=self._auth_patch()):
            preview_resp = self.client.post(
                "/api/admin/senior-records/import/preview",
                headers={"Authorization": "Bearer osca-token"},
                data={"file": (BytesIO(csv_bytes), "seniors.csv")},
                content_type="multipart/form-data",
            )
            self.assertEqual(preview_resp.status_code, 200)
            preview = preview_resp.get_json()
            self.assertEqual(preview["summary"], {"total": 3, "valid": 2, "duplicate": 0, "invalid": 1})

            valid_rows = [r for r in preview["records"] if r["status"] == "valid"]
            commit_resp = self.client.post(
                "/api/admin/senior-records/import",
                headers={"Authorization": "Bearer osca-token"},
                json={"records": valid_rows},
            )
            self.assertEqual(commit_resp.status_code, 200)
            self.assertEqual(commit_resp.get_json()["imported"], 2)

            # TEST 3: Re-import same CSV (with different casing/whitespace) -> must detect duplicates
            dup_csv = (
                "Last Name,First Name,Middle Name,Birthday,Address,Civil Status,Spouse\n"
                '  reyes , MARIA , clara ,1942-03-10,"10 Rizal St, Brgy. Poblacion, Pateros",Widowed,\n'
                'Santos,Pedro,Cruz,07/22/1945,"22 B. Morcilla St, Brgy. San Roque, Pateros",Married,Elena Santos\n'
            ).encode("utf-8")
            dup_preview = self.client.post(
                "/api/admin/senior-records/import/preview",
                headers={"Authorization": "Bearer osca-token"},
                data={"file": (BytesIO(dup_csv), "seniors_dup.csv")},
                content_type="multipart/form-data",
            ).get_json()
            self.assertEqual(dup_preview["summary"]["valid"], 0)
            self.assertEqual(dup_preview["summary"]["duplicate"], 2)

            # Also verify .xlsx import
            wb = Workbook()
            ws = wb.active
            ws.append(["Last Name", "First Name", "Middle Name", "Birthday", "Address", "Civil Status", "Spouse"])
            ws.append(["Bautista", "Lorna", "Diaz", "05/04/1948", "55 Mabini St, Brgy. Santa Ana, Pateros", "Single", ""])
            xlsx_io = BytesIO()
            wb.save(xlsx_io)
            xlsx_io.seek(0)
            xlsx_preview = self.client.post(
                "/api/admin/senior-records/import/preview",
                headers={"Authorization": "Bearer osca-token"},
                data={"file": (xlsx_io, "seniors.xlsx")},
                content_type="multipart/form-data",
            )
            self.assertEqual(xlsx_preview.status_code, 200)
            self.assertEqual(xlsx_preview.get_json()["summary"]["valid"], 1)

    def test_4_existing_five_accounts_preserved(self):
        with patch("routes.senior_citizen_records._supabase", side_effect=self.db.rest), \
             patch("routes.senior_citizen_records.authenticated_user_from_token", side_effect=self._auth_patch()):
            resp = self.client.get("/api/admin/senior-records", headers={"Authorization": "Bearer osca-token"})
            self.assertEqual(resp.status_code, 200)
            records = resp.get_json()["records"]
            linked = {r["userId"]: r for r in records if r["userId"] is not None}
            self.assertEqual(set(linked.keys()), {45, 8, 36, 16, 31})
            for rec in linked.values():
                self.assertEqual(rec["accountStatus"], "Registered")

    def test_marking_linked_senior_deceased_deactivates_account(self):
        with patch("routes.senior_citizen_records._supabase", side_effect=self.db.rest), \
             patch("routes.senior_citizen_records.authenticated_user_from_token", side_effect=self._auth_patch()):
            response = self.client.patch(
                "/api/admin/senior-records/1",
                headers={"Authorization": "Bearer osca-token"},
                json={"category": "Deceased"},
            )

            self.assertEqual(response.status_code, 200, response.get_json())
            self.assertIn("account deactivated", response.get_json()["message"])
            self.assertEqual(response.get_json()["record"]["accountStatus"], "Inactive")
            linked_user = next(user for user in self.db.tables["users"] if user["id"] == 45)
            self.assertEqual(linked_user["status"], "Inactive")

            records_response = self.client.get(
                "/api/admin/senior-records",
                headers={"Authorization": "Bearer osca-token"},
            )
            deceased = next(record for record in records_response.get_json()["records"] if record["id"] == 1)
            self.assertEqual(deceased["category"], "Deceased")
            self.assertEqual(deceased["accountStatus"], "Inactive")

    def test_updating_to_non_deceased_category_keeps_linked_account_active(self):
        user = next(user for user in self.db.tables["users"] if user["id"] == 45)
        user["status"] = "Active"
        with patch("routes.senior_citizen_records._supabase", side_effect=self.db.rest), \
             patch("routes.senior_citizen_records.authenticated_user_from_token", side_effect=self._auth_patch()):
            response = self.client.patch(
                "/api/admin/senior-records/1",
                headers={"Authorization": "Bearer osca-token"},
                json={"category": "Physically Stable"},
            )

        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(user["status"], "Active")

    def test_5_registration_links_to_existing_unlinked_osca_record(self):
        # Pre-create unlinked OSCA record
        self.db.tables["senior_citizen_records"].append({
            "id": 10,
            "first_name": "Juan",
            "middle_name": "Santos",
            "last_name": "Dela Cruz",
            "dob": "01/15/1940",
            "address": "42, M. Almeda St, Brgy. Aguho, Pateros",
            "civil_status": "Married",
            "spouse": "Maria Dela Cruz",
            "user_id": None,
        })
        with patch("app.supabase_rest", side_effect=self.db.rest), \
             patch("app.ensure_users_table"), \
             patch("app.notify_user"), \
             patch("app.issue_face_enrollment_challenge", return_value="face-tok"):
            resp = self.client.post("/api/auth/register", json={
                "firstName": "juan",
                "middleName": "SANTOS",
                "lastName": "dela cruz",
                "dob": "1940-01-15",
                "contact": "09171234567",
                "barangay": "Aguho",
                "houseNo": "42",
                "street": "M. Almeda St",
                "email": "juan.dc@example.com",
                "password": "Password123!",
            })
            self.assertEqual(resp.status_code, 201, resp.get_json())
            body = resp.get_json()
            self.assertEqual(body["recordLinkStatus"], "linked_existing")
            matching = [r for r in self.db.tables["senior_citizen_records"] if r["last_name"] == "Dela Cruz"]
            self.assertEqual(len(matching), 1)
            self.assertEqual(matching[0]["user_id"], body["userId"])
            self.assertEqual(matching[0]["spouse"], "Maria Dela Cruz")

    def test_6_new_senior_registration_creates_and_links_record(self):
        with patch("app.supabase_rest", side_effect=self.db.rest), \
             patch("app.ensure_users_table"), \
             patch("app.notify_user"), \
             patch("app.issue_face_enrollment_challenge", return_value="face-tok"):
            resp = self.client.post("/api/auth/register", json={
                "firstName": "Elena",
                "middleName": "Ramos",
                "lastName": "Villanueva",
                "dob": "04/20/1950",
                "contact": "09181234567",
                "barangay": "Tabacalera",
                "houseNo": "9",
                "street": "P. Rosales St",
                "civilStatus": "Widowed",
                "email": "elena.v@example.com",
                "password": "Password123!",
            })
            self.assertEqual(resp.status_code, 201, resp.get_json())
            body = resp.get_json()
            self.assertEqual(body["recordLinkStatus"], "created_new")
            created = [r for r in self.db.tables["senior_citizen_records"] if r["user_id"] == body["userId"]]
            self.assertEqual(len(created), 1)
            self.assertEqual(created[0]["last_name"], "Villanueva")

    def test_7_multiple_matches_flagged_not_auto_linked(self):
        self.db.tables["senior_citizen_records"].extend([
            {"id": 20, "first_name": "Jose", "middle_name": None, "last_name": "Mendoza", "dob": "02/14/1945", "address": "Aguho, Pateros", "user_id": None},
            {"id": 21, "first_name": "Jose", "middle_name": None, "last_name": "Mendoza", "dob": "02/14/1945", "address": "San Roque, Pateros", "user_id": None},
        ])
        with patch("app.supabase_rest", side_effect=self.db.rest), \
             patch("app.ensure_users_table"), \
             patch("app.notify_user"), \
             patch("app.issue_face_enrollment_challenge", return_value="face-tok"):
            resp = self.client.post("/api/auth/register", json={
                "firstName": "Jose",
                "lastName": "Mendoza",
                "dob": "02/14/1945",
                "contact": "09191234567",
                "barangay": "Aguho",
                "houseNo": "1",
                "street": "Main St",
                "email": "jose.m@example.com",
                "password": "Password123!",
            })
            self.assertEqual(resp.status_code, 201, resp.get_json())
            body = resp.get_json()
            self.assertEqual(body["recordLinkStatus"], "flagged_multiple_matches")
            for rec in self.db.tables["senior_citizen_records"]:
                if rec["id"] in (20, 21):
                    self.assertIsNone(rec["user_id"])
            self.assertTrue(any("multiple" in log["action"] for log in self.db.tables["audit_logs"]))

    def test_8_role_permissions_enforced(self):
        with patch("routes.senior_citizen_records._supabase", side_effect=self.db.rest), \
             patch("routes.senior_citizen_records.authenticated_user_from_token", side_effect=self._auth_patch()):
            unauth = self.client.get("/api/admin/senior-records")
            self.assertEqual(unauth.status_code, 401)
            med = self.client.get("/api/admin/senior-records", headers={"Authorization": "Bearer med-token"})
            self.assertEqual(med.status_code, 403)
            osca = self.client.get("/api/admin/senior-records", headers={"Authorization": "Bearer osca-token"})
            self.assertEqual(osca.status_code, 200)
            super_admin = self.client.get("/api/admin/senior-records", headers={"Authorization": "Bearer super-token"})
            self.assertEqual(super_admin.status_code, 200)

    def test_9_magz_garcia_regression_links_existing_record_and_shows_registered(self):
        self.db.tables["senior_citizen_records"].append({
            "id": 6,
            "first_name": "Magz",
            "middle_name": None,
            "last_name": "Garcia",
            "dob": "09/23/1960",
            "address": "6767, Dikoalam, Brgy. Santa Ana, Pateros",
            "address_specification": "Malaking gate na red",
            "civil_status": "Divorced",
            "spouse": "Junel Namayapa",
            "user_id": None,
        })
        with patch("app.supabase_rest", side_effect=self.db.rest), \
             patch("app.ensure_users_table"), \
             patch("app.notify_user"), \
             patch("app.issue_face_enrollment_challenge", return_value="face-tok"), \
             patch("routes.senior_citizen_records._supabase", side_effect=self.db.rest), \
             patch("routes.senior_citizen_records.authenticated_user_from_token", side_effect=self._auth_patch()):
            reg_resp = self.client.post("/api/auth/register", json={
                "firstName": "  Magz ",
                "middleName": "",
                "lastName": "garcia",
                "dob": "09/23/1960",
                "contact": "09170000046",
                "barangay": "Santa Ana",
                "houseNo": "6767",
                "street": "Dikoalam",
                "email": "magz@gmail.com",
                "password": "Password123!",
            })
            self.assertEqual(reg_resp.status_code, 201, reg_resp.get_json())
            reg_body = reg_resp.get_json()
            self.assertEqual(reg_body["recordLinkStatus"], "linked_existing")

            magz_records = [r for r in self.db.tables["senior_citizen_records"] if r["id"] == 6 or (r["first_name"] == "Magz" and r["last_name"] == "Garcia")]
            self.assertEqual(len(magz_records), 1)
            self.assertEqual(magz_records[0]["user_id"], reg_body["userId"])
            self.assertEqual(magz_records[0]["spouse"], "Junel Namayapa")
            self.assertEqual(magz_records[0]["address_specification"], "Malaking gate na red")

            list_resp = self.client.get("/api/admin/senior-records", headers={"Authorization": "Bearer osca-token"})
            self.assertEqual(list_resp.status_code, 200)
            magz_ui = next(r for r in list_resp.get_json()["records"] if r["id"] == 6)
            self.assertEqual(magz_ui["accountStatus"], "Registered")
            self.assertTrue(magz_ui["hasAccount"])

    def test_10_registration_with_conflicting_fields_creates_pending_requests_and_preserves_osca(self):
        self.db.tables["senior_citizen_records"].append({
            "id": 7,
            "first_name": "Lola",
            "middle_name": None,
            "last_name": "Basyang",
            "dob": "05/10/1948",
            "address": "10 Old St, Brgy. Aguho, Pateros",
            "civil_status": "Widowed",
            "spouse": None,
            "user_id": None,
        })
        with patch("app.supabase_rest", side_effect=self.db.rest), \
             patch("app.ensure_users_table"), \
             patch("app.notify_user"), \
             patch("app.issue_face_enrollment_challenge", return_value="face-tok"):
            resp = self.client.post("/api/auth/register", json={
                "firstName": "Lola",
                "lastName": "Basyang",
                "dob": "05/10/1948",
                "contact": "09171112222",
                "barangay": "Poblacion",
                "houseNo": "99",
                "street": "New St",
                "civilStatus": "Married",
                "email": "lola.b@example.com",
                "password": "Password123!",
            })
            self.assertEqual(resp.status_code, 201)
            # Master OSCA record must still preserve old address & civil_status while linked
            rec = next(r for r in self.db.tables["senior_citizen_records"] if r["id"] == 7)
            self.assertEqual(rec["user_id"], resp.get_json()["userId"])
            self.assertEqual(rec["address"], "10 Old St, Brgy. Aguho, Pateros")
            self.assertEqual(rec["civil_status"], "Widowed")

            reqs = self.db.tables["senior_record_update_requests"]
            self.assertEqual(len(reqs), 2)
            by_field = {r["field_name"]: r for r in reqs}
            self.assertEqual(by_field["address"]["proposed_value"], "99, New St, Brgy. Poblacion, Pateros")
            self.assertEqual(by_field["civil_status"]["proposed_value"], "Married")
            self.assertEqual(by_field["address"]["status"], "pending")

    def test_11_profile_edit_and_admin_approve_reject_and_no_duplicate_pending(self):
        from services.senior_citizen_records import queue_profile_update_requests
        self.db.tables["senior_citizen_records"].append({
            "id": 8,
            "first_name": "Karding",
            "middle_name": None,
            "last_name": "Cruz",
            "dob": "03/15/1945",
            "address": "12 Old St, Brgy. San Roque, Pateros",
            "civil_status": "Married",
            "spouse": "Nena Cruz",
            "user_id": 55,
        })
        # Queue edit twice -> no duplicate pending row for same record + field
        queue_profile_update_requests(self.db.rest, 55, {"address": "34 New St, Brgy. San Roque, Pateros", "spouse": "Maria Cruz"})
        queue_profile_update_requests(self.db.rest, 55, {"address": "56 Newer St, Brgy. San Roque, Pateros"})
        pending = [r for r in self.db.tables["senior_record_update_requests"] if r["senior_record_id"] == 8 and r["status"] == "pending"]
        self.assertEqual(len(pending), 2)
        addr_req = next(r for r in pending if r["field_name"] == "address")
        spouse_req = next(r for r in pending if r["field_name"] == "spouse")
        self.assertEqual(addr_req["proposed_value"], "56 Newer St, Brgy. San Roque, Pateros")

        with patch("routes.senior_citizen_records._supabase", side_effect=self.db.rest), \
             patch("routes.senior_citizen_records.authenticated_user_from_token", side_effect=self._auth_patch()):
            # Med admin must be rejected (403)
            forbidden = self.client.get("/api/admin/senior-records/update-requests", headers={"Authorization": "Bearer med-token"})
            self.assertEqual(forbidden.status_code, 403)

            # OSCA admin approves address update
            approve_resp = self.client.post(
                f"/api/admin/senior-records/update-requests/{addr_req['id']}/approve",
                headers={"Authorization": "Bearer osca-token"},
            )
            self.assertEqual(approve_resp.status_code, 200)
            rec = next(r for r in self.db.tables["senior_citizen_records"] if r["id"] == 8)
            self.assertEqual(rec["address"], "56 Newer St, Brgy. San Roque, Pateros")

            # OSCA admin rejects spouse update -> original preserved
            reject_resp = self.client.post(
                f"/api/admin/senior-records/update-requests/{spouse_req['id']}/reject",
                headers={"Authorization": "Bearer osca-token"},
            )
            self.assertEqual(reject_resp.status_code, 200)
            self.assertEqual(rec["spouse"], "Nena Cruz")

    def test_12_bulk_approve_all_and_reject_all_scoped_to_senior_record(self):
        from services.senior_citizen_records import queue_profile_update_requests
        self.db.tables["senior_citizen_records"].extend([
            {
                "id": 9,
                "first_name": "Nora",
                "middle_name": None,
                "last_name": "Diaz",
                "dob": "08/08/1946",
                "address": "1 Old Ave, Brgy. Aguho, Pateros",
                "civil_status": "Single",
                "spouse": None,
                "user_id": 60,
            },
            {
                "id": 10,
                "first_name": "Ramon",
                "middle_name": None,
                "last_name": "Reyes",
                "dob": "07/07/1944",
                "address": "2 Old Ave, Brgy. Poblacion, Pateros",
                "civil_status": "Married",
                "spouse": "Lina Reyes",
                "user_id": 61,
            },
        ])
        queue_profile_update_requests(self.db.rest, 60, {"address": "99 New Ave, Brgy. Aguho, Pateros", "civil_status": "Married", "spouse": "Tomas Diaz"})
        queue_profile_update_requests(self.db.rest, 61, {"address": "88 Other Ave, Brgy. Poblacion, Pateros"})

        with patch("routes.senior_citizen_records._supabase", side_effect=self.db.rest), \
             patch("routes.senior_citizen_records.authenticated_user_from_token", side_effect=self._auth_patch()):
            # Unauthorized role blocked
            self.assertEqual(
                self.client.post("/api/admin/senior-records/9/update-requests/approve-all", headers={"Authorization": "Bearer med-token"}).status_code,
                403,
            )

            # Approve All for senior_record_id=9 updates only record 9, leaves record 10 pending
            bulk_approve = self.client.post(
                "/api/admin/senior-records/9/update-requests/approve-all",
                headers={"Authorization": "Bearer osca-token"},
            )
            self.assertEqual(bulk_approve.status_code, 200)
            self.assertEqual(bulk_approve.get_json()["processedCount"], 3)

            rec9 = next(r for r in self.db.tables["senior_citizen_records"] if r["id"] == 9)
            rec10 = next(r for r in self.db.tables["senior_citizen_records"] if r["id"] == 10)
            self.assertEqual(rec9["address"], "99 New Ave, Brgy. Aguho, Pateros")
            self.assertEqual(rec9["civil_status"], "Married")
            self.assertEqual(rec9["spouse"], "Tomas Diaz")
            self.assertEqual(rec10["address"], "2 Old Ave, Brgy. Poblacion, Pateros")

            for req in self.db.tables["senior_record_update_requests"]:
                if req["senior_record_id"] == 9:
                    self.assertEqual(req["status"], "approved")
                    self.assertEqual(req["reviewed_by"], 99)
                    self.assertIsNotNone(req["reviewed_at"])
                elif req["senior_record_id"] == 10:
                    self.assertEqual(req["status"], "pending")

            # Reject All for senior_record_id=10 preserves record 10
            bulk_reject = self.client.post(
                "/api/admin/senior-records/10/update-requests/reject-all",
                headers={"Authorization": "Bearer osca-token"},
            )
            self.assertEqual(bulk_reject.status_code, 200)
            self.assertEqual(rec10["address"], "2 Old Ave, Brgy. Poblacion, Pateros")
            req10 = next(r for r in self.db.tables["senior_record_update_requests"] if r["senior_record_id"] == 10)
            self.assertEqual(req10["status"], "rejected")
            self.assertEqual(req10["reviewed_by"], 99)
            self.assertIsNotNone(req10["reviewed_at"])


if __name__ == "__main__":
    unittest.main()
