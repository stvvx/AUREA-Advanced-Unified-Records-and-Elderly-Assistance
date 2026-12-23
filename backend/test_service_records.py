import unittest
from unittest.mock import Mock
from services.service_records import OSCA_APPLICATION_TABLES, fetch_all, service_records


class ServiceRecordsTests(unittest.TestCase):
    def test_fetch_all_pages(self):
        rest = Mock(side_effect=[[{"id": i} for i in range(100)], [{"id": 100}]])
        self.assertEqual(len(fetch_all(rest, "movies")), 101)
        self.assertEqual(rest.call_args.kwargs["params"]["offset"], "100")

    def test_combines_services_and_preserves_statuses_without_private_fields(self):
        tables = {
            "users": [{"id": 1, "last_name": "Cruz", "first_name": "Ana", "role": "user", "token": "secret",
                "address": "12 Sample Street", "address_specification": "Blue gate"}],
            "octogenarian_benefit_applications": [{"id": "b1", "user_id": 1, "benefit_type": "Octogenarian",
                "benefit_status": "Released", "validation_status": "Approved", "benefit_amount": 10000,
                "created_at": "2026-01-01", "applicant_signature": "private"}],
            "movie_reservations": [{"id": "r1", "user_id": 1, "screening_id": "s1", "status": "Cancelled", "created_at": "2026-02-01"}],
            "movie_screenings": [{"id": "s1", "movie_id": "m1", "screening_date": "2026-03-01"}],
            "movies": [{"id": "m1", "title": "Sample Movie"}],
        }
        tables.update({table: [] for _, table in OSCA_APPLICATION_TABLES})
        tables["emergency_reports"] = []
        tables["medicine_assistance_requests"] = []
        records = service_records(lambda method, table, **kwargs: tables[table])
        self.assertEqual(len(records), 2)
        self.assertEqual(records[0]["service"], "Movie Center")
        self.assertEqual(records[0]["status"], "Cancelled")
        self.assertEqual(records[0]["details"], "Sample Movie")
        self.assertEqual(records[1]["status"], "Released")
        self.assertEqual(records[1]["validation"], "Approved")
        self.assertEqual(records[1]["lastName"], "Cruz")
        self.assertEqual(records[1]["addressSpecification"], "Blue gate")
        self.assertNotIn("token", records[0])
        self.assertNotIn("applicant_signature", records[1])

    def test_includes_all_osca_requests_with_their_current_status(self):
        tables = {
            "users": [{"id": 1, "last_name": "Cruz", "first_name": "Ana", "role": "user"}],
            "octogenarian_benefit_applications": [],
            "movie_reservations": [],
            "movie_screenings": [],
            "movies": [],
            "physical_id_applications": [{
                "id": "id-1", "user_id": 1, "request_type": "lost",
                "status": "Ready for pickup", "created_at": "2026-01-01",
                "applicant": {"digital_signature": "private"},
                "attachments": {"government_id": {"jpeg": "private"}},
            }],
            "philhealth_applications": [{
                "id": "ph-1", "user_id": 1, "status": "Endorsed",
                "created_at": "2026-02-01",
            }],
            "social_pension_applications": [{
                "id": "sp-1", "user_id": 1, "status": "Returned",
                "created_at": "2026-03-01",
            }],
            "purchase_booklet_applications": [{
                "id": "pb-1", "user_id": 1, "request_type": "new",
                "status": "Released", "created_at": "2026-04-01",
            }],
            "osca_transfer_applications": [{
                "id": "tr-1", "user_id": 1, "status": "Pending",
                "created_at": "2026-05-01",
                "applicant": {"destination": "Bagong Ilog"},
            }],
            "financial_assistance_applications": [{
                "id": "fa-1", "user_id": 1, "request_type": "burial",
                "status": "Approved", "created_at": "2026-06-01",
                "applicant": {"beneficiary": "Pedro Cruz"},
            }],
            "emergency_reports": [{
                "id": "er-1", "user_id": 1, "status": "Acknowledged",
                "created_at": "2026-07-01",
                "details": {"category": "other", "location": "Aguho"},
            }],
            "medicine_assistance_requests": [{
                "id": "med-1", "user_id": 1, "benefit": "Medicine Assistance",
                "status": "Pending", "amount": 500, "notes": "Maintenance medicine",
                "created_at": "2026-08-01",
            }],
        }

        records = service_records(lambda method, table, **kwargs: tables[table])
        by_service = {record["service"]: record for record in records}

        self.assertEqual(len(records), 8)
        self.assertEqual(by_service["Physical ID"]["status"], "Ready for pickup")
        self.assertEqual(by_service["Physical ID"]["details"], "Lost ID replacement")
        self.assertEqual(by_service["PhilHealth"]["status"], "Endorsed")
        self.assertEqual(by_service["Social Pension"]["status"], "Returned")
        self.assertEqual(by_service["Purchase Booklet"]["status"], "Released")
        self.assertEqual(by_service["OSCA Transfer"]["details"], "Membership transfer to Bagong Ilog")
        self.assertEqual(by_service["Financial Assistance"]["details"], "Burial assistance for Pedro Cruz")
        self.assertEqual(by_service["Emergency Reports"]["status"], "Acknowledged")
        self.assertEqual(by_service["Medicine Assistance"]["details"], "Medicine Assistance - Maintenance medicine")
        self.assertEqual(by_service["Medicine Assistance"]["amount"], 500)
        self.assertNotIn("attachments", by_service["Physical ID"])

    def test_health_center_filter_scopes_records_through_the_existing_user_relation(self):
        assigned_center = "22222222-2222-4222-8222-222222222222"
        other_center = "33333333-3333-4333-8333-333333333333"
        tables = {
            "users": [
                {"id": 1, "first_name": "A", "role": "user", "health_center_id": assigned_center},
                {"id": 2, "first_name": "B", "role": "user", "health_center_id": other_center},
            ],
            "octogenarian_benefit_applications": [
                {"id": "assigned", "user_id": 1, "benefit_type": "Benefit"},
                {"id": "other", "user_id": 2, "benefit_type": "Benefit"},
            ],
            "movie_reservations": [],
            "movie_screenings": [],
            "movies": [],
            "emergency_reports": [],
            "medicine_assistance_requests": [],
        }
        tables.update({table: [] for _, table in OSCA_APPLICATION_TABLES})
        calls = []

        def rest(method, table, **kwargs):
            calls.append((table, kwargs.get("params", {})))
            return tables[table]

        records = service_records(rest, health_center_id=assigned_center)

        self.assertEqual([record["reference"] for record in records], ["assigned"])
        self.assertEqual(
            next(params for table, params in calls if table == "users")["health_center_id"],
            f"eq.{assigned_center}",
        )
        self.assertEqual(
            next(params for table, params in calls if table == "octogenarian_benefit_applications")["user_id"],
            "in.(1)",
        )


if __name__ == "__main__":
    unittest.main()
