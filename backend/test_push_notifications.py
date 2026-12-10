import unittest
from unittest.mock import patch

import requests

import app as backend
from config import Config
from services import email_notifications as push_service


class PushTokenEndpointTests(unittest.TestCase):
    def setUp(self):
        self.client = backend.app.test_client()

    def _session(self, user_id=31, status=200):
        with backend.app.app_context():
            return backend.jsonify({"user": {"id": user_id}}), status

    def test_registration_associates_token_with_authenticated_user_only(self):
        token = "ExpoPushToken[abc123456789]"

        def supabase(method, table, *, params=None, payload=None, **kwargs):
            if method == "GET" and "push_token" in params:
                return []
            if method == "GET" and "user_id" in params:
                return []
            if method == "POST":
                return [{"user_id": 31, **payload}]
            self.fail(f"Unexpected Supabase request: {method} {table}")

        with patch.object(backend, "current_session", return_value=self._session()):
            with patch.object(backend, "supabase_rest", side_effect=supabase) as rest:
                response = self.client.put(
                    "/api/notifications/push-token",
                    json={"push_token": token, "user_id": 999},
                )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"registered": True})
        post_call = next(call for call in rest.call_args_list if call.args[0] == "POST")
        self.assertEqual(post_call.kwargs["payload"]["user_id"], 31)
        self.assertNotIn(token, response.get_data(as_text=True))

    def test_registration_rejects_a_token_already_owned_by_another_user(self):
        token = "ExpoPushToken[abc123456789]"
        with patch.object(backend, "current_session", return_value=self._session(31)):
            with patch.object(backend, "supabase_rest", return_value=[{"user_id": 42}]) as rest:
                response = self.client.put(
                    "/api/notifications/push-token",
                    json={"push_token": token},
                )

        self.assertEqual(response.status_code, 409)
        rest.assert_called_once()

    def test_registration_updates_existing_users_token_record(self):
        token = "ExponentPushToken[abc123456789]"

        def supabase(method, table, *, params=None, payload=None, **kwargs):
            if method == "GET" and "push_token" in params:
                return [{"user_id": 31}]
            if method == "GET" and "user_id" in params:
                return [{"user_id": 31}]
            if method == "PATCH":
                self.assertEqual(params, {"user_id": "eq.31"})
                self.assertEqual(payload["push_token"], token)
                return []
            self.fail(f"Unexpected Supabase request: {method} {table}")

        with patch.object(backend, "current_session", return_value=self._session()):
            with patch.object(backend, "supabase_rest", side_effect=supabase) as rest:
                response = self.client.put(
                    "/api/notifications/push-token",
                    json={"push_token": token},
                )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"registered": True})
        self.assertEqual(rest.call_count, 3)

    def test_registration_rejects_malformed_tokens(self):
        with patch.object(backend, "current_session", return_value=self._session()):
            with patch.object(backend, "supabase_rest") as rest:
                response = self.client.put(
                    "/api/notifications/push-token",
                    json={"push_token": "not-an-expo-token"},
                )

        self.assertEqual(response.status_code, 400)
        rest.assert_not_called()

    def test_registration_requires_authentication(self):
        with patch.object(backend, "current_session", return_value=self._session(status=401)):
            with patch.object(backend, "supabase_rest") as rest:
                response = self.client.put(
                    "/api/notifications/push-token",
                    json={"push_token": "ExpoPushToken[abc123456789]"},
                )

        self.assertEqual(response.status_code, 401)
        rest.assert_not_called()

    def test_unregister_clears_only_the_authenticated_users_token(self):
        with patch.object(backend, "current_session", return_value=self._session(31)):
            with patch.object(backend, "supabase_rest", return_value=[]) as rest:
                response = self.client.delete("/api/notifications/push-token")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"registered": False})
        rest.assert_called_once_with(
            "PATCH",
            "notification_preferences",
            params={"user_id": "eq.31", "push_token": "not.is.null"},
            payload={"push_token": None, "updated_at": unittest.mock.ANY},
        )


