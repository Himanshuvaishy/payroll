"""Generate the Amigo PayRoll feature audit PDF for team review."""
from datetime import date
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

# ---- Palette ---------------------------------------------------------------
INDIGO = colors.HexColor("#4F46E5")
INDIGO_SOFT = colors.HexColor("#EEF2FF")
SLATE = colors.HexColor("#0F172A")
SLATE_SOFT = colors.HexColor("#475569")
MUTED = colors.HexColor("#94A3B8")
BORDER = colors.HexColor("#E2E8F0")
BG_PAGE = colors.HexColor("#FFFFFF")

GREEN_BG = colors.HexColor("#D1FAE5")
GREEN_FG = colors.HexColor("#047857")
AMBER_BG = colors.HexColor("#FEF3C7")
AMBER_FG = colors.HexColor("#B45309")
ROSE_BG = colors.HexColor("#FEE2E2")
ROSE_FG = colors.HexColor("#B91C1C")

# ---- Styles ----------------------------------------------------------------
styles = getSampleStyleSheet()

title_style = ParagraphStyle(
    "Title",
    parent=styles["Title"],
    fontName="Helvetica-Bold",
    fontSize=28,
    leading=34,
    textColor=SLATE,
    spaceAfter=8,
)

subtitle_style = ParagraphStyle(
    "Subtitle",
    parent=styles["Normal"],
    fontName="Helvetica",
    fontSize=13,
    leading=18,
    textColor=SLATE_SOFT,
    spaceAfter=4,
)

meta_style = ParagraphStyle(
    "Meta",
    parent=styles["Normal"],
    fontName="Helvetica",
    fontSize=10,
    textColor=MUTED,
)

h1 = ParagraphStyle(
    "H1",
    parent=styles["Heading1"],
    fontName="Helvetica-Bold",
    fontSize=18,
    leading=24,
    textColor=INDIGO,
    spaceBefore=18,
    spaceAfter=10,
)

h2 = ParagraphStyle(
    "H2",
    parent=styles["Heading2"],
    fontName="Helvetica-Bold",
    fontSize=13,
    leading=18,
    textColor=SLATE,
    spaceBefore=14,
    spaceAfter=6,
)

body = ParagraphStyle(
    "Body",
    parent=styles["Normal"],
    fontName="Helvetica",
    fontSize=10,
    leading=14,
    textColor=SLATE,
    spaceAfter=6,
)

note = ParagraphStyle(
    "Note",
    parent=body,
    fontSize=9,
    textColor=SLATE_SOFT,
    leading=12,
)

priority_text = ParagraphStyle(
    "Priority",
    parent=body,
    fontSize=10,
    leading=14,
)

# ---- Helpers ---------------------------------------------------------------
def pill(text, bg, fg):
    """Render a small coloured pill cell."""
    style = ParagraphStyle(
        f"Pill-{text}",
        fontName="Helvetica-Bold",
        fontSize=8,
        textColor=fg,
        alignment=TA_CENTER,
        leading=10,
    )
    return Paragraph(text.upper(), style)


def status_cell(status):
    if status == "Done":
        return pill("Done", GREEN_BG, GREEN_FG), GREEN_BG
    if status == "Partial":
        return pill("Partial", AMBER_BG, AMBER_FG), AMBER_BG
    return pill("Missing", ROSE_BG, ROSE_FG), ROSE_BG


def feature_table(rows):
    """Build a feature table from rows of (feature, status, notes)."""
    data = [
        [
            Paragraph("<b>Feature</b>", body),
            Paragraph("<b>Status</b>", body),
            Paragraph("<b>Notes</b>", body),
        ]
    ]
    bg_cells = []
    for idx, (feature, status, notes) in enumerate(rows, start=1):
        pill_widget, bg = status_cell(status)
        data.append(
            [
                Paragraph(feature, body),
                pill_widget,
                Paragraph(notes, note),
            ]
        )
        bg_cells.append((idx, bg))

    tbl = Table(
        data,
        colWidths=[60 * mm, 22 * mm, 88 * mm],
        repeatRows=1,
    )
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), INDIGO_SOFT),
        ("TEXTCOLOR", (0, 0), (-1, 0), INDIGO),
        ("LINEBELOW", (0, 0), (-1, 0), 0.5, INDIGO),
        ("LINEBELOW", (0, 1), (-1, -1), 0.25, BORDER),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        # Status column slightly inset background
        ("BACKGROUND", (1, 0), (1, 0), INDIGO_SOFT),
    ]
    for idx, bg in bg_cells:
        style.append(("BACKGROUND", (1, idx), (1, idx), bg))
    tbl.setStyle(TableStyle(style))
    return tbl


