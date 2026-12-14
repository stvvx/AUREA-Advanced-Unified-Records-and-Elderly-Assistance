import unittest
from unittest.mock import patch

import app as backend


class AnnouncementTests(unittest.TestCase):
    def setUp(self):
        self.client = backend.app.test_client()
        self.push_dispatch_patcher = patch.object(
            backend, "_queue_announcement_push"
        )
        self.push_dispatch = self.push_dispatch_patcher.start()

    def tearDown(self):
        patch.stopall()

    @patch.object(backend, "supabase_rest", return_value=[{"id": "new"}])
    @patch.object(backend, "current_session")
    def test_only_osca_can_manage_announcements(self, session, rest):
        for role in ("osca admin", "super admin", "med admin", "user"):
            for method, path in (("POST", "/api/announcements"),
                                 ("PATCH", "/api/announcements/existing"),
                                 ("DELETE", "/api/announcements/existing")):
                with self.subTest(role=role, method=method):
                    with backend.app.app_context():
                        session.return_value = (backend.jsonify({"user": {"id": 7, "role": role}}), 200)
                    rest.reset_mock()
                    response = self.client.open(path, method=method, json={"title": "New", "body": "Update"})
                    if role == "osca admin":
                        self.assertIn(response.status_code, (200, 201))
                        rest.assert_called_once()
                    else:
                        self.assertEqual(response.status_code, 403)
                        rest.assert_not_called()

    @patch.object(backend, "supabase_rest", return_value=[{"id": "published"}])
    def test_published_announcements_remain_public(self, rest):
        response = self.client.get("/api/announcements")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["announcements"], [{"id": "published"}])
        self.assertEqual(response.headers["Cache-Control"], "no-store")

    @patch.object(backend, "supabase_rest", return_value=[{
        "id": "published-id", "title": "Clinic hours", "body": "Open at 9 AM.",
    }])
    def test_published_announcement_detail_can_be_opened_by_notification(self, rest):
        response = self.client.get("/api/announcements/published-id")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json["announcement"]["id"],
            "published-id",
        )
        self.assertEqual(
            rest.call_args.kwargs["params"]["published"],
            "eq.true",
        )

    @patch.object(backend, "supabase_rest", return_value=[])
    @patch.object(backend, "require_admin_session", return_value=({"id": 7}, None))
    def test_delete_removes_only_selected_announcement(self, auth, rest):
        response = self.client.delete("/api/announcements/selected-id")
        self.assertEqual(response.status_code, 200)
        rest.assert_called_once_with("DELETE", "announcements", params={"id": "eq.selected-id"})

    @patch.object(backend, "supabase_rest", side_effect=RuntimeError("Deletion failed"))
    @patch.object(backend, "require_admin_session", return_value=({"id": 7}, None))
    def test_delete_failure_returns_error_for_retry(self, auth, rest):
        response = self.client.delete("/api/announcements/selected-id")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json["message"], "Deletion failed")

    @patch.object(backend, "supabase_rest")
    @patch.object(backend, "require_admin_session", return_value=(None, ("Forbidden", 403)))
    def test_delete_requires_admin(self, auth, rest):
        response = self.client.delete("/api/announcements/selected-id")
        self.assertEqual(response.status_code, 403)
        rest.assert_not_called()

    @patch.object(backend, "supabase_rest")
    @patch.object(backend, "require_admin_session", return_value=({"id": 7}, None))
    def test_publish_creates_an_announcement_without_replacing_existing_ones(self, auth, rest):
        rest.return_value = [{"id": "new", "title": "New", "body": "Update"}]
        response = self.client.post("/api/announcements", json={
            "title": " New ", "body": " Update ", "image_url": "data:image/jpeg;base64,abc",
        })
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["announcement"]["id"], "new")
        rest.assert_called_once_with("POST", "announcements", payload={
            "title": "New", "body": "Update", "image_url": "data:image/jpeg;base64,abc",
            "published": True, "created_by": 7, "active_from": None, "active_until": None,
        }, prefer_return=True)
        self.push_dispatch.assert_called_once_with(rest.return_value[0])

    def test_saving_a_draft_does_not_queue_push_notifications(self):
        with patch.object(backend, "require_admin_session", return_value=({"id": 7}, None)):
            with patch.object(backend, "supabase_rest", return_value=[{
                "id": "draft", "title": "Draft", "body": "Not published", "published": False,
            }]):
                response = self.client.post("/api/announcements", json={
                    "title": "Draft", "body": "Not published", "published": False,
                })
        self.assertEqual(response.status_code, 201)
        self.push_dispatch.assert_not_called()

    def test_editing_published_announcement_does_not_send_duplicate_push(self):
        with patch.object(backend, "require_admin_session", return_value=({"id": 7}, None)):
            with patch.object(backend, "supabase_rest", side_effect=[
                [{"id": "published", "published": True}],
                [{"id": "published", "title": "Updated", "body": "Updated body", "published": True}],
            ]):
                response = self.client.patch("/api/announcements/published", json={
                    "title": "Updated", "body": "Updated body", "published": True,
                })
        self.assertEqual(response.status_code, 200)
        self.push_dispatch.assert_not_called()

    def test_publishing_a_draft_queues_one_push_dispatch(self):
        with patch.object(backend, "require_admin_session", return_value=({"id": 7}, None)):
            with patch.object(backend, "supabase_rest", side_effect=[
                [{"id": "draft", "published": False}],
                [{"id": "draft", "title": "Now published", "body": "News", "published": True}],
            ]) as rest:
                response = self.client.patch("/api/announcements/draft", json={
                    "published": True,
                })
        self.assertEqual(response.status_code, 200)
        self.assertTrue(rest.call_args.kwargs["prefer_return"])
        self.push_dispatch.assert_called_once_with(response.json["announcement"])

    def test_push_dispatch_claim_prevents_duplicate_jobs(self):
        self.push_dispatch_patcher.stop()
        with patch.object(backend, "supabase_rest", return_value=[]) as rest:
            with patch.object(backend._announcement_push_executor, "submit") as submit:
                backend._queue_announcement_push({"id": "already-claimed"})

        self.assertIn(
            "push_notification_claimed_at",
            rest.call_args.kwargs["params"],
        )
        submit.assert_not_called()

    def test_push_dispatch_is_queued_only_after_claim_succeeds(self):
        self.push_dispatch_patcher.stop()
        announcement = {"id": "new", "title": "New", "body": "Update"}
        with patch.object(backend, "supabase_rest", return_value=[announcement]) as rest:
            with patch.object(backend._announcement_push_executor, "submit") as submit:
                backend._queue_announcement_push(announcement)

        rest.assert_called_once()
        submit.assert_called_once_with(
            backend._send_announcement_push_safely,
            announcement,
        )

    @patch.object(backend, "supabase_rest")
    @patch.object(backend, "require_admin_session", return_value=({"id": 7}, None))
    def test_invalid_upload_does_not_touch_existing_announcement(self, auth, rest):
        response = self.client.post("/api/announcements", json={"title": "", "body": "Update"})
        self.assertEqual(response.status_code, 400)
        rest.assert_not_called()

    @patch.object(backend, "supabase_rest", side_effect=RuntimeError("Publication failed"))
    @patch.object(backend, "require_admin_session", return_value=({"id": 7}, None))
    def test_failed_replacement_is_not_reported_as_success(self, auth, rest):
        response = self.client.post("/api/announcements", json={"title": "New", "body": "Update"})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(rest.call_count, 1)

    @patch.object(backend, "supabase_rest")
    @patch.object(backend, "require_admin_session")
    def test_unauthorized_upload_does_not_replace_announcement(self, auth, rest):
        auth.return_value = (None, ("Forbidden", 403))
        response = self.client.post("/api/announcements", json={"title": "New", "body": "Update"})
        self.assertEqual(response.status_code, 403)
        rest.assert_not_called()


if __name__ == "__main__":
    unittest.main()
