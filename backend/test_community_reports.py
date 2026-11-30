import unittest
from unittest.mock import patch

import app as backend


class CommunityReportTests(unittest.TestCase):
    post_id = "7e22049c-a117-4b93-ae26-8598a385b01e"
    report_id = "a22d1e2c-7f6d-475d-a359-164e20f72804"

    def setUp(self):
        self.client = backend.app.test_client()
        self.profile = {"id": 7, "role": "user", "firstName": "Ana", "lastName": "Reyes"}
        session = patch.object(backend, "current_session", side_effect=self.session)
        self.addCleanup(session.stop)
        session.start()

    def session(self):
        return backend.jsonify({"user": self.profile}), 200

    @patch.object(backend, "supabase_rest")
    def test_submit_report_stores_post_snapshot_and_rejects_duplicate(self, rest):
        rest.side_effect = [
            [{"id": self.post_id, "user_id": 9, "title": "Community post", "body": "Unsafe claim", "status": "published"}],
            [],
            [{"id": self.report_id, "status": "submitted"}],
            [{"id": self.post_id, "user_id": 9, "title": "Community post", "body": "Unsafe claim", "status": "published"}],
            [{"id": self.report_id}],
        ]
        response = self.client.post(
            f"/api/community/posts/{self.post_id}/reports",
            json={"reason": "misinformation", "description": "This is incorrect."},
        )
        self.assertEqual(response.status_code, 201)
        inserted = rest.call_args_list[2].kwargs["payload"]
        self.assertEqual(inserted["reporter_id"], 7)
        self.assertEqual(inserted["post_author_id"], 9)
        self.assertEqual(inserted["post_body"], "Unsafe claim")
        self.assertEqual(inserted["reason"], "misinformation")

        duplicate = self.client.post(
            f"/api/community/posts/{self.post_id}/reports",
            json={"reason": "misinformation"},
        )
        self.assertEqual(duplicate.status_code, 409)

    @patch.object(backend, "supabase_rest")
    def test_report_requires_valid_reason_and_published_post(self, rest):
        invalid = self.client.post(f"/api/community/posts/{self.post_id}/reports", json={"reason": "other thing"})
        self.assertEqual(invalid.status_code, 400)
        rest.assert_not_called()

        rest.return_value = [{"id": "post-1", "status": "hidden"}]
        hidden = self.client.post(f"/api/community/posts/{self.post_id}/reports", json={"reason": "spam"})
        self.assertEqual(hidden.status_code, 404)
        self.assertEqual(rest.call_count, 1)

    @patch.object(backend, "supabase_rest")
    def test_osca_and_super_admin_can_list_and_update_reports(self, rest):
        for role in ("osca admin", "super admin"):
            self.profile["role"] = role
            rest.return_value = []
            response = self.client.get("/api/admin/community-reports")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json["reports"], [])

        self.profile["role"] = "osca admin"
        rest.side_effect = [
            [{"id": self.report_id, "status": "submitted"}],
            [],
            [{"id": self.report_id, "status": "resolved", "review_note": "Reviewed", "reviewed_at": "2026-01-01"}],
            [],
        ]
        response = self.client.patch(
            f"/api/admin/community-reports/{self.report_id}",
            json={"status": "resolved", "reviewNote": "Reviewed"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["report"]["status"], "resolved")
        self.assertEqual(rest.call_args_list[3].kwargs["params"]["status"], "eq.submitted")

    @patch.object(backend, "supabase_rest")
    def test_admin_routes_reject_residents(self, rest):
        response = self.client.get("/api/admin/community-reports")
        self.assertEqual(response.status_code, 403)
        rest.assert_not_called()


if __name__ == "__main__":
    unittest.main()
