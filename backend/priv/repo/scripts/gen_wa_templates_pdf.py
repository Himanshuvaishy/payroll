#!/usr/bin/env python3
"""
Generate a printable, HR-shareable PDF of the ATS Pipeline WhatsApp
templates so Divya / Om can read and approve the wording before HR
starts using them in production.

Output mirrors lib/ats-whatsapp-templates.ts. If those templates are
edited, re-run this script to regenerate the PDF.

Run:
    python3 gen_wa_templates_pdf.py /tmp/wa-templates-hr-review.pdf
"""

import sys
from datetime import datetime

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

# Order is the natural pipeline flow so HR reads top-to-bottom and
# tracks a candidate's journey. Each row is (stage_label, stage_key,
# body). Body uses {name} and {job} placeholders that the live code
# substitutes; bracket placeholders ([TIME] etc.) are intentional
# gaps HR must fill before sending.
TEMPLATES = [
    (
        "Applied",
        "applied",
        "Hello {name}, thank you for applying for the {job} role at "
        "The Salad House. We have received your application and will "
        "review your profile carefully. We'll be in touch with the "
        "next steps shortly.",
    ),
    (
        "Shortlisted",
        "shortlisted",
        "Hello {name}, great news — you have been shortlisted "
        "for the {job} role at The Salad House. We'd like to invite "
        "you for a trial day at our kitchen. Could you share your "
        "availability this week?",
    ),
    (
        "Trial Scheduled",
        "trial_scheduled",
        "Hello {name}, your trial for the {job} role at The Salad "
        "House is scheduled. Please arrive by [TIME] at [LOCATION]. "
        "Wear comfortable kitchen-appropriate clothes and closed "
        "shoes — you'll be on the kitchen floor with the team. "
        "Please reply to confirm.",
    ),
    (
        "No Show for Trial",
        "no_show_for_trial",
        "Hello {name}, we noticed you couldn't make it to your trial "
        "today. We hope everything is okay. Please let us know if "
        "you would like to reschedule for another day this week.",
    ),
    (
        "Rejected Post Trial",
        "rejected_post_trial",
        "Hello {name}, thank you for taking the time to attend the "
        "trial at The Salad House. After careful consideration, we "
        "have decided to move forward with other candidates for this "
        "role. We genuinely appreciate your effort and wish you the "
        "very best for your career ahead.",
    ),
    (
        "Offered",
        "offered",
        "Hello {name}, we are pleased to offer you the {job} role at "
        "The Salad House. The compensation is ₹[AMOUNT] per "
        "month and we would like you to start on [DATE]. Please "
        "confirm whether you would like to accept the offer.",
    ),
    (
        "Accepted",
        "accepted",
        "Hello {name}, wonderful — we are excited to have you "
        "joining The Salad House team. We will share the final "
        "joining details and documents required shortly. Welcome "
        "aboard!",
    ),
    (
        "Hired",
        "hired",
        "Hello {name}, welcome to The Salad House. Your first day "
        "will be [DATE]. Please reach the kitchen by [TIME]. Kindly "
        "bring [DOCUMENTS] for onboarding. Looking forward to having "
        "you on the team.",
    ),
    (
        "Joined",
        "joined",
        "Hello {name}, hope your first few days at The Salad House "
        "are going well. Please reach out if you need anything or "
        "have any questions — we're here to help.",
    ),
    (
        "Onhold",
        "on_hold",
        "Hello {name}, your application for the {job} role at The "
        "Salad House is currently on hold while we evaluate other "
        "candidates. We will get back to you with an update in the "
        "next few days. Thank you for your patience.",
    ),
    (
        "Rejected",
        "rejected",
        "Hello {name}, thank you for your interest in the {job} role "
        "at The Salad House. After review, we have decided not to "
        "move forward with your application at this time. We "
        "appreciate the effort you put in and wish you the best in "
        "your job search.",
    ),
    (
        "No Show (lateral)",
        "no_show",
        "Hello {name}, we noticed you did not check in today. We hope "
        "everything is okay — please let us know the reason and "
        "whether we should expect you tomorrow.",
    ),
    (
        "Withdrawn",
        "withdrawn",
        "Hello {name}, thank you for your time and interest in The "
        "Salad House. The application has been closed for now. Please "
        "feel free to reach out if you ever want to revisit the {job} "
        "role with us.",
    ),
]


