import unittest
from unittest.mock import patch

import app as backend


class CheckupAppointmentTests(unittest.TestCase):
    def setUp(self):
        self.client = backend.app.test_client()
        self.profile = {"id": 7, "role": "user", "dob": "1950-01-01"}
        self.request = {
            "centerId": "22222222-2222-4222-8222-222222222222", "name": "Ana Reyes", "sex": "Female",
            "address": "Aguho, Pateros", "contactNumber": "09123456789",
            "emergencyContact": "09123456780", "relationshipToEmergencyContact": "Anak",
            "reasonForConsultation": "Follow-up check-up",
        }
        session = patch.object(backend, "current_session", side_effect=self.session)
        self.addCleanup(session.stop)
        session.start()
        center = patch.object(
            backend,
            "_active_health_center_by_id",
            return_value={"id": self.request["centerId"], "name": "Aguho Health Center"},
        )
        self.addCleanup(center.stop)
        center.start()

    def session(self):
        return backend.jsonify({"user": self.profile}), 200

    @patch.object(
        backend,
        "_active_health_centers",
        return_value=[{"id": "22222222-2222-4222-8222-222222222222", "name": "Aguho Health Center"}],
    )
    def test_offline_submission_can_resolve_an_active_center_by_name(self, centers):
        resolved = backend._active_health_center_by_id("  aguho   health center ")
        self.assertEqual(resolved["id"], "22222222-2222-4222-8222-222222222222")
        centers.assert_called_once_with()

    @patch.object(backend, "supabase_rest")
    def test_submission_uses_signed_in_account_and_excludes_medical_details_from_receipt(self, rest):
        rest.side_effect = [
            [], [{"is_verified": True}], [{"id": "appointment", "status": "Pending"}], [],
        ]
        response = self.client.post("/api/checkup-appointments", json={**self.request, "user_id": 999})
        self.assertEqual(response.status_code, 201)
        self.assertNotIn("details", response.json["appointment"])
        self.assertEqual(rest.call_args_list[0].kwargs["params"]["user_id"], "eq.7")
        payload = rest.call_args_list[2].kwargs["payload"]
        self.assertEqual(payload["user_id"], 7)
        self.assertEqual(payload["center_id"], self.request["centerId"])
        self.assertEqual(payload["details"]["dateOfBirth"], "1950-01-01")

    @patch.object(backend, "_active_health_center_by_id", return_value=None)
    @patch.object(backend, "supabase_rest")
    def test_inactive_or_unknown_center_is_rejected_before_insert(self, rest, center_lookup):
        rest.side_effect = [[], [{"is_verified": True}]]

        response = self.client.post("/api/checkup-appointments", json=self.request)

        self.assertEqual(response.status_code, 400)
        self.assertIn("aktibong health center", response.json["message"])
        center_lookup.assert_called_once_with(self.request["centerId"])
        self.assertEqual(rest.call_count, 2)

    @patch.object(backend, "supabase_rest")
    def test_unverified_or_underage_profiles_cannot_submit(self, rest):
        rest.side_effect = [[], []]
        response = self.client.post("/api/checkup-appointments", json=self.request)
        self.assertEqual(response.status_code, 403)
        self.assertIn("Ipa-verify muna", response.json["message"])
        self.assertEqual(rest.call_count, 2)

        self.profile["dob"] = "2010-01-01"
        rest.reset_mock()
        rest.side_effect = None
        rest.return_value = []
        response = self.client.post("/api/checkup-appointments", json=self.request)
        self.assertEqual(response.status_code, 403)
        self.assertIn("edad 60 pataas", response.json["message"])
        self.assertEqual(rest.call_count, 1)

    @patch.object(backend, "supabase_rest", return_value=[{"status": "Confirmed"}])
    def test_duplicate_open_request_is_blocked(self, rest):
        self.assertEqual(self.client.post("/api/checkup-appointments", json=self.request).status_code, 409)
        rest.assert_called_once()

    @patch.object(backend, "supabase_rest")
    def test_only_medical_admin_can_confirm_with_a_valid_manila_schedule(self, rest):
        path = "/api/checkup-appointments/staff/987aa56d-fa9d-4dca-9984-90adcf96620c"
        decision = {"status": "Confirmed", "date": "2099-02-02", "time": "09:30"}
        self.assertEqual(self.client.patch(path, json=decision).status_code, 403)
        rest.assert_not_called()
        self.profile["role"] = "med admin"
        self.profile["healthCenterId"] = self.request["centerId"]
        rest.side_effect = [
            [{"status": "Pending"}], [{"status": "Pending"}], [],
            [{"status": "Confirmed", "scheduled_at": "2099-02-02T01:30:00+00:00"}],
            [],
        ]
        self.assertEqual(self.client.patch(path, json={**decision, "time": "29:30"}).status_code, 400)
        self.assertEqual(self.client.patch(path, json=decision).status_code, 200)
        self.assertEqual(rest.call_args_list[2].kwargs["payload"]["scheduled_at"], "2099-02-02T09:30:00+08:00")