# ---- Audit data ------------------------------------------------------------
SECTIONS = [
    (
        "1 · Employee Management",
        [
            ("Name, ID, role, department", "Done", "Web + Mobile admin profile, employee_code, free-text designation"),
            ("Joining date", "Done", "<i>date_of_joining</i> everywhere"),
            ("Probation period tracking", "Missing", "No <i>probation</i> field/column anywhere"),
            ("Document upload (Aadhaar, PAN)", "Partial", "Only PAN + Aadhaar wired (<i>DocKind = \"pan\" | \"aadhaar\"</i>)"),
            ("Document upload (bank details, offer letter)", "Missing", "Explicitly excluded by code comments"),
            ("Emergency contact info", "Missing", "Zero matches for <i>emergency_contact</i>"),
        ],
    ),
    (
        "2 · Shift &amp; Attendance",
        [
            ("Shift timings (morning / evening / night)", "Done", "/admin/shifts CRUD; mobile lacks shift admin UI"),
            ("Flexible shifts (kitchen / service / delivery)", "Done", "Per-employee shift + per-day override"),
            ("Selfie check-in", "Done", "Web <i>check-capture.tsx</i>; Mobile ImagePicker front cam"),
            ("Geo-location restriction", "Partial", "Captures lat/long but <b>no radius/geofence enforcement</b>"),
            ("Grace period", "Done", "Per-shift <i>late_after_time</i> field"),
            ("Auto late marking", "Done", "Cutoff drives <i>is_late</i> + half-day prompt"),
            ("Missed punch correction workflow", "Partial", "Admin can edit; <b>no employee-initiated correction request</b>"),
        ],
    ),
    (
        "3 · Leave Management",
        [
            ("Leave request / apply", "Done", "Web + Mobile"),
            ("Manager approve / reject", "Done", "/admin/approvals unified queue"),
            ("Leave balance tracking", "Done", "Monthly + annual quota, used-vs-quota"),
            ("Withdraw before start date", "Done", "Built this session (web + mobile)"),
            ("Emergency leave option", "Missing", "No built-in type; admin could create one"),
            ("Weekly off &amp; holiday calendar", "Done", "/admin/holidays CRUD + Sunday rule"),
        ],
    ),
    (
        "4 · Overtime Management",
        [
            ("Automatic OT hours calc", "Missing", "No <i>overtime</i>/<i>ot_hours</i> anywhere"),
            ("Different OT pay rates", "Missing", "No rate config"),
            ("OT approval before payroll", "Missing", "Not in approvals queue"),
        ],
    ),
    (
        "5 · Salary Structure",
        [
            ("Basic salary", "Done", "<i>salary_structure.ctc_annual</i> → BASIC component"),
            ("HRA", "Partial", "<b>Hard-coded 40% of basic</b>, not configurable"),
            ("Allowances (food, travel)", "Missing", "Only generic SPECIAL allowance"),
            ("Incentives &amp; bonuses", "Missing", "<i>pay_component</i> kinds = earning/deduction only"),
            ("Deductions — PF", "Partial", "Auto 12% capped at ₹1,800; no PF returns"),
            ("Deductions — Professional Tax", "Partial", "Flat ₹200; no state-wise slabs"),
            ("Deductions — late penalty", "Missing", "Not applied to payslip"),
            ("Deductions — absences", "Done", "LOP days deducted"),
            ("Deductions — salary advance", "Missing", "No advance module exists"),
            ("Deductions — TDS monthly", "Missing", "TDS calculator exists but <b>not pulled into payslip</b>"),
        ],
    ),
    (
        "6 · Payroll Processing",
        [
            ("Monthly payroll generation", "Done", "<i>Payroll.create_pay_run/2</i> + <i>generate_payslips/2</i>"),
            ("Auto salary from attendance", "Partial", "LOP pulled; <b>overtime ignored</b>"),
            ("Approval &amp; locking", "Partial", "<i>lock_pay_run/2</i>; no separate approval step"),
            ("PDF payslip generation", "Partial", "<i>pdf_path</i> field exists but <b>never populated</b>"),
            ("Bank transfer file (NEFT/IMPS CSV)", "Missing", "Not built"),
        ],
    ),
    (
        "7 · Advance &amp; Reimbursement",
        [
            ("Salary advance requests", "Missing", "No schema, no controller"),
            ("Advance deductions in payroll", "Missing", "Not built"),
            ("Reimbursement claims", "Done", "Full module — types, attachments, finance WhatsApp share"),
        ],
    ),
    (
        "8 · Compliance (India)",
        [
            ("PF (Provident Fund)", "Partial", "Calc only, no returns"),
            ("ESI", "Missing", "Zero matches across backend"),
            ("Professional Tax", "Partial", "Flat ₹200, not state-aware"),
            ("TDS calculation", "Partial", "Full calculator (new+old, 87A, HRA exemption) but not deducted monthly"),
            ("Labour-law reporting", "Partial", "Static info page only, no return generators"),
        ],
    ),
    (
        "9 · Multi-Outlet Support",
        [
            ("Multiple branches/outlets", "Missing", "No outlet schema; one <i>company_id</i> per employee"),
            ("Outlet-wise payroll", "Missing", "<i>PayRun</i> keyed only by company"),
            ("Employee transfer between outlets", "Missing", "Not built"),
        ],
    ),
    (
        "10 · Reports &amp; Analytics",
        [
            ("Attendance summary report", "Done", "<i>report_html</i> + CSV export"),
            ("Salary report", "Missing", "No dedicated endpoint"),
            ("Late-coming report", "Missing", "Visible per-employee, no aggregate"),
            ("Overtime report", "Missing", "No OT module → no report"),
            ("Attrition / turnover report", "Missing", "Not built"),
        ],
    ),
    (
        "11 · Access Control",
        [
            ("Admin panel", "Done", "Sidebar gated on <i>isAdmin</i>"),
            ("HR-only panel", "Missing", "Role exists in DB but UI collapses HR into admin"),
            ("Manager-only access", "Missing", "Same — role in DB, no UI branch"),
            ("Employee self-service", "Done", "Plain-employee shell on web + mobile"),
        ],
    ),
    (
        "12 · Notifications &amp; Alerts",
        [
            ("Shift reminders (push)", "Partial", "SMS cron exists; no in-app push, no config UI"),
            ("Salary credited notification", "Missing", "Not wired"),
            ("Leave approval/rejection notification", "Done", "In-app + SMS"),
            ("Missing attendance alerts", "Partial", "Admin sees badge; no employee-facing alert"),
        ],
    ),
    (
        "Restaurant-Specific",
        [
            ("Staff roster planning (weekly grid)", "Missing", "Only daily roll-call exists"),
            ("Role-based shift allocation (chef/helper/cashier/steward)", "Partial", "Free-text designations + named shifts; no role model"),
            ("Holiday rush staffing", "Missing", "Not built"),
            ("POS integration (incentives, sales bonuses)", "Missing", "Zero matches across repo"),
        ],
    ),
]