def build_pdf(output_path):
    doc = SimpleDocTemplate(
        output_path,
        pagesize=A4,
        topMargin=15 * mm,
        bottomMargin=15 * mm,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        title="ATS WhatsApp Templates - HR Review",
        author="Amigo PayRoll",
    )

    base = getSampleStyleSheet()
    styles = {
        "title": ParagraphStyle(
            "Title",
            parent=base["Title"],
            fontSize=18,
            leading=22,
            textColor=colors.HexColor("#1e293b"),
            alignment=TA_LEFT,
            spaceAfter=4,
        ),
        "subtitle": ParagraphStyle(
            "Subtitle",
            parent=base["Normal"],
            fontSize=10,
            leading=14,
            textColor=colors.HexColor("#475569"),
            spaceAfter=10,
        ),
        "section": ParagraphStyle(
            "Section",
            parent=base["Heading2"],
            fontSize=12,
            leading=16,
            textColor=colors.HexColor("#312e81"),
            spaceBefore=14,
            spaceAfter=4,
        ),
        "stage": ParagraphStyle(
            "Stage",
            parent=base["Normal"],
            fontSize=11,
            leading=14,
            textColor=colors.white,
            backColor=colors.HexColor("#4f46e5"),
            fontName="Helvetica-Bold",
        ),
        "body": ParagraphStyle(
            "Body",
            parent=base["Normal"],
            fontSize=10.5,
            leading=15,
            textColor=colors.HexColor("#0f172a"),
        ),
        "key": ParagraphStyle(
            "Key",
            parent=base["Normal"],
            fontSize=8.5,
            leading=11,
            fontName="Courier",
            textColor=colors.HexColor("#64748b"),
        ),
        "footer": ParagraphStyle(
            "Footer",
            parent=base["Normal"],
            fontSize=8.5,
            leading=12,
            textColor=colors.HexColor("#94a3b8"),
            alignment=TA_LEFT,
        ),
    }

    story = []

    # ---- Header ----
    story.append(
        Paragraph(
            "ATS Pipeline · WhatsApp Templates",
            styles["title"],
        )
    )
    story.append(
        Paragraph(
            "<b>For HR Review</b> — these are the auto-filled "
            "messages that open when HR clicks the WhatsApp icon next "
            "to a candidate on /ats/employer/pipeline. The candidate's "
            "<b>current stage</b> picks which template loads. "
            "<b>{name}</b> and <b>{job}</b> are filled automatically "
            "from the candidate's record. <b>[SQUARE_BRACKET]</b> "
            "placeholders are intentional gaps HR fills in before "
            "sending (e.g. [TIME], [LOCATION], [AMOUNT], [DATE], "
            "[DOCUMENTS]).",
            styles["subtitle"],
        )
    )
    story.append(
        Paragraph(
            "Please read each one and flag changes you'd like to make. "
            "We'll iterate the wording until HR is happy, then it goes "
            "live for the whole team.",
            styles["subtitle"],
        )
    )

    # ---- Templates as a 2-column table: [stage label / key] | [message body] ----
    data = [
        [
            Paragraph("<b>Stage</b>", styles["body"]),
            Paragraph("<b>Message body</b>", styles["body"]),
        ]
    ]
    for label, key, body in TEMPLATES:
        stage_cell = [
            Paragraph(f"<b>{label}</b>", styles["body"]),
            Spacer(1, 2),
            Paragraph(f"<font face='Courier' size='8'>{key}</font>", styles["key"]),
        ]
        body_cell = Paragraph(body, styles["body"])
        data.append([stage_cell, body_cell])

    table = Table(
        data,
        colWidths=[36 * mm, 134 * mm],
        repeatRows=1,
    )
    table.setStyle(
        TableStyle(
            [
                # Header row — indigo background, white text
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#4f46e5")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                # Body rows
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [
                    colors.HexColor("#f8fafc"),
                    colors.white,
                ]),
                ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.HexColor("#e2e8f0")),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                # Strong left border on stage column to anchor the eye
                ("LINEBEFORE", (1, 1), (1, -1), 0.4, colors.HexColor("#e2e8f0")),
            ]
        )
    )
    story.append(table)

    # ---- Footer ----
    story.append(Spacer(1, 18))
    story.append(
        Paragraph(
            "<b>How HR uses this:</b> On the Pipeline page "
            "(payroll.amigo.gg/ats/employer/pipeline) every candidate "
            "row has a WhatsApp number link. Clicking it opens "
            "WhatsApp Web/app with the candidate's number AND the "
            "stage-appropriate message already typed in the chat box. "
            "HR fills in any [SQUARE] placeholders, then hits Send. "
            "Saves ~30 seconds per candidate during a hiring sprint.",
            styles["body"],
        )
    )
    story.append(Spacer(1, 8))
    story.append(
        Paragraph(
            "<b>If you want to change the wording:</b> reply on this "
            "thread with the edits. We'll update the templates and "
            "push to production within the day — no app update "
            "needed for HR side.",
            styles["body"],
        )
    )

    story.append(Spacer(1, 24))
    generated_at = datetime.now().strftime("%d %b %Y, %I:%M %p")
    story.append(
        Paragraph(
            f"Generated {generated_at} · Amigo PayRoll · The Salad House",
            styles["footer"],
        )
    )

    doc.build(story)


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/wa-templates-hr-review.pdf"
    build_pdf(out)
    print(f"Wrote {out}")
