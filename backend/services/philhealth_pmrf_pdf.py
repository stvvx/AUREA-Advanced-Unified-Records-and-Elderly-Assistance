"""Populate the official two-page PhilHealth PMRF while preserving its artwork."""

from io import BytesIO
from datetime import datetime, timezone
from pathlib import Path
import re
import base64
import json
from zoneinfo import ZoneInfo

from PIL import Image, ImageOps
from pypdf import PdfReader, PdfWriter
from reportlab.graphics import renderPDF
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.lib.pagesizes import A4
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen import canvas

from services.senior_ids import format_senior_id


ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets"
TEMPLATE = ASSETS_DIR / "philhealth_pmrf_012020.pdf"
PATEROS_SEAL_PATH = ASSETS_DIR / "pateros_seal.png"
OSCA_CHAIR_SIG_PATH = ASSETS_DIR / "osca_chair_signature.png"
MAYOR_SIG_PATH = ASSETS_DIR / "mayor_signature.png"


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


def _mark_checkbox(pdf, bounds, selected):
    """Center an X in a template checkbox using its top-origin PDF bounds."""
    if not selected:
        return
    left, top, right, bottom = bounds
    font, size = "Helvetica-Bold", 8
    text_width = pdfmetrics.stringWidth("X", font, size)
    ascent, descent = pdfmetrics.getAscentDescent(font, size)
    center_x = (left + right) / 2
    center_y = A4[1] - ((top + bottom) / 2)
    baseline_y = center_y - ((ascent + descent) / 2)
    pdf.setFont(font, size)
    pdf.drawString(center_x - text_width / 2, baseline_y, "X")


_PERSONAL_CHECKBOXES = {
    "male": (21.4, 327.1, 29.2, 336.1),
    "female": (21.4, 339.9, 29.2, 348.9),
    "single": (66.6, 325.0, 74.4, 334.1),
    "married": (66.8, 336.1, 74.7, 345.2),
    "legally separated": (66.6, 347.8, 74.5, 356.9),
    "annulled": (113.8, 325.0, 121.7, 334.1),
    "widow/er": (113.8, 336.2, 121.7, 345.3),
    "filipino": (178.5, 327.1, 186.4, 337.4),
    "dual citizen": (178.5, 342.3, 186.4, 352.6),
    "foreign national": (265.5, 326.8, 273.4, 337.2),
}


def _draw_tin_digits(pdf, value, y):
    """Fit the nine printed TIN boxes and show an optional branch suffix beside them."""
    digits = re.sub(r"\D", "", str(value or ""))[:12]
    # The printed PMRF has three groups of three TIN boxes.
    centers = (388.5, 403.5, 418.5, 437.75, 452.5, 467.5, 486.5, 501.5, 516.5)
    for center, digit in zip(centers, digits[:9]):
        pdf.setFont("Helvetica", 8)
        pdf.drawCentredString(center, y, digit)
    if len(digits) > 9:
        pdf.setFont("Helvetica", 7)
        pdf.drawString(530, y, f"-{digits[9:12]}")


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


_REQUIREMENT_LABELS = {
    "senior_id": "Senior Citizen ID",
    "government_id": "Valid Government ID",
    "authorization": "Authorization Letter",
    "representative_id": "Representative's Valid ID",
}


def _fit_text_mixed(pdf, value, x, y, width, size=9.8, min_size=6.5, font="Helvetica"):
    value = str(value or "").strip()
    if not value:
        return
    while size > min_size and pdf.stringWidth(value, font, size) > width:
        size -= 0.2
    pdf.setFont(font, max(size, min_size))
    pdf.drawString(x, y, value)


def _format_dob_long(dob):
    value = str(dob or "").strip()
    if not value:
        return "N/A"
    months = (
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
    )
    slash = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", value)
    if slash:
        month_idx = int(slash.group(1)) - 1
        day = int(slash.group(2))
        if 0 <= month_idx < 12:
            return f"{months[month_idx]} {day}, {slash.group(3)}"
    iso = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", value)
    if iso:
        month_idx = int(iso.group(2)) - 1
        day = int(iso.group(3))
        if 0 <= month_idx < 12:
            return f"{months[month_idx]} {day}, {iso.group(1)}"
    return value