class AnnouncementPushServiceTests(unittest.TestCase):
    def setUp(self):
        self.supabase_headers = patch.object(
            Config, "supabase_headers", return_value={"apikey": "test-key"}
        )
        self.supabase_headers.start()
        self.supabase_url = patch.object(Config, "SUPABASE_URL", "https://db.example.test")
        self.supabase_url.start()
        self.access_token = patch.object(Config, "EXPO_ACCESS_TOKEN", "")
        self.access_token.start()

    def tearDown(self):
        patch.stopall()

    def _supabase_response(self, preferences):
        response = unittest.mock.Mock()
        response.json.return_value = preferences
        response.raise_for_status.return_value = None
        return response

    def test_sends_batch_payload_to_all_registered_recipients(self):
        preferences = [
            {"user_id": 1, "push_token": "ExpoPushToken[resident123456]"},
            {"user_id": 2, "push_token": "ExponentPushToken[resident654321]"},
        ]
        expo_response = self._supabase_response({"data": [
            {"status": "ok", "id": "ticket-1"},
            {"status": "ok", "id": "ticket-2"},
        ]})
        with patch.object(requests, "get", return_value=self._supabase_response(preferences)):
            with patch.object(requests, "post", return_value=expo_response) as send:
                result = push_service.notify_announcement_push({
                    "id": "announcement-uuid",
                    "title": "Clinic schedule",
                    "body": "The clinic will open at 9 AM.",
                })

        self.assertEqual(result, {"sent": 2, "failed": 0, "invalid": 0})
        messages = send.call_args.kwargs["json"]
        self.assertEqual(len(messages), 2)
        self.assertEqual(messages[0]["body"], "Clinic schedule: The clinic will open at 9 AM.")
        self.assertEqual(
            messages[0]["data"],
            {
                "type": "announcement",
                "announcementId": "announcement-uuid",
                "url": "/announcement/announcement-uuid",
            },
        )
        self.assertEqual(messages[1]["to"], preferences[1]["push_token"])

    def test_truncates_long_announcement_preview(self):
        preferences = [{"user_id": 1, "push_token": "ExpoPushToken[resident123456]"}]
        expo_response = self._supabase_response({"data": [{"status": "ok"}]})
        with patch.object(requests, "get", return_value=self._supabase_response(preferences)):
            with patch.object(requests, "post", return_value=expo_response) as send:
                push_service.notify_announcement_push({
                    "id": "announcement-uuid",
                    "title": "Long notice",
                    "body": "A" * 250,
                })

        self.assertEqual(len(send.call_args.kwargs["json"][0]["body"]), 153)
        self.assertTrue(send.call_args.kwargs["json"][0]["body"].endswith("..."))

    def test_deactivates_invalid_stored_tokens_without_sending(self):
        preferences = [{"user_id": 1, "push_token": "invalid-token"}]
        with patch.object(requests, "get", return_value=self._supabase_response(preferences)):
            with patch.object(requests, "patch") as deactivate:
                with patch.object(requests, "post") as send:
                    result = push_service.notify_announcement_push({
                        "id": "announcement-uuid",
                        "title": "News",
                        "body": "Update",
                    })

        self.assertEqual(result, {"sent": 0, "failed": 0, "invalid": 1})
        deactivate.assert_called_once()
        send.assert_not_called()

    def test_deactivates_tokens_rejected_as_unregistered_by_expo(self):
        preferences = [{"user_id": 1, "push_token": "ExpoPushToken[resident123456]"}]
        expo_response = self._supabase_response({"data": [{
            "status": "error",
            "details": {"error": "DeviceNotRegistered"},
        }]})
        with patch.object(requests, "get", return_value=self._supabase_response(preferences)):
            with patch.object(requests, "post", return_value=expo_response):
                with patch.object(requests, "patch") as deactivate:
                    result = push_service.notify_announcement_push({
                        "id": "announcement-uuid",
                        "title": "News",
                        "body": "Update",
                    })

        self.assertEqual(result, {"sent": 0, "failed": 1, "invalid": 1})
        self.assertEqual(deactivate.call_args.kwargs["params"]["user_id"], "eq.1")

    def test_expo_network_failure_does_not_raise_or_fail_announcement_request(self):
        preferences = [{"user_id": 1, "push_token": "ExpoPushToken[resident123456]"}]
        with patch.object(requests, "get", return_value=self._supabase_response(preferences)):
            with patch.object(requests, "post", side_effect=requests.Timeout):
                result = push_service.notify_announcement_push({
                    "id": "announcement-uuid",
                    "title": "News",
                    "body": "Update",
                })

        self.assertEqual(result, {"sent": 0, "failed": 1, "invalid": 0})

    def test_supabase_recipient_lookup_failure_is_non_fatal(self):
        with patch.object(requests, "get", side_effect=requests.ConnectionError):
            result = push_service.notify_announcement_push({
                "id": "announcement-uuid",
                "title": "News",
                "body": "Update",
            })

        self.assertEqual(result, {"sent": 0, "failed": 0, "invalid": 0})


if __name__ == "__main__":
    unittest.main()
