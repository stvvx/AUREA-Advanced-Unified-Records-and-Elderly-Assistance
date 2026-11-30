import unittest
from unittest.mock import patch

import app as backend


class AdminTransactionTests(unittest.TestCase):
    def setUp(self):
        self.client = backend.app.test_client()

    def test_reports_service_queue_failures_without_hiding_other_queues(self):
        with patch.object(backend, "require_admin_session", return_value=({"id": 7}, None)):
            with patch.object(backend, "supabase_rest") as rest:
                def load_table(method, table, **kwargs):
                    if table == "physical_id_applications":
                        raise RuntimeError("Service table unavailable")
                    return []

                rest.side_effect = load_table
                response = self.client.get("/api/admin/transactions?category=all")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["transactions"], [])
        self.assertEqual(response.json["warnings"], ["physical_id"])

    def test_supabase_session_failure_returns_service_unavailable(self):
        with patch.object(backend, "require_admin_session", side_effect=RuntimeError("Supabase unavailable")):
            response = self.client.get("/api/admin/transactions?category=all")

        self.assertEqual(response.status_code, 503)
        self.assertIn("Could not load transactions", response.json["message"])


if __name__ == "__main__":
    unittest.main()