def _format_issue_date(created_at):
    if not created_at:
        return "N/A"
    try:
        parsed = datetime.fromisoformat(str(created_at).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(ZoneInfo("Asia/Manila")).strftime("%m-%d-%Y")
    except (ValueError, TypeError):
        return str(created_at)[:10]


def _image_reader_rgba(path, fade_alpha=1.0, strip_white=False):
    if not path.exists():
        return None
    try:
        with Image.open(path) as img:
            rgba = img.convert("RGBA")
            if strip_white:
                pixels = [
                    (r, g, b, 0) if (r > 238 and g > 238 and b > 238) else (r, g, b, a)
                    for (r, g, b, a) in rgba.getdata()
                ]
                rgba.putdata(pixels)
            if fade_alpha < 1.0:
                r_ch, g_ch, b_ch, a_ch = rgba.split()
                a_ch = a_ch.point(lambda p: int(p * fade_alpha))
                rgba = Image.merge("RGBA", (r_ch, g_ch, b_ch, a_ch))
            buf = BytesIO()
            rgba.save(buf, format="PNG")
            buf.seek(0)
            return ImageReader(buf)
    except Exception:
        return None


def _cover_photo_reader(photo_bytes, target_w, target_h):
    if not photo_bytes:
        return None
    try:
        with Image.open(BytesIO(photo_bytes)) as img:
            rgb = ImageOps.exif_transpose(img).convert("RGB")
            fitted = ImageOps.fit(rgb, (int(target_w * 3), int(target_h * 3)), method=Image.Resampling.LANCZOS)
            buf = BytesIO()
            fitted.save(buf, format="JPEG", quality=92)
            buf.seek(0)
            return ImageReader(buf)
    except Exception:
        return None


def _draw_polygon(pdf, points, fill_hex, alpha=1.0):
    pdf.saveState()
    pdf.setFillColor(HexColor(fill_hex))
    pdf.setFillAlpha(alpha)
    path = pdf.beginPath()
    path.moveTo(*points[0])
    for pt in points[1:]:
        path.lineTo(*pt)
    path.close()
    pdf.drawPath(path, stroke=0, fill=1)
    pdf.restoreState()


def _draw_stamp_badge(pdf, x, y, width, height):
    """Draw the PATEROS SENIOR CITIZEN postage stamp badge on the front card."""
    pdf.saveState()
    pdf.setFillColorRGB(1, 1, 1)
    pdf.setStrokeColor(HexColor("#991B1B"))
    pdf.setLineWidth(0.9)
    pdf.roundRect(x, y, width, height, 2, fill=1, stroke=1)

    top_h = 8.5
    pdf.setFillColor(HexColor("#1E3A8A"))
    pdf.rect(x, y + height - top_h, width, top_h, fill=1, stroke=0)
    pdf.setFillColorRGB(1, 1, 1)
    pdf.setFont("Helvetica-Bold", 5.3)
    pdf.drawCentredString(x + width / 2, y + height - 6.3, "PATEROS")

    body_h = height - top_h
    strip_w = 7.0
    for strip_x, letters in ((x, "SENIOR"), (x + width - strip_w, "CITIZEN")):
        pdf.setFillColor(HexColor("#B91C1C"))
        pdf.rect(strip_x, y, strip_w, body_h, fill=1, stroke=0)
        pdf.setFillColorRGB(1, 1, 1)
        pdf.setFont("Helvetica-Bold", 4.0)
        step = body_h / (len(letters) + 0.6)
        for idx, ch in enumerate(letters):
            cy = y + body_h - (idx + 0.85) * step
            pdf.drawCentredString(strip_x + strip_w / 2, cy, ch)

    # Center senior-citizens SVG vector art (viewBox 0 0 40 42)
    art_x = x + strip_w + 1.5
    art_y = y + 1.5
    art_w = width - 2 * strip_w - 3.0
    art_h = body_h - 3.0
    sx, sy = art_w / 40.0, art_h / 42.0

    def pt(vx, vy):
        return (art_x + vx * sx, art_y + art_h - vy * sy)

    # Bodies/shoulders
    for verts, hex_c in (
        ([(6, 38), (9, 31), (14, 29), (19, 31), (22, 38)], "#5D6D7E"),
        ([(18, 38), (21, 31), (26, 29), (31, 31), (34, 38)], "#99A3A4"),
    ):
        _draw_polygon(pdf, [pt(*v) for v in verts], hex_c, 1.0)

    # Grandmother hair bun
    pdf.setFillColor(HexColor("#666666"))
    bun_x, bun_y = pt(26, 8)
    pdf.circle(bun_x, bun_y, 3.5 * min(sx, sy), stroke=0, fill=1)

    # Heads
    for cx_v, cy_v in ((14, 18), (26, 18)):
        hx, hy = pt(cx_v, cy_v)
        pdf.setFillColor(HexColor("#FADBD8"))
        pdf.setStrokeColor(HexColor("#333333"))
        pdf.setLineWidth(0.7)
        pdf.circle(hx, hy, 8.5 * min(sx, sy), stroke=1, fill=1)

    # Glasses
    pdf.setStrokeColor(HexColor("#222222"))
    pdf.setLineWidth(0.75)
    for gx_v, gy_v in ((12, 17), (17, 17), (23, 17), (29, 17)):
        gx, gy = pt(gx_v, gy_v)
        pdf.circle(gx, gy, 3.2 * min(sx, sy), stroke=1, fill=0)
    pdf.line(*pt(14, 17), *pt(15, 17))
    pdf.line(*pt(25, 17), *pt(27, 17))
    pdf.restoreState()


def _draw_digital_id_cards(pdf, page_width, page_height, applicant, form, document, signature, submitted_at):
    """Draw Front and Back Official Pateros Digital ID matching digital-id.tsx."""
    first = str(applicant.get("firstName") or form.get("firstName") or "").strip()
    middle = str(applicant.get("middleName") or form.get("middleName") or "").strip()
    last = str(applicant.get("lastName") or form.get("lastName") or "").strip()
    middle_initial = f"{middle[0].upper()}." if middle else ""
    full_name = " ".join(filter(None, (first, middle_initial, last))).upper() or "SENIOR CITIZEN"

    raw_address = str(
        applicant.get("address") or form.get("permanentAddress") or "Pateros, Metro Manila"
    ).strip()
    addr_parts = [p.strip() for p in raw_address.split(",") if p.strip()]
    addr_line_1 = ", ".join(addr_parts[:-1]) if len(addr_parts) > 1 else raw_address
    addr_line_2 = addr_parts[-1] if len(addr_parts) > 1 else ""

    dob_display = _format_dob_long(applicant.get("dob") or form.get("dateOfBirth"))
    raw_gender = str(applicant.get("gender") or form.get("sex") or "").strip()
    gender_display = raw_gender.capitalize() if raw_gender else "N/A"
    osca_id = (
        format_senior_id({
            "id": applicant.get("id"),
            "address": raw_address,
            "osca_id_number": applicant.get("oscaIdNumber") or document.get("onFile"),
        })
        or str(document.get("onFile") or "On file")
    )
    issue_date = _format_issue_date(applicant.get("createdAt") or submitted_at)

    card_w = 440.0
    card_h = card_w * 53.98 / 85.6  # ~277.45pt
    card_x = (page_width - card_w) / 2
    front_y = page_height - 70 - 45 - card_h
    back_y = front_y - 26 - card_h

    seal_reader = _image_reader_rgba(PATEROS_SEAL_PATH)
    faded_seal_reader = _image_reader_rgba(PATEROS_SEAL_PATH, fade_alpha=0.07)
    chair_sig_reader = _image_reader_rgba(OSCA_CHAIR_SIG_PATH, strip_white=True)
    mayor_sig_reader = _image_reader_rgba(MAYOR_SIG_PATH, strip_white=True)

    # ── FRONT CARD ──
    pdf.saveState()
    clip = pdf.beginPath()
    clip.roundRect(card_x, front_y, card_w, card_h, 12)
    pdf.clipPath(clip, stroke=0, fill=0)

    # Background
    pdf.setFillColorRGB(1, 1, 1)
    pdf.rect(card_x, front_y, card_w, card_h, fill=1, stroke=0)

    # Geometric Corner Watermarks
    # Top-right (120x90 -> 142x106)
    w_tr, h_tr = 142.0, 106.0
    ox_tr, oy_tr = card_x + card_w - w_tr, front_y + card_h
    for verts, col, a in (
        ([(50, 0), (120, 0), (120, 70)], "#2E7D32", 0.85),
        ([(80, 0), (120, 0), (120, 40)], "#1B5E20", 0.90),
        ([(100, 20), (120, 40), (120, 80)], "#F9A825", 0.85),
        ([(60, 0), (120, 60), (120, 75)], "#E65100", 0.35),
    ):
        _draw_polygon(pdf, [(ox_tr + vx * w_tr / 120, oy_tr - vy * h_tr / 90) for vx, vy in verts], col, a)

    # Bottom-left (100x90 -> 118x106)
    w_bl, h_bl = 118.0, 106.0
    ox_bl, oy_bl = card_x, front_y + h_bl
    for verts, col, a in (
        ([(0, 30), (0, 90), (80, 90)], "#2E7D32", 0.85),
        ([(0, 55), (0, 90), (45, 90)], "#1B5E20", 0.90),
    ):
        _draw_polygon(pdf, [(ox_bl + vx * w_bl / 100, oy_bl - vy * h_bl / 90) for vx, vy in verts], col, a)
    for r_val, col, lw in ((65, "#4CAF50", 2.4), (45, "#81C784", 2.0)):
        pdf.saveState()
        pdf.setStrokeColor(HexColor(col))
        pdf.setStrokeAlpha(0.4)
        pdf.setLineWidth(lw)
        pdf.circle(ox_bl, front_y, r_val * w_bl / 100, stroke=1, fill=0)
        pdf.restoreState()

    # Bottom-right (110x85 -> 130x100)
    w_br, h_br = 130.0, 100.0
    ox_br, oy_br = card_x + card_w - w_br, front_y + h_br
    for verts, col, a in (
        ([(40, 85), (110, 85), (110, 15)], "#F57F17", 0.85),
        ([(65, 85), (110, 85), (110, 40)], "#F9A825", 0.90),
        ([(85, 85), (110, 85), (110, 60)], "#FFE082", 0.80),
    ):
        _draw_polygon(pdf, [(ox_br + vx * w_br / 110, oy_br - vy * h_br / 85) for vx, vy in verts], col, a)

    # Bottom Green Disclaimer Strip
    strip_h = 16.0
    pdf.setFillColor(HexColor("#1E6F3D"))
    pdf.rect(card_x, front_y, card_w, strip_h, fill=1, stroke=0)
    pdf.setFillColorRGB(1, 1, 1)
    pdf.setFont("Helvetica-Bold", 7.4)
    pdf.drawCentredString(
        card_x + card_w / 2,
        front_y + 5.2,
        "THIS CARD IS NON-TRANSFERABLE AND VALID ANYWHERE IN THE PHILIPPINES.",
    )
    pdf.restoreState()

    # Outer Border
    pdf.saveState()
    pdf.setStrokeColor(HexColor("#D1D5DB"))
    pdf.setLineWidth(1)
    pdf.roundRect(card_x, front_y, card_w, card_h, 12, stroke=1, fill=0)
    pdf.restoreState()

    # Header Row
    hdr_top = front_y + card_h - 10
    if seal_reader is not None:
        pdf.drawImage(seal_reader, card_x + 12, hdr_top - 43, width=43, height=43, preserveAspectRatio=True, mask="auto")
    pdf.setFillColor(HexColor("#1A202C"))
    pdf.setFont("Times-Bold", 11.5)
    pdf.drawCentredString(card_x + card_w / 2, hdr_top - 12, "Republic of the Philippines")
    pdf.setFillColor(HexColor("#2D3748"))
    pdf.setFont("Times-Roman", 11)
    pdf.drawCentredString(card_x + card_w / 2, hdr_top - 24, "Municipality of Pateros")
    pdf.setFillColor(HexColor("#0F172A"))
    pdf.setFont("Helvetica-Bold", 10)
    pdf.drawCentredString(card_x + card_w / 2, hdr_top - 36, "OFFICE OF THE SENIOR CITIZENS AFFAIRS")
    _draw_stamp_badge(pdf, card_x + card_w - 12 - 46, hdr_top - 45, 46, 45)

    # Middle Row: Photo + Details + QR
    photo_x, photo_y, photo_w, photo_h = card_x + 12, front_y + 72, 78, 93
    pdf.saveState()
    pdf.setFillColor(HexColor("#F1F5F9"))
    pdf.setStrokeColor(HexColor("#0F172A"))
    pdf.setLineWidth(1.5)
    pdf.roundRect(photo_x, photo_y, photo_w, photo_h, 2, fill=1, stroke=1)
    photo_reader = _cover_photo_reader(applicant.get("avatarBytes"), photo_w, photo_h)
    if photo_reader is not None:
        pdf.drawImage(photo_reader, photo_x + 1, photo_y + 1, width=photo_w - 2, height=photo_h - 2)
    else:
        pdf.setFillColor(HexColor("#E2E8F0"))
        pdf.rect(photo_x + 1, photo_y + 1, photo_w - 2, photo_h - 2, fill=1, stroke=0)
        pdf.setFillColor(HexColor("#8A9BA8"))
        pdf.circle(photo_x + photo_w / 2, photo_y + photo_h * 0.62, 14, fill=1, stroke=0)
        pdf.ellipse(photo_x + 16, photo_y + 10, photo_x + photo_w - 16, photo_y + 42, fill=1, stroke=0)
    pdf.restoreState()

    # Details Column
    det_x = photo_x + photo_w + 11
    det_w = 228.0
    _fit_text(pdf, full_name, det_x, photo_y + photo_h - 19, det_w, size=14.0, min_size=10.0, font="Helvetica-Bold")
    pdf.setFillColor(HexColor("#1E293B"))
    _fit_text_mixed(pdf, addr_line_1, det_x, photo_y + photo_h - 36, det_w, size=10.0, min_size=7.0, font="Helvetica-Bold")
    meta_y = photo_y + photo_h - 51
    if addr_line_2:
        _fit_text_mixed(pdf, addr_line_2, det_x, meta_y, det_w, size=10.0, min_size=7.0, font="Helvetica-Bold")
        meta_y -= 15
    pdf.setFont("Helvetica", 9.4)
    pdf.setFillColor(HexColor("#1E293B"))
    dob_prefix = "Date of Birth: "
    pdf.drawString(det_x, meta_y, dob_prefix)
    prefix_w = pdf.stringWidth(dob_prefix, "Helvetica", 9.4)
    pdf.setFillColor(HexColor("#0F172A"))
    _fit_text_mixed(pdf, dob_display, det_x + prefix_w, meta_y, det_w - prefix_w, size=9.4, min_size=7.5, font="Helvetica-Bold")
    pdf.setFillColor(HexColor("#1E293B"))
    pdf.setFont("Helvetica", 9.4)
    pdf.drawString(det_x, meta_y - 14, gender_display)

    # Front QR Code + QR SECURE badge
    qr_box_size = 58.0
    qr_box_x = card_x + card_w - 12 - qr_box_size
    qr_box_y = photo_y + (photo_h - qr_box_size) / 2 + 6
    pdf.saveState()
    pdf.setFillColorRGB(1, 1, 1)
    pdf.setStrokeColor(HexColor("#CBD5E1"))
    pdf.setLineWidth(1)
    pdf.roundRect(qr_box_x, qr_box_y, qr_box_size, qr_box_size, 5, fill=1, stroke=1)
    qr_payload = "\n".join([
        "PATEROS SENIOR CITIZEN ID",
        "ID STATUS: VALID",
        f"ID No.: {osca_id}",
        f"Name: {full_name}",
        f"Date of birth: {dob_display}",
        f"Sex: {gender_display}",
        f"Address: {raw_address}",
        f"Date issued: {issue_date}",
        "Issuer: OSCA, Municipality of Pateros",
    ])
    qr_widget = qr.QrCodeWidget(qr_payload, barFillColor=HexColor("#0D3820"), barLevel="H")
    bounds = qr_widget.getBounds()
    qw = bounds[2] - bounds[0]
    qh = bounds[3] - bounds[1]
    inner_qr = qr_box_size - 8
    drawing = Drawing(inner_qr, inner_qr, transform=[inner_qr / qw, 0, 0, inner_qr / qh, 0, 0])
    drawing.add(qr_widget)
    renderPDF.draw(drawing, pdf, qr_box_x + 4, qr_box_y + 4)
    if seal_reader is not None:
        logo_box = 12.0
        lx = qr_box_x + (qr_box_size - logo_box) / 2
        ly = qr_box_y + (qr_box_size - logo_box) / 2
        pdf.setFillColorRGB(1, 1, 1)
        pdf.roundRect(lx, ly, logo_box, logo_box, 1.5, fill=1, stroke=0)
        pdf.drawImage(seal_reader, lx + 1, ly + 1, width=logo_box - 2, height=logo_box - 2, preserveAspectRatio=True, mask="auto")

    # QR SECURE pill
    pill_w, pill_h = 50.0, 10.5
    pill_x = qr_box_x + (qr_box_size - pill_w) / 2
    pill_y = qr_box_y - 13.5
    pdf.setFillColor(HexColor("#1E6F3D"))
    pdf.roundRect(pill_x, pill_y, pill_w, pill_h, pill_h / 2, fill=1, stroke=0)
    pdf.setFillColorRGB(1, 1, 1)
    pdf.setFont("Helvetica-Bold", 5.5)
    pdf.drawCentredString(pill_x + pill_w / 2 + 3, pill_y + 3.3, "QR SECURE")
    # Mini shield mark inside pill
    sh_x, sh_y = pill_x + 6, pill_y + 2.5
    _draw_polygon(pdf, [(sh_x, sh_y + 5.5), (sh_x + 2.5, sh_y + 6.5), (sh_x + 5, sh_y + 5.5), (sh_x + 4.5, sh_y + 2), (sh_x + 2.5, sh_y), (sh_x + 0.5, sh_y + 2)], "#FFFFFF", 1.0)
    pdf.restoreState()

    # Bottom Metadata Row: NO., Date Issued & Signature
    bot_y = front_y + strip_h + 7
    pdf.setFillColor(HexColor("#145A32"))
    pdf.setFont("Helvetica-Bold", 11.5)
    no_prefix = "NO. "
    pdf.drawString(card_x + 14, bot_y + 13, no_prefix)
    no_w = pdf.stringWidth(no_prefix, "Helvetica-Bold", 11.5)
    pdf.setFillColor(HexColor("#0F172A"))
    pdf.setFont("Helvetica-Bold", 12.5)
    pdf.drawString(card_x + 14 + no_w, bot_y + 13, osca_id)

    pdf.setFillColor(HexColor("#145A32"))
    pdf.setFont("Helvetica-Bold", 8.8)
    iss_prefix = "Date Issued: "
    pdf.drawString(card_x + 14, bot_y + 2, iss_prefix)
    iss_w = pdf.stringWidth(iss_prefix, "Helvetica-Bold", 8.8)
    pdf.setFillColor(HexColor("#0F172A"))
    pdf.setFont("Helvetica-Bold", 8.8)
    pdf.drawString(card_x + 14 + iss_w, bot_y + 2, issue_date)

    sig_line_w = 132.0
    sig_x = card_x + card_w - 14 - sig_line_w
    _draw_signature(pdf, signature, sig_x + 6, bot_y + 10, sig_line_w - 12, 22)
    pdf.saveState()
    pdf.setStrokeColor(HexColor("#0F172A"))
    pdf.setLineWidth(1.2)
    pdf.line(sig_x, bot_y + 9, sig_x + sig_line_w, bot_y + 9)
    pdf.setFillColor(HexColor("#0F172A"))
    pdf.setFont("Helvetica-Bold", 7.0)
    pdf.drawCentredString(sig_x + sig_line_w / 2, bot_y + 1, "SIGNATURE/THUMBMARK")
    pdf.restoreState()

    # ── BACK CARD ──
    pdf.saveState()
    pdf.setFillColor(HexColor("#FAFCF8"))
    pdf.setStrokeColor(HexColor("#D1D5DB"))
    pdf.setLineWidth(1)
    pdf.roundRect(card_x, back_y, card_w, card_h, 12, fill=1, stroke=1)
    if faded_seal_reader is not None:
        wm_size = 165.0
        pdf.drawImage(
            faded_seal_reader,
            card_x + (card_w - wm_size) / 2,
            back_y + (card_h - wm_size) / 2,
            width=wm_size,
            height=wm_size,
            preserveAspectRatio=True,
            mask="auto",
        )
    pdf.restoreState()

    pdf.saveState()
    pdf.setFillColor(HexColor("#0F172A"))
    pdf.setFont("Helvetica-Bold", 10.0)
    pdf.drawCentredString(card_x + card_w / 2, back_y + card_h - 21, "BENEFITS AND PRIVILEGES UNDER REPUBLIC ACT NO. 9257")

    benefits = (
        "*Free medical and dental, diagnosis and laboratory services in all government facilities.",
        "*20% discount in purchase of branded/unbranded generic medicines",
        "*20% discount in hotels, restaurants, recreation centers, etc.",
        "*20% discount in theaters, cinema houses and concert halls, etc.",
        "*20% discount on medical and dental services, diagnostic and laboratory fees in private facilities.",
        "*20% discount in fare for domestic air, sea travel and public land transportation.",
    )
    by = back_y + card_h - 41
    for item in benefits:
        _fit_text_mixed(pdf, item, card_x + 14, by, card_w - 28, size=8.1, min_size=6.5, font="Helvetica-Bold")
        by -= 13.0

    # Legal notice
    pdf.setFont("Helvetica-Bold", 8.0)
    pdf.drawCentredString(card_x + card_w / 2, back_y + 98, "Only for the exclusive use of Senior Citizens;")
    pdf.setFont("Helvetica", 7.8)
    pdf.drawCentredString(card_x + card_w / 2, back_y + 87, "abuse of privileges is punishable by law")
    pdf.setFont("Helvetica-Bold", 8.0)
    pdf.drawCentredString(card_x + card_w / 2, back_y + 76, "Persons and Corporations violating RA 9257 shall be penalized")

    # Bottom Signatories
    left_cx = card_x + 76
    right_cx = card_x + card_w - 72
    if chair_sig_reader is not None:
        pdf.drawImage(chair_sig_reader, left_cx - 56, back_y + 30, width=112, height=29, preserveAspectRatio=True, mask="auto")
    if mayor_sig_reader is not None:
        pdf.drawImage(mayor_sig_reader, right_cx - 40, back_y + 27, width=80, height=38, preserveAspectRatio=True, mask="auto")
    pdf.setFont("Helvetica-Bold", 8.5)
    pdf.drawCentredString(left_cx, back_y + 20, "NORA R. MACINAS")
    pdf.drawCentredString(right_cx, back_y + 20, "GERALD S. GERMAN")
    pdf.setFont("Helvetica-Bold", 7.2)
    pdf.drawCentredString(left_cx, back_y + 10, "OSCA-CHAIRMAN")
    pdf.drawCentredString(right_cx, back_y + 10, "MAYOR")
    pdf.restoreState()


def _draw_requirement_pages(writer, attachments, applicant, form, signature=None, submitted_at=None):
    """Append one A4 sheet per submitted PhilHealth requirement."""
    if not isinstance(attachments, dict):
        return
    if not any(isinstance(attachments.get(key), dict) for key in _REQUIREMENT_LABELS):
        return

    pages = BytesIO()
    pdf = canvas.Canvas(pages, pagesize=A4, pageCompression=1)
    page_width, page_height = A4
    for key, label in _REQUIREMENT_LABELS.items():
        document = attachments.get(key)
        if not isinstance(document, dict):
            continue

        pdf.setStrokeColor(HexColor("#173d2d"))
        pdf.setLineWidth(1)
        pdf.rect(28, 28, page_width - 56, page_height - 56)
        pdf.setFillColor(HexColor("#173d2d"))
        pdf.rect(28, page_height - 63, page_width - 56, 24, fill=1, stroke=0)
        pdf.setFillColorRGB(1, 1, 1)
        pdf.setFont("Helvetica-Bold", 11)
        pdf.drawString(38, page_height - 55, f"SUBMITTED REQUIREMENT - {label.upper()}")

        encoded = document.get("jpeg")
        if isinstance(encoded, str):
            try:
                image_bytes = base64.b64decode(encoded, validate=True)
                if len(image_bytes) <= 1_048_576 and image_bytes.startswith(b"\xff\xd8\xff"):
                    image = ImageReader(BytesIO(image_bytes))
                    image_width, image_height = image.getSize()
                    max_width, max_height = page_width - 100, page_height - 150
                    scale = min(max_width / image_width, max_height / image_height)
                    draw_width, draw_height = image_width * scale, image_height * scale
                    pdf.drawImage(
                        image, (page_width - draw_width) / 2,
                        (page_height - draw_height) / 2 - 8,
                        width=draw_width, height=draw_height, preserveAspectRatio=True,
                    )
                else:
                    raise ValueError("Invalid or oversized requirement image")
            except Exception:
                # Keep a printable, labeled page if an old attachment cannot
                # be decoded, rather than failing the PMRF export entirely.
                pdf.setFillColor(HexColor("#687a70"))
                pdf.setFont("Helvetica-Oblique", 11)
                pdf.drawCentredString(page_width / 2, page_height / 2, "Attached document could not be displayed.")
        elif key == "senior_id":
            _draw_digital_id_cards(pdf, page_width, page_height, applicant, form, document, signature, submitted_at)
        else:
            pdf.setFillColor(HexColor("#687a70"))
            pdf.setFont("Helvetica-Oblique", 11)
            pdf.drawCentredString(page_width / 2, page_height / 2, "No document image is available for this requirement.")
        pdf.showPage()

    pdf.save()
    pages.seek(0)
    for page in PdfReader(pages).pages:
        writer.add_page(page)


def generate_pmrf_pdf(form, signature=None, submitted_at=None, applicant_name=None, attachments=None, applicant=None):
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
    _mark(pdf, 356, 714, purpose in ("Registration", "Initial Registration"))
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
    _draw_tin_digits(pdf, form.get("tin"), 509)

    sex = _value(form, "sex").lower()
    _mark_checkbox(pdf, _PERSONAL_CHECKBOXES["male"], sex == "male")
    _mark_checkbox(pdf, _PERSONAL_CHECKBOXES["female"], sex == "female")
    civil_status = _value(form, "civilStatus").lower()
    for choice in ("single", "married", "legally separated", "annulled", "widow/er"):
        _mark_checkbox(pdf, _PERSONAL_CHECKBOXES[choice], civil_status == choice)
    citizenship = _value(form, "citizenship").lower()
    for choice in ("filipino", "dual citizen", "foreign national"):
        _mark_checkbox(pdf, _PERSONAL_CHECKBOXES[choice], citizenship == choice)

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

    _draw_requirement_pages(
        writer, attachments, applicant or {}, form,
        signature=signature, submitted_at=submitted_at,
    )

    result = BytesIO()
    writer.write(result)
    return result.getvalue()
