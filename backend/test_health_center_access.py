import unittest
from unittest.mock import patch

import app as backend_app


ASSIGNED_CENTER_ID = "22222222-2222-4222-8222-222222222222"
OTHER_CENTER_ID = "33333333-3333-4333-8333-333333333333"
APPOINTMENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
REPORT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"


def session_response(user):
    with backend_app.app.app_context():
        return backend_app.jsonify({"user": user})


class HealthCenterAccessTests(unittest.TestCase):
    def setUp(self):
        self.client = backend_app.app.test_client()

    def test_checkup_detail_query_is_bound_to_assigned_center(self):
        with (
            patch.object(
                backend_app,
                "require_assigned_health_center_staff",
                return_value=({"id": 8, "role": "med admin"}, ASSIGNED_CENTER_ID, None),
            ),
            patch.object(backend_app, "supabase_rest", return_value=[]) as mock_rest,
        ):
            response = self.client.get(f"/api/checkup-appointments/staff/{APPOINTMENT_ID}")

        self.assertEqual(response.status_code, 404)
        params = mock_rest.call_args.kwargs["params"]
        self.assertEqual(params["id"], f"eq.{APPOINTMENT_ID}")
        self.assertEqual(params["center_id"], f"in.({ASSIGNED_CENTER_ID})")
        self.assertNotEqual(params["center_id"], f"in.({OTHER_CENTER_ID})")

    def test_super_admin_checkup_detail_query_is_not_center_restricted(self):
        with (
            patch.object(
                backend_app,
                "require_assigned_health_center_staff",
                return_value=({"id": 1, "role": "super admin"}, None, None),
            ),
            patch.object(backend_app, "supabase_rest", return_value=[]) as mock_rest,
        ):
            response = self.client.get(f"/api/checkup-appointments/staff/{APPOINTMENT_ID}")

        self.assertEqual(response.status_code, 404)
        params = mock_rest.call_args.kwargs["params"]
        self.assertEqual(params["id"], f"eq.{APPOINTMENT_ID}")
        self.assertNotIn("center_id", params)

    def test_checkup_record_list_is_bound_to_assigned_center(self):
        with (
            patch.object(
                backend_app,
                "require_assigned_health_center_staff",
                return_value=({"id": 8, "role": "health center"}, ASSIGNED_CENTER_ID, None),
            ),
            patch.object(
                backend_app,
                "supabase_rest",
                side_effect=[
                    [{"id": ASSIGNED_CENTER_ID, "name": "Aguho Health Center"}],
                    [{"id": ASSIGNED_CENTER_ID, "name": "Aguho Health Center"}],
                    [],
                ],
            ) as mock_rest,
        ):
            response = self.client.get("/api/checkup-appointments/staff/records")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["records"], [])
        self.assertEqual(
            mock_rest.call_args_list[2].kwargs["params"]["center_id"],
            f"in.({ASSIGNED_CENTER_ID},de-borja)",
        )

    def test_med_admin_service_records_are_filtered_by_database_assignment(self):
        response_data = session_response({
            "id": 8,
            "role": "med admin",
            "healthCenterId": ASSIGNED_CENTER_ID,
        })
        with (
            patch.object(backend_app, "current_session", return_value=(response_data, 200)),
            patch.object(backend_app, "service_records", return_value=[]) as records,
        ):
            response = self.client.get("/api/admin/service-records")

        self.assertEqual(response.status_code, 200)
        records.assert_called_once_with(
            backend_app.supabase_rest,
            backend_app.SUPABASE_USERS_TABLE,
            health_center_id=ASSIGNED_CENTER_ID,
        )

    def test_unassigned_med_admin_cannot_read_service_records(self):
        response_data = session_response({"id": 8, "role": "med admin", "healthCenterId": None})
        with (
            patch.object(backend_app, "current_session", return_value=(response_data, 200)),
            patch.object(backend_app, "service_records") as records,
        ):
            response = self.client.get("/api/admin/service-records")

        self.assertEqual(response.status_code, 403)
        records.assert_not_called()

    def test_super_admin_service_records_remain_unrestricted(self):
        response_data = session_response({"id": 1, "role": "super admin", "healthCenterId": None})
        with (
            patch.object(backend_app, "current_session", return_value=(response_data, 200)),
            patch.object(backend_app, "service_records", return_value=[]) as records,
        ):
            response = self.client.get("/api/admin/service-records")

        self.assertEqual(response.status_code, 200)
        records.assert_called_once_with(backend_app.supabase_rest, backend_app.SUPABASE_USERS_TABLE)

    def test_med_feedback_uses_assigned_appointments_and_matches_feedback_owner(self):
        appointment = {
            "id": APPOINTMENT_ID,
            "user_id": 17,
            "center_id": ASSIGNED_CENTER_ID,
            "details": {"name": "Senior Patient"},
            "status": "Completed",
            "scheduled_at": "2026-04-15T01:00:00+00:00",
            "created_at": "2026-04-01T00:00:00+00:00",
        }
        feedback = [
            {
                "id": "feedback-1",
                "user_id": 17,
                "service_key": "checkup",
                "service_record_id": APPOINTMENT_ID,
                "rating": 5,
                "comments": "Good service",
                "created_at": "2026-04-16T00:00:00+00:00",
                "users": {"first_name": "Senior", "last_name": "Patient"},
            },
            {
                "id": "feedback-other-owner",
                "user_id": 18,
                "service_key": "checkup",
                "service_record_id": APPOINTMENT_ID,
                "rating": 1,
                "comments": "Should not be linked",
                "created_at": "2026-04-16T00:00:00+00:00",
            },
        ]
        with (
            patch.object(
                backend_app,
                "require_assigned_health_center_staff",
                return_value=({"id": 8, "role": "med admin"}, ASSIGNED_CENTER_ID, None),
            ),
            patch.object(
                backend_app,
                "supabase_rest",
                side_effect=[
                    [{"id": ASSIGNED_CENTER_ID, "name": "Aguho Health Center"}],
                    [appointment],
                    feedback,
                    [{"id": ASSIGNED_CENTER_ID, "name": "Aguho Health Center"}],
                ],
            ) as mock_rest,
        ):
            response = self.client.get("/api/med/feedback")

        self.assertEqual(response.status_code, 200)
        result = response.get_json()["feedback"]
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["appointment"]["name"], "Senior Patient")
        self.assertEqual(result[0]["appointment"]["center"], "Aguho Health Center")
        appointment_params = mock_rest.call_args_list[1].kwargs["params"]
        self.assertEqual(appointment_params["center_id"], f"in.({ASSIGNED_CENTER_ID},de-borja)")
        self.assertNotIn("health_center_id", appointment_params)
        feedback_params = mock_rest.call_args_list[2].kwargs["params"]
        self.assertEqual(feedback_params["service_record_id"], f"in.({APPOINTMENT_ID})")

    def test_super_admin_checkup_feedback_is_not_center_restricted(self):
        appointment = {
            "id": APPOINTMENT_ID,
            "user_id": 17,
            "center_id": ASSIGNED_CENTER_ID,
            "details": {},
            "status": "Completed",
            "scheduled_at": None,
            "created_at": "2026-04-01T00:00:00+00:00",
        }
        with (
            patch.object(
                backend_app,
                "require_assigned_health_center_staff",
                return_value=({"id": 1, "role": "super admin"}, None, None),
            ),
            patch.object(
                backend_app,
                "supabase_rest",
                side_effect=[
                    [appointment],
                    [{
                        "id": "feedback-1",
                        "user_id": 17,
                        "service_key": "checkup",
                        "service_record_id": APPOINTMENT_ID,
                        "rating": 5,
                        "comments": "Good service",
                        "created_at": "2026-04-16T00:00:00+00:00",
                    }],
                    [{"id": ASSIGNED_CENTER_ID, "name": "Aguho Health Center"}],
                ],
            ) as mock_rest,
        ):
            response = self.client.get("/api/med/feedback")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.get_json()["feedback"]), 1)
        self.assertNotIn("center_id", mock_rest.call_args_list[0].kwargs["params"])

    def test_emergency_detail_id_cannot_cross_the_assigned_center(self):
        with backend_app.app.app_context():
            session_response = backend_app.jsonify({
                "user": backend_app._serialize_user({
                    "id": 8,
                    "role": "med admin",
                    "health_center_id": ASSIGNED_CENTER_ID,
                })
            })
        with (
            patch.object(backend_app, "current_session", return_value=(session_response, 200)),
            patch.object(backend_app, "supabase_rest", return_value=[]) as mock_rest,
        ):
            response = self.client.get(
                f"/api/emergency-reports/staff/{REPORT_ID}?health_center_id={OTHER_CENTER_ID}"
            )

        self.assertEqual(response.status_code, 404)
        params = mock_rest.call_args.kwargs["params"]
        self.assertEqual(params["id"], f"eq.{REPORT_ID}")
        self.assertEqual(params["details->>healthCenterId"], f"eq.{ASSIGNED_CENTER_ID}")
        self.assertNotIn("health_center_id", params)


if __name__ == "__main__":
    unittest.main()
