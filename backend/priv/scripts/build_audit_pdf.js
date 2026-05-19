// Inject audit data into audit.html and render to PDF via headless Chrome.
// Pure Node — no external deps needed.

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const SECTIONS = [
  ["1 · Employee Management", [
    ["Name, ID, role, department", "Done", "Web + Mobile admin profile, employee_code, free-text designation"],
    ["Joining date", "Done", "<i>date_of_joining</i> everywhere"],
    ["Probation period tracking", "Missing", "No <i>probation</i> field/column anywhere"],
    ["Document upload (Aadhaar, PAN)", "Partial", "Only PAN + Aadhaar wired (<i>DocKind = \"pan\" | \"aadhaar\"</i>)"],
    ["Document upload (bank details, offer letter)", "Missing", "Explicitly excluded by code comments"],
    ["Emergency contact info", "Missing", "Zero matches for <i>emergency_contact</i>"],
  ]],
  ["2 · Shift & Attendance", [
    ["Shift timings (morning / evening / night)", "Done", "/admin/shifts CRUD; mobile lacks shift admin UI"],
    ["Flexible shifts (kitchen / service / delivery)", "Done", "Per-employee shift + per-day override"],
    ["Selfie check-in", "Done", "Web <i>check-capture.tsx</i>; Mobile ImagePicker front cam"],
    ["Geo-location restriction", "Partial", "Captures lat/long but <b>no radius/geofence enforcement</b>"],
    ["Grace period", "Done", "Per-shift <i>late_after_time</i> field"],
    ["Auto late marking", "Done", "Cutoff drives <i>is_late</i> + half-day prompt"],
    ["Missed punch correction workflow", "Partial", "Admin can edit; <b>no employee-initiated correction request</b>"],
  ]],
  ["3 · Leave Management", [
    ["Leave request / apply", "Done", "Web + Mobile"],
    ["Manager approve / reject", "Done", "/admin/approvals unified queue"],
    ["Leave balance tracking", "Done", "Monthly + annual quota, used-vs-quota"],
    ["Withdraw before start date", "Done", "Built 2026-05-18 (web + mobile)"],
    ["Emergency leave option", "Missing", "No built-in type; admin could create one"],
    ["Weekly off & holiday calendar", "Done", "/admin/holidays CRUD + Sunday rule"],
  ]],
  ["4 · Overtime Management", [
    ["Automatic OT hours calc", "Missing", "No <i>overtime</i>/<i>ot_hours</i> anywhere"],
    ["Different OT pay rates", "Missing", "No rate config"],
    ["OT approval before payroll", "Missing", "Not in approvals queue"],
  ]],
  ["5 · Salary Structure", [
    ["Basic salary", "Done", "<i>salary_structure.ctc_annual</i> → BASIC component"],
    ["HRA", "Partial", "<b>Hard-coded 40% of basic</b>, not configurable"],
    ["Allowances (food, travel)", "Missing", "Only generic SPECIAL allowance"],
    ["Incentives & bonuses", "Missing", "<i>pay_component</i> kinds = earning/deduction only"],
    ["Deductions — PF", "Partial", "Auto 12% capped at ₹1,800; no PF returns"],
    ["Deductions — Professional Tax", "Partial", "Flat ₹200; no state-wise slabs"],
    ["Deductions — late penalty", "Missing", "Not applied to payslip"],
    ["Deductions — absences", "Done", "LOP days deducted"],
    ["Deductions — salary advance", "Missing", "No advance module exists"],
    ["Deductions — TDS monthly", "Missing", "TDS calculator exists but <b>not pulled into payslip</b>"],
  ]],
  ["6 · Payroll Processing", [
    ["Monthly payroll generation", "Done", "<i>Payroll.create_pay_run/2</i> + <i>generate_payslips/2</i>"],
    ["Auto salary from attendance", "Partial", "LOP pulled; <b>overtime ignored</b>"],
    ["Approval & locking", "Partial", "<i>lock_pay_run/2</i>; no separate approval step"],
    ["PDF payslip generation", "Partial", "<i>pdf_path</i> field exists but <b>never populated</b>"],
    ["Bank transfer file (NEFT/IMPS CSV)", "Missing", "Not built"],
  ]],
  ["7 · Advance & Reimbursement", [
    ["Salary advance requests", "Missing", "No schema, no controller"],
    ["Advance deductions in payroll", "Missing", "Not built"],
    ["Reimbursement claims", "Done", "Full module — types, attachments, finance WhatsApp share"],
  ]],
  ["8 · Compliance (India)", [
    ["PF (Provident Fund)", "Partial", "Calc only, no returns"],
    ["ESI", "Missing", "Zero matches across backend"],
    ["Professional Tax", "Partial", "Flat ₹200, not state-aware"],
    ["TDS calculation", "Partial", "Full calculator exists, but not deducted monthly"],
    ["Labour-law reporting", "Partial", "Static info page only, no return generators"],
  ]],
  ["9 · Multi-Outlet Support", [
    ["Multiple branches/outlets", "Missing", "No outlet schema; one <i>company_id</i> per employee"],
    ["Outlet-wise payroll", "Missing", "<i>PayRun</i> keyed only by company"],
    ["Employee transfer between outlets", "Missing", "Not built"],
  ]],
  ["10 · Reports & Analytics", [
    ["Attendance summary report", "Done", "<i>report_html</i> + CSV export"],
    ["Salary report", "Missing", "No dedicated endpoint"],
    ["Late-coming report", "Missing", "Per-employee visible, no aggregate"],
    ["Overtime report", "Missing", "No OT module → no report"],
    ["Attrition / turnover report", "Missing", "Not built"],
  ]],
  ["11 · Access Control", [
    ["Admin panel", "Done", "Sidebar gated on <i>isAdmin</i>"],
    ["HR-only panel", "Missing", "Role exists in DB but UI collapses HR into admin"],
    ["Manager-only access", "Missing", "Same — role in DB, no UI branch"],
    ["Employee self-service", "Done", "Plain-employee shell on web + mobile"],
  ]],
  ["12 · Notifications & Alerts", [
    ["Shift reminders (push)", "Partial", "SMS cron exists; no in-app push, no config UI"],
    ["Salary credited notification", "Missing", "Not wired"],
    ["Leave approval/rejection notification", "Done", "In-app + SMS"],
    ["Missing attendance alerts", "Partial", "Admin sees badge; no employee-facing alert"],
  ]],
  ["Restaurant-Specific", [
    ["Staff roster planning (weekly grid)", "Missing", "Only daily roll-call exists"],
    ["Role-based shift allocation (chef/helper/cashier/steward)", "Partial", "Free-text designations + named shifts; no role model"],
    ["Holiday rush staffing", "Missing", "Not built"],
    ["POS integration (incentives, sales bonuses)", "Missing", "Zero matches across repo"],
  ]],
];

