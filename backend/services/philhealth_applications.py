import re

from services.physical_ids import DOCUMENTS, senior_profile_requirements

TABLE = "philhealth_applications"
TRANSITIONS = {"Pending": {"Endorsed", "Returned"}}

FORM_COLUMNS = {
    "purpose": "purpose", "lastName": "last_name", "firstName": "first_name",
    "nameExtension": "name_extension", "middleName": "middle_name",
    "motherMaidenName": "mother_maiden_name", "spouse": "spouse",
    "dateOfBirth": "date_of_birth", "placeOfBirth": "place_of_birth",
    "philSysId": "philsys_id", "tin": "tin", "sex": "sex",
    "civilStatus": "civil_status", "citizenship": "citizenship",
    "permanentAddress": "permanent_address", "mailingAddress": "mailing_address",
    "homePhone": "home_phone", "mobileNumber": "mobile_number",
    "businessPhone": "business_phone", "email": "email", "profession": "profession",
    "monthlyIncome": "monthly_income", "proofOfIncome": "proof_of_income",
    "memberType": "member_type", "philHealthNumber": "philhealth_number",
    "preferredProvider": "preferred_provider", "amendmentFrom": "amendment_from",
    "amendmentTo": "amendment_to",
    "amendmentNameFrom": "amendment_name_from", "amendmentNameTo": "amendment_name_to",
    "amendmentBirthDateFrom": "amendment_birth_date_from", "amendmentBirthDateTo": "amendment_birth_date_to",
    "amendmentSexFrom": "amendment_sex_from", "amendmentSexTo": "amendment_sex_to",
    "amendmentCivilStatusFrom": "amendment_civil_status_from", "amendmentCivilStatusTo": "amendment_civil_status_to",
    "amendmentPersonalInfoFrom": "amendment_personal_info_from", "amendmentPersonalInfoTo": "amendment_personal_info_to",
}
AMENDMENT_FLAGS = {
    "amendmentChangeName": "amendment_change_name",
    "amendmentCorrectBirthDate": "amendment_correct_birth_date",
    "amendmentCorrectSex": "amendment_correct_sex",
    "amendmentChangeCivilStatus": "amendment_change_civil_status",
    "amendmentUpdatePersonalInfo": "amendment_update_personal_info",
}
AMENDMENT_FIELD_PAIRS = {
    "amendmentChangeName": ("amendmentNameFrom", "amendmentNameTo"),
    "amendmentCorrectBirthDate": ("amendmentBirthDateFrom", "amendmentBirthDateTo"),
    "amendmentCorrectSex": ("amendmentSexFrom", "amendmentSexTo"),
    "amendmentChangeCivilStatus": ("amendmentCivilStatusFrom", "amendmentCivilStatusTo"),
    "amendmentUpdatePersonalInfo": ("amendmentPersonalInfoFrom", "amendmentPersonalInfoTo"),
}
DEPENDENT_FIELDS = ("lastName", "firstName", "nameExtension", "middleName", "relationship", "dateOfBirth", "citizenship")
DEPENDENT_FLAGS = ("noMiddleName", "mononym", "withDisability")
REGISTRATION_PURPOSES = {"Registration", "Initial Registration"}
VALID_PURPOSES = REGISTRATION_PURPOSES | {"Updating / Amendment"}


def normalize_purpose(form):
    purpose = str(form.get("purpose") or "").strip()
    if purpose in REGISTRATION_PURPOSES:
        form["purpose"] = "Registration"
    elif purpose not in VALID_PURPOSES:
        raise ValueError("Piliin kung Registration o Updating / Amendment ang application.")
    return form


def form_to_columns(form):
    normalize_purpose(form)
    columns = {column: form.get(key) or None for key, column in FORM_COLUMNS.items()}
    columns["mailing_same_as_permanent"] = form.get("mailingSameAsPermanent") == "true"
    columns["mobile_same_as_profile"] = form.get("mobileSameAsProfile") == "true"
    columns.update({column: form.get(key) == "true" for key, column in AMENDMENT_FLAGS.items()})
    return columns


