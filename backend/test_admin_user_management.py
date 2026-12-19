import unittest
from unittest.mock import patch

from werkzeug.security import check_password_hash

import app as backend_app


PATEROS_ID = "11111111-1111-4111-8111-111111111111"
AGUHO_ID = "22222222-2222-4222-8222-222222222222"


def _user_row(user_id, role="super admin", **overrides):
    row = {
        "id": user_id,
        "first_name": "Test",
        "last_name": "User",
        "email": f"user{user_id}@pateros.gov.ph",
        "role": role,
        "status": "Active",
        "medical_designation": None,
        "health_center": None,
        "health_center_id": None,
    }
    row.update(overrides)
    return row


class SuperAdminUserManagementTests(unittest.TestCase):
    def setUp(self):
        self.client = backend_app.app.test_client()

    def _session_for(self, role, user_id=1, **overrides):
        with backend_app.app.app_context():
            response = backend_app.jsonify({
                "user": backend_app._serialize_user(_user_row(user_id, role, **overrides))
            })
        return response, 200

    def test_non_super_admin_cannot_manage_accounts(self):
        for role in ("osca admin", "med admin", "health center", "user"):
            with patch.object(backend_app, "current_session", return_value=self._session_for(role, 2)):
                response = self.client.post("/api/admin/users", json={
                    "fullName": "New Person",
                    "email": "new@pateros.gov.ph",
                    "password": "Password123!",
                    "role": "user",
                })
                self.assertEqual(response.status_code, 403, role)

    @patch.object(backend_app, "write_audit_log")
    @patch.object(backend_app, "ensure_users_table")
    @patch.object(backend_app, "supabase_rest")
    def test_create_med_admin_uses_custom_auth_and_saves_center_uuid(
        self, mock_rest, _mock_ensure, _mock_audit
    ):
        center = {"id": AGUHO_ID, "name": "Aguho Health Center", "is_active": True}
        created = _user_row(
            99, role="med admin", first_name="Elena", last_name="Cruz",
            email="elena@pateros.gov.ph", medical_designation="Doctor",
            health_center=center["name"], health_center_id=AGUHO_ID,
        )
        mock_rest.side_effect = [[center], [], [created]]

        with patch.object(backend_app, "current_session", return_value=self._session_for("super admin")):
            response = self.client.post("/api/admin/users", json={
                "fullName": "Elena Cruz",
                "email": "elena@pateros.gov.ph",
                "password": "Password123!",
                "role": "med admin",
                "medicalDesignation": "Doctor",
                "healthCenterId": AGUHO_ID,
            })

        self.assertEqual(response.status_code, 201)
        body = response.get_json()
        self.assertEqual(body["user"]["healthCenterId"], AGUHO_ID)
        self.assertEqual(body["user"]["healthCenter"], "Aguho Health Center")
        self.assertNotIn("password_hash", body["user"])
        self.assertEqual(mock_rest.call_args_list[0].args[1], "health_centers")
        payload = mock_rest.call_args_list[2].kwargs["payload"]
        self.assertEqual(payload["health_center_id"], AGUHO_ID)
        self.assertEqual(payload["health_center"], "Aguho Health Center")
        self.assertEqual(payload["role"], "med admin")
        self.assertTrue(check_password_hash(payload["password_hash"], "Password123!"))
        self.assertNotIn("auth_user_id", payload)

    @patch.object(backend_app, "notify_profile")
    @patch.object(backend_app, "write_audit_log")
    @patch.object(backend_app, "supabase_rest")
    def test_editing_med_admin_changes_uuid_assignment(self, mock_rest, _mock_audit, _mock_notify):
        target = _user_row(
            10, role="med admin", medical_designation="Nurse",
            health_center="Aguho Health Center", health_center_id=AGUHO_ID,
        )
        updated = {
            **target,
            "health_center": "Pateros Municipal Health Center",
            "health_center_id": PATEROS_ID,
        }
        mock_rest.side_effect = [
            [target],
            [{"id": PATEROS_ID, "name": "Pateros Municipal Health Center", "is_active": True}],
            [updated],
        ]
        with patch.object(backend_app, "current_session", return_value=self._session_for("super admin")):
            response = self.client.patch(
                "/api/admin/users/10",
                json={"healthCenterId": PATEROS_ID},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["user"]["healthCenterId"], PATEROS_ID)
        self.assertEqual(mock_rest.call_args_list[2].kwargs["payload"]["health_center_id"], PATEROS_ID)

    @patch.object(backend_app, "ensure_users_table")
    @patch.object(backend_app, "supabase_rest")
    def test_inactive_or_unknown_center_cannot_be_assigned(self, mock_rest, _mock_ensure):
        mock_rest.return_value = []
        with patch.object(backend_app, "current_session", return_value=self._session_for("super admin")):
            response = self.client.post("/api/admin/users", json={
                "fullName": "Inactive Center Staff",
                "email": "inactive@pateros.gov.ph",
                "password": "Password123!",
                "role": "med admin",
                "medicalDesignation": "Nurse",
                "healthCenterId": PATEROS_ID,
            })

        self.assertEqual(response.status_code, 400)
        self.assertEqual(mock_rest.call_count, 1)

    @patch.object(backend_app, "supabase_rest")
    def test_assignment_dropdown_returns_only_active_centers(self, mock_rest):
        mock_rest.return_value = [
            {"id": AGUHO_ID, "name": "Aguho Health Center"},
            {"id": PATEROS_ID, "name": "Pateros Municipal Health Center"},
        ]
        with patch.object(backend_app, "current_session", return_value=self._session_for("super admin")):
            response = self.client.get("/api/health-centers")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.get_json()["healthCenters"]), 2)
        self.assertEqual(mock_rest.call_args.kwargs["params"]["is_active"], "eq.true")


if __name__ == "__main__":
    unittest.main()
