import unittest
from unittest.mock import patch

import app as backend


class FaceVerificationTestBypassTests(unittest.TestCase):
    def setUp(self):
        self.client = backend.app.test_client()
        self.user = {
            "id": 7,
            "email": "tester@example.test",
            "role": "user",
            "avatar_url": "https://example.test/face.jpg",
            "password_hash": "hashed-password",
        }

    def test_bypass_is_disabled_without_explicit_flag(self):
        self.assertEqual(
            backend._load_test_face_verification_bypass_emails({
                "AUREA_ENV": "development",
                "AUREA_TEST_FACE_BYPASS_EMAILS": "tester@example.test",
            }),
            frozenset(),
        )

    def test_bypass_requires_nonproduction_environment_and_email_allowlist(self):
        emails = backend._load_test_face_verification_bypass_emails({
            "AUREA_ENV": "development",
            "AUREA_ENABLE_TEST_FACE_BYPASS": "true",
            "AUREA_TEST_FACE_BYPASS_EMAILS": " Tester@Example.Test, other@example.test ",
        })
        self.assertEqual(emails, frozenset({"tester@example.test", "other@example.test"}))

        with self.assertRaises(RuntimeError):
            backend._load_test_face_verification_bypass_emails({
                "AUREA_ENV": "production",
                "AUREA_ENABLE_TEST_FACE_BYPASS": "true",
                "AUREA_TEST_FACE_BYPASS_EMAILS": "tester@example.test",
            })

    def test_allowlisted_login_issues_session_without_face_challenge(self):
        with (
            patch.object(backend, "TEST_FACE_VERIFICATION_BYPASS_EMAILS", frozenset({"tester@example.test"})),
            patch.object(backend, "ensure_users_table"),
            patch.object(backend, "supabase_rest", return_value=[self.user]),
            patch.object(backend, "check_password_hash", return_value=True),
            patch.object(backend, "issue_user_session", return_value={
                "id": self.user["id"], "email": self.user["email"], "role": self.user["role"], "token": "test-session-token",
            }) as issue_session,
        ):
            response = self.client.post(
                "/api/auth/login",
                json={"email": " Tester@Example.Test ", "password": "valid-password"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json["user"]["requiresFaceVerification"])
        self.assertEqual(response.json["user"]["token"], "test-session-token")
        issue_session.assert_called_once_with(self.user)

    def test_nonallowlisted_login_still_requires_face_verification(self):
        other_user = {**self.user, "email": "another@example.test"}
        with (
            patch.object(backend, "TEST_FACE_VERIFICATION_BYPASS_EMAILS", frozenset({"tester@example.test"})),
            patch.object(backend, "ensure_users_table"),
            patch.object(backend, "supabase_rest", return_value=[other_user]),
            patch.object(backend, "check_password_hash", return_value=True),
            patch.object(backend, "issue_user_session") as issue_session,
        ):
            response = self.client.post(
                "/api/auth/login",
                json={"email": "another@example.test", "password": "valid-password"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json["user"]["requiresFaceVerification"])
        issue_session.assert_not_called()


if __name__ == "__main__":
    unittest.main()