def dependent_rows_from_form(form, application_id):
    dependents = []
    indexes = sorted({int(match.group(1)) for key in form if (match := re.fullmatch(r"dependent(\d+)_.+", key))})
    if len(indexes) > 4 or (indexes and indexes[-1] >= 4):
        raise ValueError("Hanggang 4 na dependent entries lamang ang maaaring idagdag.")
    for index in indexes:
        dependent = {field: form.get(f"dependent{index}_{field}") or None for field in DEPENDENT_FIELDS}
        dependent.update({flag: form.get(f"dependent{index}_{flag}") == "true" for flag in DEPENDENT_FLAGS})
        if any(dependent.get(field) for field in DEPENDENT_FIELDS) or any(dependent[flag] for flag in DEPENDENT_FLAGS):
            dependents.append({
                "application_id": application_id,
                "dependent_number": index + 1,
                "last_name": dependent["lastName"], "first_name": dependent["firstName"],
                "name_extension": dependent["nameExtension"], "middle_name": dependent["middleName"],
                "relationship": dependent["relationship"], "date_of_birth": dependent["dateOfBirth"],
                "citizenship": dependent["citizenship"], "no_middle_name": dependent["noMiddleName"],
                "mononym": dependent["mononym"], "with_disability": dependent["withDisability"],
            })
    return dependents


def form_from_columns(row, dependents=()):
    form = {key: row.get(column) or "" for key, column in FORM_COLUMNS.items()}
    form["mailingSameAsPermanent"] = "true" if row.get("mailing_same_as_permanent") else ""
    form["mobileSameAsProfile"] = "true" if row.get("mobile_same_as_profile") else ""
    form.update({key: "true" if row.get(column) else "" for key, column in AMENDMENT_FLAGS.items()})
    for dependent in dependents:
        index = int(dependent["dependent_number"]) - 1
        for field in DEPENDENT_FIELDS:
            db_field = {"lastName":"last_name", "firstName":"first_name", "nameExtension":"name_extension", "middleName":"middle_name", "dateOfBirth":"date_of_birth"}.get(field, field)
            form[f"dependent{index}_{field}"] = dependent.get(db_field) or ""
        for flag, db_flag in (("noMiddleName", "no_middle_name"), ("mononym", "mononym"), ("withDisability", "with_disability")):
            form[f"dependent{index}_{flag}"] = "true" if dependent.get(db_flag) else ""
    return form


def requirement_check(profile, represented):
    missing, eligibility = senior_profile_requirements(
        profile, "Para sa mga taga-Pateros na edad 60 pataas ang tulong na ito sa PhilHealth enrollment.",
    )
    senior_id = str(profile.get("oscaIdNumber") or "").strip()
    civil_status = str(profile.get("civilStatus") or "").strip()
    civil_status = {"widowed": "Widow/er", "widow": "Widow/er", "widower": "Widow/er", "separated": "Legally Separated"}.get(civil_status.lower(), civil_status)
    sex = str(profile.get("gender") or "").strip().capitalize()
    labels = {
        "senior_id": "Senior Citizen ID",
        "government_id": DOCUMENTS["government_id"],
    }
    if represented:
        labels.update({key: DOCUMENTS[key] for key in ("authorization", "representative_id")})
    return {
        "missingProfile": missing,
        "needsSignature": False,
        "eligibilityMessage": eligibility,
        "formDefaults": {
            "firstName": profile.get("firstName") or "", "middleName": profile.get("middleName") or "",
            "lastName": profile.get("lastName") or "", "dateOfBirth": profile.get("dob") or "",
            "placeOfBirth": profile.get("placeOfBirth") or "",
            "sex": sex, "civilStatus": civil_status,
            "permanentAddress": profile.get("address") or "", "mobileNumber": profile.get("contact") or "",
        },
        "documents": [
            {"key": key, "label": label, "onFile": key == "senior_id" and bool(senior_id)}
            for key, label in labels.items()
        ],
    }, {"senior_id": senior_id} if senior_id else {}
