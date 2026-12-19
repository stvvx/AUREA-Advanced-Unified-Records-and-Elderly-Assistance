import unittest
from unittest.mock import Mock, patch

import app as backend


class EmergencyReportTests(unittest.TestCase):
    CENTER_ID = "22222222-2222-4222-8222-222222222222"

    def setUp(self):
        self.client = backend.app.test_client()
        self.profile = {
            "id": 7,
            "role": "user",
            "firstName": "Ana",
            "lastName": "Reyes",
            "contact": "09123456789",
            "address": "Aguho, Pateros",
        }
        self.payload = {
            "requestKey": "report-abc-123",
            "category": "accident",
            "healthCenterId": self.CENTER_ID,
            "location": "Aguho, Pateros",
            "contact": "09123456789",
            "description": "One person affected.",
        }
        session = patch.object(backend, "current_session", side_effect=self.session)
        self.addCleanup(session.stop)
        session.start()
        center = patch.object(
            backend,
            "_active_health_center_by_id",
            return_value={"id": self.CENTER_ID, "name": "Aguho Health Center"},
        )
        self.addCleanup(center.stop)
        center.start()

    def session(self):
        return backend.jsonify({"user": self.profile}), 200

    @patch.object(backend, "supabase_rest")
    def test_report_uses_signed_in_owner_and_returns_tracking(self, rest):
        rest.side_effect = [
            [{"id": "reference", "status": "Submitted"}],
            [
                {"id": 8, "role": "osca admin"},
                {"id": 9, "role": "health center", "health_center_id": self.CENTER_ID},
                {"id": 10, "role": "med admin", "health_center_id": "33333333-3333-4333-8333-333333333333"},
            ],
            [],
        ]
        with (
            patch.object(
                backend,
                "_health_center_records",
                return_value=[{
                    "id": self.CENTER_ID,
                    "name": "Quintin de Borja Health Center",
                    "address": "G. de Borja St., Aguho, Pateros",
                }],
            ),
            patch.object(backend, "notify_emergency_push") as notify,
        ):
            response = self.client.post("/api/emergency-reports", json={**self.payload, "user_id": 999})
            notify.assert_called_once_with(
                [9],
                "🚨 BAGONG EMERGENCY ALERT",
                "May bagong Aksidente report. Buksan ang pila ng emergency sa AUREA.",
            )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["report"]["id"], "reference")
        self.assertEqual(rest.call_args_list[0].kwargs["payload"]["user_id"], 7)
        details = rest.call_args_list[0].kwargs["payload"]["details"]
        self.assertEqual(details["reporter"], "Ana Reyes")
        self.assertEqual(details["registered_contact"], "09123456789")
        self.assertEqual(details["registered_address"], "Aguho, Pateros")
        self.assertEqual(details["healthCenterId"], self.CENTER_ID)
        self.assertNotIn("health_center_id", rest.call_args_list[0].kwargs["payload"])
        self.assertEqual(rest.call_args_list[1].kwargs["params"]["role"], "in.(osca admin,med admin,health center)")
        response = self.client.get("/api/emergency-reports?user_id=999")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(rest.call_args.kwargs["params"]["user_id"], "eq.7")

    @patch.object(backend, "supabase_rest")
    def test_retry_returns_the_same_reference(self, rest):
        rest.side_effect = [RuntimeError("conflict"), [{"id": "original-report"}]]
        response = self.client.post("/api/emergency-reports", json=self.payload)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["report"]["id"], "original-report")
        self.assertEqual(rest.call_args.kwargs["params"]["request_key"], "eq.report-abc-123")

    @patch.object(backend, "supabase_rest", side_effect=RuntimeError("column emergency_reports.referred_to does not exist"))
    def test_missing_referral_migration_returns_actionable_message(self, _rest):
        response = self.client.get("/api/emergency-reports")
        self.assertEqual(response.status_code, 503)
        self.assertIn("migration 049", response.json["message"])

    @patch.object(backend, "supabase_rest")
    def test_requires_exact_location_and_restricts_staff_updates(self, rest):
        self.assertEqual(self.client.post("/api/emergency-reports", json={**self.payload, "location": ""}).status_code, 400)
        path = "/api/emergency-reports/staff/987aa56d-fa9d-4dca-9984-90adcf96620c"
        self.assertEqual(self.client.get(path).status_code, 403)
        rest.assert_not_called()
        self.profile["role"] = "osca admin"
        rest.side_effect = [
            [{"status": "Submitted", "referred_to": None}],
            [],
            [{"status": "In Progress", "review_note": None, "referred_to": "Health Center"}],
        ]
        response = self.client.patch(path, json={"status": "In Progress", "referred_to": "Health Center"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(rest.call_args_list[1].kwargs["params"]["status"], "eq.Submitted")
        self.assertEqual(rest.call_args_list[1].kwargs["payload"]["referred_to"], "Health Center")

    @patch.object(backend, "supabase_rest")
    def test_report_accepts_optional_details_and_valid_gps(self, rest):
        rest.side_effect = [
            [{"id": "gps-reference", "status": "Submitted"}],
            [],
        ]
        with patch.object(backend, "_health_center_records", return_value=[]):
            response = self.client.post(
                "/api/emergency-reports",
                json={
                    **self.payload,
                    "description": "",
                    "latitude": 14.5451,
                    "longitude": 121.0687,
                },
            )
        self.assertEqual(response.status_code, 201)
        details = rest.call_args_list[0].kwargs["payload"]["details"]
        self.assertEqual(details["description"], "")
        self.assertEqual(details["latitude"], 14.5451)
        self.assertEqual(details["longitude"], 121.0687)

    @patch.object(backend, "supabase_rest")
    def test_report_rejects_incomplete_or_out_of_range_gps(self, rest):
        for payload in (
            {"latitude": 14.5},
            {"latitude": 91, "longitude": 121},
            {"latitude": 14, "longitude": 181},
        ):
            response = self.client.post("/api/emergency-reports", json={**self.payload, **payload})
            self.assertEqual(response.status_code, 400)
        rest.assert_not_called()

    @patch.object(backend.emergency_reports, "upload_attachments")
    @patch.object(backend, "supabase_rest")
    def test_report_stores_private_attachment_references(self, rest, upload):
        stored = [{"path": "user_7/emergency/report-abc-123/1.jpg", "name": "Photo 1", "mimeType": "image/jpeg"}]
        upload.return_value = stored
        rest.side_effect = [[{"id": "photo-reference", "status": "Submitted"}], []]
        with patch.object(backend, "_health_center_records", return_value=[]):
            response = self.client.post(
                "/api/emergency-reports",
                json={**self.payload, "attachments": [{"mimeType": "image/jpeg", "base64": "AA=="}]},
            )
        self.assertEqual(response.status_code, 201)
        upload.assert_called_once_with(7, "report-abc-123", [{"mimeType": "image/jpeg", "base64": "AA=="}])
        self.assertEqual(rest.call_args_list[0].kwargs["payload"]["details"]["attachments"], stored)

    @patch.object(backend.emergency_reports, "signed_attachments")
    @patch.object(backend, "supabase_rest")
    def test_staff_report_returns_signed_attachment_links(self, rest, sign):
        self.profile["role"] = "osca admin"
        private_attachments = [{"path": "user_7/emergency/report/1.jpg", "name": "Photo 1"}]
        report = {
            "id": "987aa56d-9f4d-4dca-9984-90adcf96620c",
            "details": {"attachments": private_attachments},
        }
        rest.return_value = [report]
        sign.return_value = [{"name": "Photo 1", "url": "https://storage.example/signed/photo"}]
        response = self.client.get(f"/api/emergency-reports/staff/{report['id']}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["report"]["details"]["attachments"][0]["url"], "https://storage.example/signed/photo")
        sign.assert_called_once_with(private_attachments)

    def test_upload_rejects_unsupported_emergency_attachment_types(self):
        with patch.object(backend.emergency_reports.requests, "put") as upload:
            with self.assertRaises(ValueError):
                backend.emergency_reports.upload_attachments(
                    7,
                    "report-abc-123",
                    [{"mimeType": "image/gif", "base64": "AA=="}],
                )
        upload.assert_not_called()

    def test_attachment_upload_uses_private_bucket_and_signed_urls(self):
        uploaded_response = Mock(ok=True)
        with patch.object(backend.emergency_reports.requests, "put", return_value=uploaded_response) as upload:
            attachments = backend.emergency_reports.upload_attachments(
                7,
                "report-abc-123",
                [{"mimeType": "image/jpeg", "base64": "aGVsbG8="}],
            )
        self.assertIn("/storage/v1/object/", upload.call_args.args[0])
        self.assertIn("senior-documents/user_7/emergency/report-abc-123/1.jpg", upload.call_args.args[0])
        self.assertEqual(upload.call_args.kwargs["data"], b"hello")
        sign_response = Mock(ok=True)
        sign_response.json.return_value = {"signedURL": "/object/sign/senior-documents/photo?token=short"}
        with patch.object(backend.emergency_reports.requests, "post", return_value=sign_response):
            signed = backend.emergency_reports.signed_attachments(attachments)
        self.assertTrue(signed[0]["url"].endswith("/storage/v1/object/sign/senior-documents/photo?token=short"))

    @patch.object(backend, "supabase_rest")
    def test_health_center_can_read_queue_and_referred_status_requires_destination(self, rest):
        self.profile["role"] = "health center"
        self.profile["healthCenter"] = "Quintin de Borja Health Center"
        self.profile["healthCenterId"] = self.CENTER_ID
        rest.return_value = [{
            "id": "987aa56d-9f4d-4dca-9984-90adcf96620c",
            "health_center_id": self.CENTER_ID,
            "category": "medical_aid",
            "details": {"category": "medical_aid", "healthCenterId": self.CENTER_ID},
            "status": "Submitted",
            "referred_to": None,
        }]
        path = "/api/emergency-reports/staff/987aa56d-fa9d-4dca-9984-90adcf96620c"
        with patch.object(
            backend,
            "_health_center_records",
            return_value=[{
                "id": self.CENTER_ID,
                "name": "Quintin de Borja Health Center",
                "address": "G. de Borja St., Aguho, Pateros",
            }],
        ):
            response = self.client.patch(path, json={"status": "Referred", "referred_to": ""})
        self.assertEqual(response.status_code, 400)
        self.assertIn("department", response.json["message"])
        self.assertEqual(rest.call_count, 1)
        self.assertEqual(rest.call_args.kwargs["params"]["id"], "eq.987aa56d-fa9d-4dca-9984-90adcf96620c")

    def test_med_admin_queue_matches_report_by_assigned_center_address(self):
        self.profile.update({
            "role": "med admin",
            "healthCenter": "Quintin de Borja Health Center",
            "healthCenterId": self.CENTER_ID,
        })
        report = {
            "id": "987aa56d-9f4d-4dca-9984-90adcf96620c",
            "status": "Submitted",
            "category": "medical_aid",
            "report_health_center_id": None,
            "registered_address": "Aguho, Pateros",
            "resident": None,
            "created_at": "2026-04-15T00:00:00+00:00",
        }
        with (
            patch.object(
                backend,
                "require_assigned_health_center_staff",
                return_value=(self.profile, self.CENTER_ID, None),
            ),
            patch.object(
                backend,
                "_health_center_records",
                return_value=[{
                    "id": self.CENTER_ID,
                    "name": "Quintin de Borja Health Center",
                    "address": "G. de Borja St., Aguho, Pateros",
                }],
            ),
            patch.object(backend, "supabase_rest", return_value=[report]),
        ):
            response = self.client.get("/api/emergency-reports/staff?offset=0")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["reports"][0]["id"], report["id"])
        self.assertTrue(response.headers["Access-Control-Allow-Origin"])
