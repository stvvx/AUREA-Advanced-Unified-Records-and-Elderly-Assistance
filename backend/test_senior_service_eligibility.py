import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

from services.senior_eligibility import senior_service_eligibility_message
from services.user_sessions import authenticated_user_from_token


class SeniorServiceEligibilityTests(unittest.TestCase):
    def test_verified_senior_is_eligible(self):
        rest = Mock(return_value=[{"is_verified": True}])

        message = senior_service_eligibility_message({"id": 7, "dob": "1950-01-01"}, rest)

        self.assertIsNone(message)
        rest.assert_called_once_with("GET", "seniors", params={
            "user_id": "eq.7",
            "select": "is_verified",
            "limit": "1",
        })

    def test_unverified_senior_is_blocked(self):
        rest = Mock(return_value=[{"is_verified": False}])

        message = senior_service_eligibility_message({"id": 7, "dob": "1950-01-01"}, rest)

        self.assertIn("Ipa-verify muna", message)

    def test_underage_or_invalid_dob_is_blocked_before_verification_lookup(self):
        rest = Mock()
        underage_dob = f"{datetime.now().year - 20}-01-01"

        self.assertIn(
            "edad 60 pataas",
            senior_service_eligibility_message({"id": 7, "dob": underage_dob}, rest),
        )
        self.assertIn(
            "tamang petsa",
            senior_service_eligibility_message({"id": 7, "dob": ""}, rest),
        )
        rest.assert_not_called()


class AuthenticatedUserTests(unittest.TestCase):
    def test_requires_a_valid_unexpired_session(self):
        rest = Mock(return_value=[{
            "id": 7,
            "role": "user",
            "dob": "1950-01-01",
            "token_expires_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
        }])

        user, error = authenticated_user_from_token("x" * 64, rest)

        self.assertIsNone(error)
        self.assertEqual(user["id"], 7)
        rest.assert_called_once()

    def test_rejects_missing_or_expired_session(self):
        rest = Mock(return_value=[])

        self.assertEqual(authenticated_user_from_token("", rest)[1][1], 401)
        self.assertEqual(authenticated_user_from_token("x" * 64, rest)[1][1], 401)


if __name__ == "__main__":
    unittest.main()
