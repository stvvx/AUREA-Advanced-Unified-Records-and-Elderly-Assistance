import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

import app as backend
from routes import movie_center


class MovieReservationEligibilityTests(unittest.TestCase):
    def setUp(self):
        self.client = backend.app.test_client()
        self.headers = {"Authorization": f"Bearer {'x' * 64}"}
        self.profile = {
            "id": 7,
            "role": "user",
            "dob": "1950-01-01",
            "token_expires_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
        }

    @patch.object(movie_center, "_supabase")
    def test_reservation_rejects_an_underage_session_owner(self, rest):
        rest.return_value = [{**self.profile, "dob": "2010-01-01"}]

        response = self.client.post(
            "/api/movie-center/reservations",
            json={"screening_id": "screening", "seat_labels": ["A1"]},
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 403)
        self.assertIn("edad 60 pataas", response.json["error"])
        rest.assert_called_once()

    @patch.object(movie_center, "_supabase")
    def test_reservation_rejects_an_unverified_senior(self, rest):
        rest.side_effect = [[self.profile], [{"is_verified": False}]]

        response = self.client.post(
            "/api/movie-center/reservations",
            json={"screening_id": "screening", "seat_labels": ["A1"]},
            headers=self.headers,
        )

        self.assertEqual(response.status_code, 403)
        self.assertIn("Ipa-verify muna", response.json["error"])
        self.assertEqual(rest.call_count, 2)

    def test_verified_session_owner_is_used_for_reservation(self):
        rpc_response = Mock(ok=True)
        rpc_response.json.return_value = {"id": "reservation"}
        with (
            patch.object(movie_center, "_supabase", side_effect=[
                [self.profile],
                [{"is_verified": True}],
                [],
                [{"id": "screening", "screening_date": "2099-01-01", "is_active": True}],
            ]),
            patch.object(movie_center.requests, "post", return_value=rpc_response) as reserve,
            patch.object(movie_center, "notify_activity"),
        ):
            response = self.client.post(
                "/api/movie-center/reservations",
                json={"user_id": 999, "screening_id": "screening", "seat_labels": ["A1"]},
                headers=self.headers,
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(reserve.call_args.kwargs["json"]["p_user_id"], 7)


if __name__ == "__main__":
    unittest.main()