const PRIORITIES = [
  ["PDF payslip generator", "Section 6 — Needed to send anything to staff at month-end. Most visible win; reuses existing salary-structure data."],
  ["TDS pulled into monthly payslip", "Section 8 — Calculator already exists; just wire it into payslip generation."],
  ["Bank transfer file (NEFT/IMPS CSV)", "Section 6 — Otherwise accountant re-types numbers into the bank portal each month."],
  ["Salary advance module", "Section 7 — Indian SMB staple. Currently asked for verbally; should be self-serve with auto deduction next cycle."],
  ["Overtime module", "Section 4 — Common in restaurants for late-night kitchen shifts. Hours + rate + approval queue."],
  ["Late-penalty deduction rule", "Section 5 — Connects existing late marks to actual salary deduction."],
  ["HR / Manager role-gated UI", "Section 11 — Backend roles exist; just route the sidebar correctly per role."],
  ["Emergency contact + probation fields", "Section 1 — Small employee-profile additions, useful for HR audits."],
  ["Salary credited push notification", "Section 12 — Closes the payroll loop for staff."],
  ["Salary / late-coming / attrition reports", "Section 10 — For Divya's monthly review meetings with the owner."],
  ["Multi-outlet support", "Section 9 — Only needed if Salad House adds a 2nd kitchen."],
  ["POS integration + roster planning", "Restaurant — Biggest scope, do last when payroll basics are rock-solid."],
];

