"""Populate the official two-page PhilHealth PMRF while preserving its artwork."""

from io import BytesIO
from datetime import datetime, timezone
from pathlib import Path
import re
import base64
import json
from zoneinfo import ZoneInfo

from pypdf import PdfReader, PdfWriter
from reportlab.lib.pagesizes import A4
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


TEMPLATE = Path(__file__).resolve().parent.parent / "assets" / "philhealth_pmrf_012020.pdf"


def _value(form, key):
    value = form.get(key, "")
    return str(value).strip() if value is not None else ""


def _upper(value):
    return str(value or "").strip().upper()


def _date_digits(value, separator="/"):
    value = str(value or "").strip()
    iso = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", value)
    if iso:
        return f"{iso.group(2)}{separator}{iso.group(3)}{separator}{iso.group(1)}"
    return value


def _fit_text(pdf, value, x, y, width, size=7.2, min_size=5.2, font="Helvetica"):
    value = _upper(value)
    if not value:
        return
    while size > min_size and pdf.stringWidth(value, font, size) > width:
        size -= 0.2
    pdf.setFont(font, max(size, min_size))
    pdf.drawString(x, y, value)


def _mark(pdf, x, y, selected):
    if selected:
        pdf.setFont("Helvetica-Bold", 8)
        pdf.drawString(x, y, "X")


def _draw_signature(pdf, value, x, y, width, height):
    """Render the saved senior profile signature (SVG strokes or data image)."""
    if not value:
        return
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError):
        parsed = None
    if isinstance(parsed, dict) and isinstance(parsed.get("strokes"), list):
        try:
            source_width = float(parsed.get("width") or 320)
            source_height = float(parsed.get("height") or 160)
        except (TypeError, ValueError):
            return
        if source_width <= 0 or source_height <= 0:
            return
        sx, sy = width / source_width, height / source_height
        for stroke in parsed["strokes"]:
            if not isinstance(stroke, dict) or not isinstance(stroke.get("d"), str):
                continue
            tokens = re.findall(r"[MLQ]|-?(?:\d+\.?\d*|\.\d+)", stroke["d"])
            path = pdf.beginPath()
            index = 0
            command = None
            current = None
            while index < len(tokens):
                token = tokens[index]
                if token in {"M", "L", "Q"}:
                    command = token
                    index += 1
                    continue
                try:
                    if command in {"M", "L"} and index + 1 < len(tokens):
                        point = (float(tokens[index]), float(tokens[index + 1]))
                        index += 2
                        target = (x + point[0] * sx, y + height - point[1] * sy)
                        if command == "M" or current is None:
                            path.moveTo(*target)
                        else:
                            path.lineTo(*target)
                        current = point
                    elif command == "Q" and index + 3 < len(tokens) and current is not None:
                        control = (float(tokens[index]), float(tokens[index + 1]))
                        end = (float(tokens[index + 2]), float(tokens[index + 3]))
                        index += 4
                        c1 = (current[0] + (2 / 3) * (control[0] - current[0]), current[1] + (2 / 3) * (control[1] - current[1]))
                        c2 = (end[0] + (2 / 3) * (control[0] - end[0]), end[1] + (2 / 3) * (control[1] - end[1]))
                        path.curveTo(x + c1[0] * sx, y + height - c1[1] * sy, x + c2[0] * sx, y + height - c2[1] * sy, x + end[0] * sx, y + height - end[1] * sy)
                        current = end
                    else:
                        return
                except (TypeError, ValueError, IndexError):
                    return
            color = stroke.get("color") or "#132018"
            try:
                pdf.setStrokeColor(HexColor(color))
            except ValueError:
                pdf.setStrokeColorRGB(0.08, 0.13, 0.1)
            try:
                raw_width = float(stroke.get("width") or 2.4)
            except (TypeError, ValueError):
                raw_width = 2.4
            stroke_width = max(0.75, min(raw_width * min(sx, sy), 3))
            pdf.setLineWidth(stroke_width)
            pdf.setLineCap(1)
            pdf.setLineJoin(1)
            pdf.drawPath(path, stroke=1, fill=0)
        return
    if isinstance(value, str) and value.startswith("data:image/"):
        try:
            payload = value.split(",", 1)[1]
            image = ImageReader(BytesIO(base64.b64decode(payload, validate=True)))
            pdf.drawImage(image, x, y, width=width, height=height, preserveAspectRatio=True, anchor="c", mask="auto")
        except (ValueError, IndexError):
            return


