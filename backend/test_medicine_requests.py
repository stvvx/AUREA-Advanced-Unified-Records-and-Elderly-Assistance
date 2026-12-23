import unittest
from unittest.mock import patch

from flask import Flask
from routes import medicine_requests


class MedicineRequestTests(unittest.TestCase):
    def setUp(self):
        application = Flask(__name__)
        application.register_blueprint(medicine_requests.medicine_requests_bp)
        self.client = application.test_client()
        self.token = "x" * 64

    @patch.object(medicine_requests, "authenticated_user_from_token", return_value=({"id": 7, "role": "user"}, None))
    @patch.object(medicine_requests, "_supabase")
    def test_submission_is_persisted_with_idempotency_key(self, rest, _auth):
        rest.side_effect = [
            [],
            [{
                "id": "request-1", "user_id": 7, "request_key": "medicine-unique-key",
                "status": "Pending", "amount": "500.00",
            }],
        ]
        response = self.client.post(
            "/api/medicine-requests",
            headers={"Authorization": f"Bearer {self.token}"},
            json={
                "requestKey": "medicine-unique-key",
                "benefitId": "medicine",
                "benefit": "Medicine Assistance",
                "applicantName": "Ana Cruz",
                "contactNumber": "09123456789",
                "amount": "500",
                "notes": "Maintenance medicine",
            },
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["request"]["id"], "request-1")
        self.assertEqual(rest.call_args_list[1].kwargs["payload"]["amount"], "500.00")

        rest.reset_mock()
        rest.side_effect = None
        rest.return_value = [{"id": "request-1", "user_id": 7, "status": "Pending"}]
        replay = self.client.post(
            "/api/medicine-requests",
            headers={"Authorization": f"Bearer {self.token}"},
            json={
                "requestKey": "medicine-unique-key",
                "benefit": "Medicine Assistance",
                "applicantName": "Ana Cruz",
                "contactNumber": "09123456789",
            },
        )
        self.assertEqual(replay.status_code, 200)
        self.assertEqual(replay.json["request"]["id"], "request-1")
        rest.assert_called_once()

    @patch.object(medicine_requests, "authenticated_user_from_token", return_value=({"id": 7, "role": "user"}, None))
    @patch.object(medicine_requests, "_supabase")
    def test_submission_rejects_invalid_amount_and_foreign_history(self, rest, _auth):
        invalid = self.client.post(
            "/api/medicine-requests",
            headers={"Authorization": f"Bearer {self.token}"},
            json={
                "requestKey": "medicine-unique-key",
                "benefit": "Medicine Assistance",
                "applicantName": "Ana Cruz",
                "contactNumber": "09123456789",
                "amount": "-1",
            },
        )
        self.assertEqual(invalid.status_code, 400)
        rest.assert_not_called()

        foreign = self.client.get(
            "/api/medicine-requests/user/8",
            headers={"Authorization": f"Bearer {self.token}"},
        )
        self.assertEqual(foreign.status_code, 403)
        rest.assert_not_called()

    @patch.object(medicine_requests, "authenticated_user_from_token", return_value=({"id": 2, "role": "osca admin"}, None))
    @patch.object(medicine_requests, "_supabase")
    def test_admin_can_approve_pending_request(self, rest, _auth):
        rest.side_effect = [
            [{"id": "22222222-2222-4222-8222-222222222222", "status": "Pending"}],
            None,
            [{"id": "22222222-2222-4222-8222-222222222222", "status": "Approved"}],
        ]
        response = self.client.patch(
            "/api/medicine-requests/admin/22222222-2222-4222-8222-222222222222",
            headers={"Authorization": f"Bearer {self.token}"},
            json={"status": "Approved", "reviewNote": "Approved for review."},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["request"]["status"], "Approved")
        self.assertEqual(rest.call_args_list[1].kwargs["payload"]["status"], "Approved")

    @patch.object(medicine_requests, "authenticated_user_from_token", return_value=({"id": 2, "role": "med admin"}, None))
    @patch.object(medicine_requests, "_supabase")
    def test_medical_admin_cannot_review_requests(self, rest, _auth):
        response = self.client.get(
            "/api/medicine-requests/admin",
            headers={"Authorization": f"Bearer {self.token}"},
        )
        self.assertEqual(response.status_code, 403)
        rest.assert_not_called()


if __name__ == "__main__":
    unittest.main()