PRIORITIES = [
    ("PDF payslip generator", "Section 6 — Needed to send anything to staff at month-end. Most visible win."),
    ("TDS pulled into monthly payslip", "Section 8 — Calculator already exists; just wire it into payslip generation."),
    ("Bank transfer file (NEFT/IMPS CSV)", "Section 6 — Otherwise accountant re-types numbers into the bank portal."),
    ("Salary advance module", "Section 7 — Indian SMB staple. Often asked for verbally; should be self-serve."),
    ("Overtime module", "Section 4 — Common in restaurants for late-night kitchen shifts."),
    ("Late-penalty deduction rule", "Section 5 — Connects existing late marks to actual salary deduction."),
    ("HR / Manager role-gated UI", "Section 11 — Backend roles exist; just route the sidebar correctly."),
    ("Emergency contact + probation fields", "Section 1 — Small employee-profile additions."),
    ("Salary credited push notification", "Section 12 — Closes the payroll loop for staff."),
    ("Salary / late-coming / attrition reports", "Section 10 — For Divya's monthly review meetings."),
    ("Multi-outlet support", "Section 9 — Only needed if Salad House adds a 2nd kitchen."),
    ("POS integration + roster planning", "Restaurant — Biggest scope, do last."),
]

# ---- Score totals ----------------------------------------------------------
def compute_totals():
    out = []
    grand_done = grand_partial = grand_missing = 0
    for section, rows in SECTIONS:
        d = sum(1 for _, s, _ in rows if s == "Done")
        p = sum(1 for _, s, _ in rows if s == "Partial")
        m = sum(1 for _, s, _ in rows if s == "Missing")
        out.append((section, d, p, m, d + p + m))
        grand_done += d
        grand_partial += p
        grand_missing += m
    return out, grand_done, grand_partial, grand_missing


