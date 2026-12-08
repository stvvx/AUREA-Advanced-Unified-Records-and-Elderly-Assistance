import unittest
from unittest.mock import Mock, patch

import app as backend


class OscaDocumentEligibilityTests(unittest.TestCase):
    def setUp(self):
        self.client = backend.app.test_client()
        self.profile = {
            "id": 7,
            "role": "user",
            "firstName": "Ana",
            "lastName": "Reyes",
            "dob": "1950-01-01",
            "address": "Aguho, Pateros",
            "contact": "09123456789",
        }
        session_response = Mock()
        session_response.get_json.return_value = {"user": self.profile}
        self.session = patch.object(
            backend,
            "current_session",
            return_value=(session_response, 200),
        )
        self.session.start()
        self.addCleanup(self.session.stop)

    @patch.object(backend, "supabase_rest")
    def test_requirements_show_osca_verification_before_applying(self, rest):
        rest.side_effect = [[], [], []]

        response = self.client.get("/api/physical-id?requestType=new")

        self.assertEqual(response.status_code, 200)
        self.assertIn("Ipa-verify muna", response.json["requirements"]["eligibilityMessage"])

    @patch.object(backend, "supabase_rest")
    def test_unverified_user_cannot_submit_document_application(self, rest):
        rest.side_effect = [[], [], []]

        response = self.client.post("/api/physical-id", json={"requestType": "new"})

        self.assertEqual(response.status_code, 403)
        self.assertIn("Ipa-verify muna", response.json["message"])
        self.assertEqual(rest.call_count, 3)


if __name__ == "__main__":
    unittest.main()