def _submitted_date(value):
    if not value:
        return ""
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(ZoneInfo("Asia/Manila")).strftime("%m/%d/%Y")
    except (ValueError, TypeError):
        return str(value)[:10]


def _draw_boxed_digits(pdf, value, x, y, width, count):
    digits = re.sub(r"\D", "", str(value or ""))[:count]
    for index, digit in enumerate(digits):
        center = x + width * (index + 0.5) / count
        pdf.setFont("Helvetica", 8)
        pdf.drawCentredString(center, y, digit)


def generate_pmrf_pdf(form, signature=None, submitted_at=None, applicant_name=None):
    output = BytesIO()
    pdf = canvas.Canvas(output, pagesize=A4, pageCompression=1)

    # Page 1: the template already contains the original PhilHealth mark and
    # all printed tables. These coordinates place values inside those cells.
    pin = re.sub(r"\D", "", _value(form, "philHealthNumber"))[:12]
    pin_x, pin_y, pin_w = 381.5, 765.0, 191.0
    for index, digit in enumerate(pin):
        center = pin_x + pin_w * (index + 0.5) / 12
        pdf.setFont("Helvetica", 9)
        pdf.drawCentredString(center, pin_y, digit)

    purpose = _value(form, "purpose")
    _mark(pdf, 356, 714, purpose == "Registration")
    _mark(pdf, 447, 714, purpose == "Updating / Amendment")
    _fit_text(pdf, form.get("preferredProvider"), 356, 687, 210, 7.2)

    # I. Personal details
    for key, x, width in (
        ("lastName", 86, 126), ("firstName", 218, 126),
        ("nameExtension", 348, 38), ("middleName", 390, 117),
    ):
        _fit_text(pdf, form.get(key), x, 630, width)
    _fit_text(pdf, form.get("motherMaidenName"), 87, 607, 420)
    _fit_text(pdf, form.get("spouse"), 87, 581, 470)

    dob = re.sub(r"\D", "", _date_digits(_value(form, "dateOfBirth")))[:8]
    dob_x = (28, 40, 64, 76, 100, 112, 124, 136)
    for x, digit in zip(dob_x, dob):
        pdf.setFont("Helvetica", 8)
        pdf.drawCentredString(x, 553, digit)
    _fit_text(pdf, form.get("placeOfBirth"), 164, 543, 205, 7.0)
    _draw_boxed_digits(pdf, form.get("philSysId"), 381, 543, 190, 12)
    _draw_boxed_digits(pdf, form.get("tin"), 381, 509, 145, 12)

    _mark(pdf, 21, 506, _value(form, "sex").lower() == "male")
    _mark(pdf, 21, 493, _value(form, "sex").lower() == "female")
    civil_checks = {
        "Single": (64, 508), "Married": (64, 496), "Legally Separated": (64, 484),
        "Annulled": (113, 508), "Widow/er": (113, 496),
    }
    for choice, (x, y) in civil_checks.items():
        _mark(pdf, x, y, _value(form, "civilStatus").lower() == choice.lower())
    for choice, (x, y) in {"Filipino": (179, 505), "Dual Citizen": (179, 490), "Foreign National": (265, 505)}.items():
        _mark(pdf, x, y, _value(form, "citizenship").lower() == choice.lower())

    # II. Address and contacts. Addresses are kept intact in the first address
    # cell because the digital PMRF stores each address as a single value.
    _fit_text(pdf, form.get("permanentAddress"), 20, 435, 365, 7.0, 5.2)
    _fit_text(pdf, form.get("mailingAddress") or (form.get("permanentAddress") if form.get("mailingSameAsPermanent") == "true" else ""), 20, 375, 365, 7.0, 5.2)
    _mark(pdf, 117, 391, form.get("mailingSameAsPermanent") == "true")
    for key, y in (("homePhone", 438), ("mobileNumber", 400), ("businessPhone", 372), ("email", 344)):
        # Email is kept in its supplied case; other entries follow the form's
        # uppercase instruction.
        value = _value(form, key)
        if key != "email":
            value = value.upper()
        if value:
            pdf.setFont("Helvetica", 7)
            pdf.drawString(405, y, value[:46])

    # III. Declaration of dependents. The original provides four rows.
    rows = []
    for key in form:
        match = re.fullmatch(r"dependent(\d+)_lastName", key)
        if match:
            rows.append(int(match.group(1)))
    rows = sorted(set(rows))
    dep_columns = {
        "lastName": (24, 96), "firstName": (124, 108), "nameExtension": (238, 44),
        "middleName": (286, 82), "relationship": (375, 37), "dateOfBirth": (416, 40),
        "citizenship": (462, 35),
    }
    row_ys = (276, 255, 234, 213)
    for row_num, index in enumerate(rows[:4]):
        y = row_ys[row_num]
        for key, (x, width) in dep_columns.items():
            value = _value(form, f"dependent{index}_{key}")
            if key == "dateOfBirth":
                value = _date_digits(value, "-")
            _fit_text(pdf, value, x, y, width, 6.8, 5.0)
        for flag, x in (("noMiddleName", 503), ("mononym", 522), ("withDisability", 552)):
            _mark(pdf, x, y, form.get(f"dependent{index}_{flag}") == "true")

    # IV. Member type: only check choices that are explicitly stored in the
    # application; the original form includes extra subtypes the digital form
    # does not collect.
    selected = _value(form, "memberType").lower()
    direct_checks = {
        "Employed Private": (22, 170.9), "Employed Government": (22, 159.1),
        "Professional Practitioner": (22, 145.5), "Self-Earning Individual": (22, 133.5),
        "Kasambahay": (165, 170.7), "Family Driver": (300, 170.7),
        "Migrant Worker": (165, 158.3), "Land-Based": (178, 146.5),
        "Sea-Based": (300, 146.5), "Lifetime Member": (165, 134.3),
        "Filipino with Dual Citizenship / Living Abroad": (165, 122.0),
        "Foreign National": (165, 108.4),
    }
    for choice, (x, y) in direct_checks.items():
        is_selected = selected == choice.lower()
        if choice == "Migrant Worker" and selected in {"land-based", "sea-based"}:
            is_selected = True
        _mark(pdf, x, y, is_selected)
    indirect_checks = {
        "Listahanan": (383, 165.4), "4Ps/MCCT": (383, 152.3), "Senior Citizen": (383, 138.7),
        "PAMANA": (383, 124.7), "KIA/KIPO": (383, 111.9),
        "Bangsamoro/Normalization": (383, 97.2), "LGU-sponsored": (460, 165.2),
        "NGA-sponsored": (460, 152.1), "Private-sponsored": (460, 138.9),
        "Person with Disability": (460, 124.7),
    }
    if selected == "indirect contributor":
        _fit_text(pdf, "INDIRECT CONTRIBUTOR SELECTED; SUBTYPE NOT PROVIDED", 393, 178, 173, 5.3, 4.7)
    for choice, (x, y) in indirect_checks.items():
        _mark(pdf, x, y, selected == choice.lower())
    _fit_text(pdf, form.get("profession"), 21, 43, 153, 7.0, 5.2)
    _fit_text(pdf, form.get("monthlyIncome"), 179, 43, 105, 7.0, 5.2)
    _fit_text(pdf, form.get("proofOfIncome"), 289, 43, 102, 7.0, 5.2)
    pdf.showPage()

    # V. Updating/amendment (page 2). Reuse the senior profile signature and
    # submission timestamp; leave PhilHealth staff-only fields blank.
    amendment_rows = (
        ("amendmentChangeName", "amendmentNameFrom", "amendmentNameTo", 776),
        ("amendmentCorrectBirthDate", "amendmentBirthDateFrom", "amendmentBirthDateTo", 751),
        ("amendmentCorrectSex", "amendmentSexFrom", "amendmentSexTo", 728),
        ("amendmentChangeCivilStatus", "amendmentCivilStatusFrom", "amendmentCivilStatusTo", 704),
        ("amendmentUpdatePersonalInfo", "amendmentPersonalInfoFrom", "amendmentPersonalInfoTo", 684),
    )
    for flag, from_key, to_key, y in amendment_rows:
        _mark(pdf, 23, y, form.get(flag) == "true")
        _fit_text(pdf, form.get(from_key), 254, y, 174, 7.0, 5.0)
        _fit_text(pdf, form.get(to_key), 440, y, 138, 7.0, 5.0)
    full_name = " ".join(filter(None, (
        _value(form, "firstName"), _value(form, "middleName"),
        _value(form, "lastName"), _value(form, "nameExtension"),
    ))) or str(applicant_name or "")
    _draw_signature(pdf, signature, 38, 507, 150, 18)
    _fit_text(pdf, full_name, 38, 498, 176, 6.4, 5.2)
    _fit_text(pdf, _submitted_date(submitted_at), 228, 496, 68, 7.0, 5.5)
    pdf.save()
    output.seek(0)

    base = PdfReader(str(TEMPLATE))
    overlay = PdfReader(output)
    writer = PdfWriter()
    for index, page in enumerate(base.pages):
        page.merge_page(overlay.pages[index])
        writer.add_page(page)

    # The PMRF says to use an additional form when needed. Preserve dependents
    # beyond the four printed rows on a continuation sheet instead of dropping
    # them from the export.
    extra_rows = rows[4:]
    if extra_rows:
        extra_buffer = BytesIO()
        extra = canvas.Canvas(extra_buffer, pagesize=A4)
        extra.setFont("Helvetica-Bold", 12)
        extra.drawString(28, 805, "PMRF - DECLARATION OF DEPENDENTS (CONTINUATION)")
        extra.setFont("Helvetica", 8)
        extra.drawString(28, 789, f"Member: {_upper(form.get('firstName'))} {_upper(form.get('lastName'))}")
        x_positions = [25, 100, 195, 250, 320, 375, 435, 490, 520, 550]
        headers = ["LAST NAME", "FIRST NAME", "EXT.", "MIDDLE NAME", "RELATIONSHIP", "DATE OF BIRTH", "CITIZENSHIP", "NO MI", "MONONYM", "PWD"]
        widths = [75, 95, 55, 70, 55, 60, 55, 30, 30, 25]
        y = 754
        for x, width, label in zip(x_positions, widths, headers):
            _fit_text(extra, label, x, y, width - 3, 6.0, 4.5, "Helvetica-Bold")
        extra.setStrokeColorRGB(0.2, 0.2, 0.2)
        extra.line(24, 746, 570, 746)
        y = 728
        for index in extra_rows:
            for key, (x, width) in dep_columns.items():
                value = _value(form, f"dependent{index}_{key}")
                if key == "dateOfBirth":
                    value = _date_digits(value, "-")
                _fit_text(extra, value, x, y, width, 6.8, 5.0)
            extra.line(24, y - 6, 570, y - 6)
            y -= 24
            if y < 35:
                extra.showPage()
                y = 800
        extra.save()
        extra_buffer.seek(0)
        for page in PdfReader(extra_buffer).pages:
            writer.add_page(page)

    result = BytesIO()
    writer.write(result)
    return result.getvalue()