# ---- Cover page ------------------------------------------------------------
def cover_page():
    elements = []
    elements.append(Spacer(1, 30 * mm))
    elements.append(Paragraph("Amigo PayRoll", title_style))
    elements.append(Paragraph("Feature Audit · Core Features vs. Implementation", subtitle_style))
    elements.append(Spacer(1, 6 * mm))
    elements.append(
        Paragraph(
            f"Prepared for The Salad House &middot; {date.today().strftime('%d %B %Y')}",
            meta_style,
        )
    )
    elements.append(Spacer(1, 30 * mm))

    rows, done, partial, missing = compute_totals()
    total = done + partial + missing
    pct = lambda n: f"{n} ({n * 100 // total}%)"

    # Headline score box
    score_data = [
        [
            Paragraph(f"<b>{done}</b>", ParagraphStyle("BigGreen", fontName="Helvetica-Bold", fontSize=42, textColor=GREEN_FG, alignment=TA_CENTER, leading=46)),
            Paragraph(f"<b>{partial}</b>", ParagraphStyle("BigAmber", fontName="Helvetica-Bold", fontSize=42, textColor=AMBER_FG, alignment=TA_CENTER, leading=46)),
            Paragraph(f"<b>{missing}</b>", ParagraphStyle("BigRose", fontName="Helvetica-Bold", fontSize=42, textColor=ROSE_FG, alignment=TA_CENTER, leading=46)),
        ],
        [
            Paragraph("DONE", ParagraphStyle("LblGreen", fontName="Helvetica-Bold", fontSize=10, textColor=GREEN_FG, alignment=TA_CENTER)),
            Paragraph("PARTIAL", ParagraphStyle("LblAmber", fontName="Helvetica-Bold", fontSize=10, textColor=AMBER_FG, alignment=TA_CENTER)),
            Paragraph("MISSING", ParagraphStyle("LblRose", fontName="Helvetica-Bold", fontSize=10, textColor=ROSE_FG, alignment=TA_CENTER)),
        ],
        [
            Paragraph(pct(done), ParagraphStyle("PctGreen", fontName="Helvetica", fontSize=9, textColor=SLATE_SOFT, alignment=TA_CENTER)),
            Paragraph(pct(partial), ParagraphStyle("PctAmber", fontName="Helvetica", fontSize=9, textColor=SLATE_SOFT, alignment=TA_CENTER)),
            Paragraph(pct(missing), ParagraphStyle("PctRose", fontName="Helvetica", fontSize=9, textColor=SLATE_SOFT, alignment=TA_CENTER)),
        ],
    ]
    score_tbl = Table(score_data, colWidths=[57 * mm, 57 * mm, 57 * mm])
    score_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), GREEN_BG),
                ("BACKGROUND", (1, 0), (1, -1), AMBER_BG),
                ("BACKGROUND", (2, 0), (2, -1), ROSE_BG),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, 0), 18),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 14),
            ]
        )
    )
    elements.append(score_tbl)
    elements.append(Spacer(1, 16 * mm))
    elements.append(
        Paragraph(
            f"<b>{total}</b> features evaluated across 13 categories — sourced from the Core Features brief and matched against the live Phoenix backend, Next.js web app, and Flutter mobile app on payroll.amigo.gg.",
            body,
        )
    )
    elements.append(Spacer(1, 4 * mm))
    elements.append(
        Paragraph(
            "The PDF's flagged \"most valuable feature\" — <i>Attendance &rarr; Shift Rules &rarr; Automatic Payroll Calculation</i> — is partially live: attendance + shift rules are solid and LOP feeds into payslips, but overtime, late-penalty, and advance deductions don't flow through yet, and there's no PDF payslip or bank file at the end of the pipeline.",
            note,
        )
    )
    elements.append(PageBreak())
    return elements


