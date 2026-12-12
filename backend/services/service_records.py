"""Build an administrator's service history from existing service tables."""

from services.emergency_reports import is_medical_report


OSCA_APPLICATION_TABLES = (
    ("Physical ID", "physical_id_applications"),
    ("PhilHealth", "philhealth_applications"),
    ("Social Pension", "social_pension_applications"),
    ("Purchase Booklet", "purchase_booklet_applications"),
    ("OSCA Transfer", "osca_transfer_applications"),
    ("Financial Assistance", "financial_assistance_applications"),
)


def fetch_all(rest, table, select="*"):
    rows = []
    while True:
        page = rest("GET", table, params={
            "select": select,
            "order": "id.asc",
            "limit": "100",
            "offset": str(len(rows)),
        }) or []
        rows.extend(page)
        if len(page) < 100:
            return rows


def request_details(service, row):
    request_type = str(row.get("request_type") or "").strip().lower()
    if service == "Physical ID":
        return {
            "new": "New physical ID",
            "lost": "Lost ID replacement",
            "worn": "Worn ID replacement",
        }.get(request_type, "Physical ID request")
    if service == "Purchase Booklet":
        return {
            "new": "New purchase booklet",
            "lost": "Lost booklet replacement",
            "worn": "Worn booklet replacement",
        }.get(request_type, "Purchase booklet request")
    if service == "PhilHealth":
        return "PhilHealth coverage assistance"
    if service == "Social Pension":
        return "Social pension application"
    if service == "OSCA Transfer":
        destination = (row.get("applicant") or {}).get("destination")
        return f"Membership transfer to {destination}" if destination else "OSCA membership transfer"
    if service == "Financial Assistance":
        applicant = row.get("applicant") or {}
        detail = "Burial assistance" if request_type == "burial" else "Medical assistance"
        beneficiary = applicant.get("beneficiary")
        return f"{detail} for {beneficiary}" if beneficiary else detail
    return service


def service_records(rest, users_table="users"):
    users = {
        str(row["id"]): row
        for row in fetch_all(
            rest,
            users_table,
            "id,first_name,middle_name,last_name,contact,address,address_specification,role,category",
        )
    }
    benefits = fetch_all(rest, "octogenarian_benefit_applications")
    reservations = fetch_all(rest, "movie_reservations")
    screenings = {str(row["id"]): row for row in fetch_all(rest, "movie_screenings")}
    movies = {str(row["id"]): row for row in fetch_all(rest, "movies")}
    osca_applications = {
        service: fetch_all(rest, table)
        for service, table in OSCA_APPLICATION_TABLES
    }
    emergency_reports = fetch_all(rest, "emergency_reports")
    result = []

    def add_record(service, row, detail, user):
        if str(user.get("role", "user")).strip().lower() in {
            "admin", "osca admin", "super admin", "med admin", "health center"
        }:
            return
        applicant = row.get("applicant") or {}
        result.append({
            "id": f"{service}:{row['id']}",
            "reference": str(row["id"]),
            "userId": row.get("user_id"),
            "lastName": user.get("last_name") or applicant.get("lastName") or "",
            "firstName": user.get("first_name") or applicant.get("firstName") or "",
            "middleName": user.get("middle_name") or applicant.get("middleName") or "",
            "category": user.get("category") or "Not Specified",
            "service": service,
            "details": detail,
            "date": row.get("created_at") or row.get("date_of_application"),
            "status": row.get("benefit_status") or row.get("status") or "Pending",
            "validation": row.get("validation_status"),
            "serviceDate": row.get("date_released"),
            "amount": row.get("benefit_amount") or row.get("amount"),
            "contact": user.get("contact") or applicant.get("contact") or row.get("contact_number") or "",
            "address": user.get("address") or applicant.get("address") or row.get("residential_address") or "",
            "addressSpecification": user.get("address_specification") or "",
        })

    for row in benefits:
        user = users.get(str(row.get("user_id")), {})
        add_record("Birthday Benefits", row, row.get("benefit_type") or "Birthday benefit", user)

    for row in reservations:
        user = users.get(str(row.get("user_id")), {})
        screening = screenings.get(str(row.get("screening_id")), {})
        movie = movies.get(str(screening.get("movie_id")), {})
        record = {**row, "serviceDate": screening.get("screening_date")}
        add_record("Movie Center", record, movie.get("title") or "Movie reservation", user)

    for service, rows in osca_applications.items():
        for row in rows:
            user = users.get(str(row.get("user_id")), {})
            add_record(service, row, request_details(service, row), user)

    for row in emergency_reports:
        if is_medical_report(row):
            continue
        user = users.get(str(row.get("user_id")), {})
        details = row.get("details") or {}
        category = details.get("category") or "Emergency report"
        location = details.get("location")
        add_record(
            "Emergency Reports",
            row,
            f"{category} - {location}" if location else category,
            user,
        )

    return sorted(result, key=lambda row: str(row.get("date") or ""), reverse=True)