function pillClass(s) {
  if (s === "Done") return "done";
  if (s === "Partial") return "partial";
  return "missing";
}

function renderSummaryRows() {
  return SECTIONS.map(([cat, rows]) => {
    const d = rows.filter((r) => r[1] === "Done").length;
    const p = rows.filter((r) => r[1] === "Partial").length;
    const m = rows.filter((r) => r[1] === "Missing").length;
    return `<tr>
      <td>${cat}</td>
      <td class="num done">${d}</td>
      <td class="num partial">${p}</td>
      <td class="num missing">${m}</td>
      <td class="num">${d + p + m}</td>
    </tr>`;
  }).join("\n");
}

function renderSections() {
  return SECTIONS.map(([cat, rows]) => {
    const body = rows
      .map(
        ([feat, status, notes]) => `<tr>
        <td>${feat}</td>
        <td class="status-cell"><span class="pill ${pillClass(status)}">${status}</span></td>
        <td class="notes">${notes}</td>
      </tr>`
      )
      .join("\n");
    return `<h3 class="cat">${cat}</h3>
    <table class="feat">
      <thead>
        <tr>
          <th>Feature</th>
          <th class="status-col">Status</th>
          <th>Notes</th>
        </tr>
      </thead>
      <tbody>${body}</tbody>
    </table>`;
  }).join("\n");
}

function renderPriorities() {
  return PRIORITIES.map(
    ([ttl, why]) =>
      `<li><div class="ttl">${ttl}</div><div class="why">${why}</div></li>`
  ).join("\n");
}

function totals() {
  let d = 0, p = 0, m = 0;
  SECTIONS.forEach(([, rows]) => {
    rows.forEach(([, s]) => {
      if (s === "Done") d++;
      else if (s === "Partial") p++;
      else m++;
    });
  });
  return { done: d, partial: p, missing: m, total: d + p + m };
}

function todayStr() {
  const d = new Date();
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

const tpl = fs.readFileSync(path.join(__dirname, "audit.html"), "utf8");
const t = totals();
const html = tpl
  .replace(/__DATE__/g, todayStr())
  .replace(/__DONE__/g, String(t.done))
  .replace(/__PARTIAL__/g, String(t.partial))
  .replace(/__MISSING__/g, String(t.missing))
  .replace(/__TOTAL__/g, String(t.total))
  .replace(/__DONE_PCT__/g, String(Math.round((t.done * 100) / t.total)))
  .replace(/__PARTIAL_PCT__/g, String(Math.round((t.partial * 100) / t.total)))
  .replace(/__MISSING_PCT__/g, String(Math.round((t.missing * 100) / t.total)))
  .replace("__SUMMARY_ROWS__", renderSummaryRows())
  .replace("__SECTIONS__", renderSections())
  .replace("__PRIORITIES__", renderPriorities());

const htmlOut = path.join(__dirname, "audit-final.html");
fs.writeFileSync(htmlOut, html);
console.log(`Wrote ${htmlOut}`);

// Render with Chrome
const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const pdfOut = process.argv[2] || "D:\\Users\\Himanshu\\Desktop\\Amigo-PayRoll-Feature-Audit.pdf";

console.log("Running Chrome headless to print PDF...");
execFileSync(
  chrome,
  [
    "--headless",
    "--disable-gpu",
    "--no-sandbox",
    "--no-pdf-header-footer",
    `--print-to-pdf=${pdfOut}`,
    `file:///${htmlOut.replace(/\\/g, "/")}`,
  ],
  { stdio: "inherit" }
);

const stats = fs.statSync(pdfOut);
console.log(`PDF written: ${pdfOut} (${(stats.size / 1024).toFixed(1)} KB)`);