# ---- Score summary table ---------------------------------------------------
def score_summary_page():
    elements = [Paragraph("Headline Score by Category", h1)]
    rows, done, partial, missing = compute_totals()
    total = done + partial + missing

    data = [
        [
            Paragraph("<b>Category</b>", body),
            Paragraph("<b>Done</b>", body),
            Paragraph("<b>Partial</b>", body),
            Paragraph("<b>Missing</b>", body),
            Paragraph("<b>Total</b>", body),
        ]
    ]
    for section, d, p, m, t in rows:
        # Strip section numbers for cleaner look in score table
        clean = section
        data.append(
            [
                Paragraph(clean, body),
                Paragraph(f"<font color='#047857'><b>{d}</b></font>", body),
                Paragraph(f"<font color='#B45309'><b>{p}</b></font>", body),
                Paragraph(f"<font color='#B91C1C'><b>{m}</b></font>", body),
                Paragraph(str(t), body),
            ]
        )
    data.append(
        [
            Paragraph("<b>TOTAL</b>", body),
            Paragraph(f"<font color='#047857'><b>{done}</b></font>", body),
            Paragraph(f"<font color='#B45309'><b>{partial}</b></font>", body),
            Paragraph(f"<font color='#B91C1C'><b>{missing}</b></font>", body),
            Paragraph(f"<b>{total}</b>", body),
        ]
    )

    tbl = Table(data, colWidths=[90 * mm, 20 * mm, 22 * mm, 22 * mm, 18 * mm], repeatRows=1)
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), INDIGO_SOFT),
                ("TEXTCOLOR", (0, 0), (-1, 0), INDIGO),
                ("BACKGROUND", (0, -1), (-1, -1), INDIGO_SOFT),
                ("LINEBELOW", (0, 0), (-1, 0), 0.5, INDIGO),
                ("LINEABOVE", (0, -1), (-1, -1), 0.5, INDIGO),
                ("LINEBELOW", (0, 1), (-1, -2), 0.25, BORDER),
                ("ALIGN", (1, 0), (-1, -1), "CENTER"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    elements.append(tbl)
    elements.append(Spacer(1, 4 * mm))
    elements.append(
        Paragraph(
            f"<b>Coverage: {done * 100 // total}% fully done &middot; {partial * 100 // total}% partial &middot; {missing * 100 // total}% missing.</b>",
            body,
        )
    )
    elements.append(PageBreak())
    return elements


# ---- Section pages ---------------------------------------------------------
def section_pages():
    elements = [Paragraph("Section-by-Section Breakdown", h1)]
    for section, rows in SECTIONS:
        # Keep each section together where possible (lets long ones break)
        block = [Paragraph(section, h2), feature_table(rows), Spacer(1, 6 * mm)]
        elements.append(KeepTogether(block))
    elements.append(PageBreak())
    return elements


# ---- Priority page ---------------------------------------------------------
def priority_page():
    elements = [Paragraph("Recommended Build Order", h1)]
    elements.append(
        Paragraph(
            "Sequencing rationale: tackle the gaps that block <b>doing Salad House's actual month-end payroll</b> first, then expand to compliance, then build out the restaurant-specific features. Each item is small enough to ship in 1–3 days.",
            body,
        )
    )
    elements.append(Spacer(1, 4 * mm))

    data = [
        [
            Paragraph("<b>#</b>", body),
            Paragraph("<b>Initiative</b>", body),
            Paragraph("<b>Why now</b>", body),
        ]
    ]
    for idx, (initiative, why) in enumerate(PRIORITIES, start=1):
        data.append(
            [
                Paragraph(f"<b>{idx}</b>", body),
                Paragraph(f"<b>{initiative}</b>", body),
                Paragraph(why, note),
            ]
        )

    tbl = Table(data, colWidths=[10 * mm, 60 * mm, 100 * mm], repeatRows=1)
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), INDIGO_SOFT),
                ("TEXTCOLOR", (0, 0), (-1, 0), INDIGO),
                ("LINEBELOW", (0, 0), (-1, 0), 0.5, INDIGO),
                ("LINEBELOW", (0, 1), (-1, -1), 0.25, BORDER),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ("BACKGROUND", (0, 1), (0, -1), INDIGO_SOFT),
            ]
        )
    )
    elements.append(tbl)
    elements.append(Spacer(1, 10 * mm))
    elements.append(
        Paragraph(
            "<b>Next step suggestion:</b> start with #1 (PDF payslip generator). It's the most visible deliverable, unblocks a real month-end payroll dry-run, and reuses the existing salary-structure data we already collect.",
            body,
        )
    )
    return elements


