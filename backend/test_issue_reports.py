import unittest
from unittest.mock import patch

import app as backend


class IssueReportTests(unittest.TestCase):
    def setUp(self):
        self.client = backend.app.test_client()

    @patch.object(backend, "supabase_rest", return_value=[{"id": "report-1"}])
    @patch.object(backend, "require_admin_session", return_value=({"id": 12, "role": "user"}, None))
    def test_user_report_is_saved_with_bad_words_masked(self, auth, rest):
        response = self.client.post("/api/issues", json={
            "subject": "Bullshit in the app",
            "description": "This f.u.c.k page is broken.",
        })
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["issue"]["id"], "report-1")
        self.assertEqual(rest.call_args.kwargs["payload"], {
            "user_id": 12,
            "category": "general",
            "subject": "******** in the app",
            "description": "This ******* page is broken.",
        })

    @patch.object(backend, "supabase_rest", return_value=[])
    @patch.object(backend, "require_admin_session", return_value=({"id": 4, "role": "osca admin"}, None))
    def test_osca_admin_can_read_reports(self, auth, rest):
        response = self.client.get("/api/issues")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["issues"], [])
        self.assertEqual(rest.call_args.args, ("GET", "issue_reports"))


if __name__ == "__main__":
    unittest.main()