# ---- Page frame decoration -------------------------------------------------
def page_decorations(canv, doc):
    canv.saveState()
    # Footer band
    canv.setFillColor(INDIGO_SOFT)
    canv.rect(0, 0, A4[0], 12 * mm, fill=1, stroke=0)
    canv.setFillColor(INDIGO)
    canv.setFont("Helvetica-Bold", 9)
    canv.drawString(15 * mm, 5 * mm, "Amigo PayRoll · Feature Audit")
    canv.setFillColor(SLATE_SOFT)
    canv.setFont("Helvetica", 9)
    canv.drawRightString(A4[0] - 15 * mm, 5 * mm, f"Page {doc.page}")
    canv.restoreState()


def first_page_decorations(canv, doc):
    canv.saveState()
    # Indigo accent bar at top
    canv.setFillColor(INDIGO)
    canv.rect(0, A4[1] - 6 * mm, A4[0], 6 * mm, fill=1, stroke=0)
    # Bottom footer same as other pages
    canv.setFillColor(INDIGO_SOFT)
    canv.rect(0, 0, A4[0], 12 * mm, fill=1, stroke=0)
    canv.setFillColor(INDIGO)
    canv.setFont("Helvetica-Bold", 9)
    canv.drawString(15 * mm, 5 * mm, "Amigo PayRoll · Feature Audit")
    canv.setFillColor(SLATE_SOFT)
    canv.setFont("Helvetica", 9)
    canv.drawRightString(A4[0] - 15 * mm, 5 * mm, "Internal — Salad House")
    canv.restoreState()


# ---- Build -----------------------------------------------------------------
def build(output_path):
    doc = SimpleDocTemplate(
        output_path,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title="Amigo PayRoll Feature Audit",
        author="Amigo PayRoll",
    )
    story = []
    story.extend(cover_page())
    story.extend(score_summary_page())
    story.extend(section_pages())
    story.extend(priority_page())

    doc.build(
        story,
        onFirstPage=first_page_decorations,
        onLaterPages=page_decorations,
    )


if __name__ == "__main__":
    import sys
    out = sys.argv[1] if len(sys.argv) > 1 else "Amigo-PayRoll-Feature-Audit.pdf"
    build(out)
    print(f"Wrote {out}")
