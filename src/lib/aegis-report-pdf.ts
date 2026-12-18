import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import type { getAegisOverview, RuntimeVersionInfo } from "@/services/aegis-service";
import type { getReportActivity } from "@/services/aegis-report";
import { periodLabel, type ReportPeriod } from "./aegis-report-period";
import { formatWatDateTime } from "./env";

interface Report {
  overview: Awaited<ReturnType<typeof getAegisOverview>>;
  activity: Awaited<ReturnType<typeof getReportActivity>>;
  runtimes: RuntimeVersionInfo[];
  period: ReportPeriod;
  generatedAt: Date;
  preparedBy: string;
  reportId: string;
  distribution: string;
}

const ink = rgb(0.045, 0.075, 0.1),
  gray = rgb(0.305, 0.36, 0.405),
  muted = rgb(0.72, 0.76, 0.79);
const line = rgb(0.85, 0.88, 0.89),
  paper = rgb(0.953, 0.965, 0.97),
  white = rgb(1, 1, 1);
const orange = rgb(1, 0.39, 0.09),
  rust = rgb(0.72, 0.24, 0.02),
  green = rgb(0.02, 0.43, 0.36),
  red = rgb(0.74, 0.14, 0.17);
const number = (n: number) => n.toLocaleString("en-GB");
const label = (s: string) =>
  s
    .replaceAll("_", " ")
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/\b(sql|api|xss|av|csrf|pdf|ssrf|mfa|idor)\b/gi, (c) => c.toUpperCase());
const tone = (s: string) =>
  /^(pass|healthy|secure|supported|verified|resolved)$/i.test(s)
    ? green
    : /^(critical|fail|down|under attack|eol)$/i.test(s)
      ? red
      : /^(warn|high|active|degraded|elevated)$/i.test(s)
        ? rust
        : gray;

function actions({ overview: o, activity: a }: Report) {
  const list: string[] = [];
  if (!o.chainIntegrity.valid)
    list.push("Preserve the audit trail and investigate the first event that failed integrity verification.");
  const services = o.services.filter((s) => s.status !== "healthy");
  if (services.length)
    list.push(
      "Check service health for " +
        services.map((s) => label(s.serviceName)).join(", ") +
        ". Verify recovery with a fresh scan.",
    );
  if (a.active)
    list.push(
      `Triage ${number(a.active)} active event records in Threat Events. Review critical and high severity records first.`,
    );
  if (!a.scanTotal)
    list.push("No completed scan appears in this window. Check the scan schedule and run a deep scan.");
  else if (a.issues.length)
    list.push("Assign the priority findings on page 2 to a reviewer. Run a deep scan after remediation.");
  if (a.fraud.open)
    list.push(
      "Review the open flags in Fraud Detections before making any decisions on the affected applications.",
    );
  for (const check of o.posture.checks) if (check.status !== "pass") list.push(check.remediation);
  if (!list.length)
    list.push("Keep scheduled scans active. Review new events and compare the next report with this period.");
  return list.slice(0, 4);
}

// A4, top-origin layout. Use the same bytes for the local copy and every attachment.
export async function renderAegisReport(report: Report) {
  const { overview: o, activity: a, period, runtimes, generatedAt, preparedBy, distribution, reportId } = report;
  const doc = await PDFDocument.create();
  const [body, bold, mono, logo] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
    doc.embedFont(StandardFonts.CourierBold),
    readFile(path.join(process.cwd(), "public/brand/lockup-white.png")).then((bytes) => doc.embedPng(bytes)),
  ]);
  const periodText = periodLabel(period);
  doc.setTitle(`AEGIS | ${period.frequency} security report | ${periodText}`);
  doc.setAuthor("Quantum Forge Labs");
  doc.setCreationDate(generatedAt);
  const width = 595,
    height = 842,
    left = 36,
    right = 559,
    span = right - left;
  let p!: PDFPage;
  const rect = (x: number, y: number, w: number, h: number, color = paper) =>
    p.drawRectangle({ x, y: height - y - h, width: w, height: h, color });
  const clean = (s: string) =>
    s
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7e·–—’…]/g, " ")
      .trim();
  function text(
    value: string,
    x: number,
    y: number,
    size = 10,
    font = body,
    color = ink,
    max = right - x,
    alignRight = false,
  ) {
    let s = clean(value).slice(0, 500);
    const measure = (v: string) => font.widthOfTextAtSize(v, size);
    if (measure(s) > max) {
      while (s && measure(s + "…") > max) s = s.slice(0, -1);
      s += "…";
    }
    p.drawText(s, { x: alignRight ? x + max - measure(s) : x, y: height - y - size, size, font, color });
  }
  function prose(s: string, x: number, y: number, max: number, rows = 2, size = 10.5, color = gray) {
    const words = clean(s).split(/\s+/);
    for (let row = 0; row < rows && words.length; row++) {
      let str = words.shift()!;
      while (words.length && body.widthOfTextAtSize(str + " " + words[0], size) <= max) str += " " + words.shift();
      if (row === rows - 1 && words.length) str += "…";
      text(str, x, y + row * (size + 4), size, body, color, max);
    }
  }
  function section(title: string, y: number, note = "") {
    rect(left, y + 3, 3, 14, orange);
    text(title, left + 10, y, 15, bold);
    if (note) text(note.toUpperCase(), 285, y + 4, 8.5, mono, gray, right - 285, true);
  }
  function page(n: number, title: string) {
    p = doc.addPage([width, height]);
    rect(0, 0, width, n === 1 ? 181 : 67, ink);
    rect(0, 0, width, 4, orange);
    p.drawImage(logo, { x: left, y: height - 47, width: 124, height: (124 * logo.height) / logo.width });
    text("AEGIS    /    QFL CAREERS     +     0" + n, 310, 29, 9, mono, white, 249, true);
    if (n > 1) {
      text(title, left, 88, 25, bold);
      text(periodText, 310, 99, 10, bold, gray, 249, true);
    }
    rect(left, 795, span, 0.8, line);
    text("CONFIDENTIAL   /   INTERNAL USE", left, 807, 8.5, mono, gray);
    text(reportId, 224, 807, 8.5, mono, gray);
    text("0" + n + "   /   03", 450, 806, 9, mono, ink, 109, true);
  }
  function table(y: number, headers: string[], widths: number[], rows: string[][], empty: string, step = 23) {
    rect(left, y, span, 22, ink);
    let x = left;
    headers.forEach((h, i) => {
      text(h.toUpperCase(), x + 9, y + 5.5, 8.5, mono, white, widths[i] - 12);
      x += widths[i];
    });
    if (!rows.length) {
      rect(left, y + 22, span, 42);
      text(empty, left + 10, y + 36, 10, body, gray);
    }
    rows.forEach((row, i) => {
      const top = y + 22 + i * step;
      if (i % 2 === 0) rect(left, top, span, step);
      x = left;
      row.forEach((value, j) => {
        const color = tone(value);
        text(
          value,
          x + 9,
          top + (step - 10) / 2 - 1,
          9.5,
          color === gray ? body : bold,
          color === gray ? ink : color,
          widths[j] - 12,
        );
        x += widths[j];
      });
    });
  }
  page(1, "");
  // Nested shields form the cover mark without rasterising the page.
  for (let i = 0; i < 8; i++) {
    const scale = 0.99 - i * 0.09;
    p.drawSvgPath("M 0 0 L 47 -16 L 94 0 L 94 34 Q 94 70 47 93 Q 0 70 0 34 Z", {
      x: 500 - 47 * scale,
      y: height - 114 + 38 * scale,
      scale,
      borderWidth: 1.4,
      borderColor: i === 4 ? orange : rgb(0.18 + i * 0.035, 0.23 + i * 0.032, 0.26 + i * 0.03),
    });
  }
  text(period.frequency.toUpperCase() + "   /   MANAGEMENT BRIEF", left, 71, 10, mono, orange);
  text("AEGIS security report", left, 88, 34, bold, white);
  text(periodText + "    ·    West Africa Time", left, 141, 12, body, white);
  [
    [left, "PREPARED BY", preparedBy],
    [202, "GENERATED", formatWatDateTime(generatedAt)],
    [398, "DISTRIBUTION", distribution],
  ].forEach(([x, k, v], i) => {
    text(String(k), +x, 201, 8.5, mono, gray);
    text(String(v), +x, 215, 10.5, bold, ink, [154, 188, 161][i]);
  });
  rect(left, 246, span, 0.8, line);
  section("Executive summary", 264, "Selected period");
  const last = a.scans[0];
  const metrics = [
    ["EVENTS", number(a.total), number(a.active) + " still active"],
    ["CRITICAL", number(a.severity.critical), number(a.severity.high) + " high severity"],
    ["FRAUD FLAGS", number(a.fraud.total), number(a.fraud.open) + " still open"],
    ["SCANS", number(a.scanTotal), last ? "Latest · " + last.status.toUpperCase() : "None completed"],
  ];
  metrics.forEach(([key, value, note], i) => {
    const x = left + i * 132;
    rect(x, 299, 127, 82);
    text(key, x + 11, 310, 9, mono, gray);
    text(value, x + 11, 323, value.length > 7 ? 17 : 23, bold, i === 1 && a.severity.critical ? red : ink, 108);
    text(note, x + 11, 357, 9.5, body, gray, 110);
  });
  text(
    "Events count distinct records first seen in the period. Statuses reflect the time of generation.",
    left,
    394,
    10,
    body,
    gray,
  );
  section("Threat categories", 435, "Top six by event count");
  if (!a.categories.length) {
    rect(left, 477, span, 63);
    text("No threat events were first detected in the selected period.", left + 15, 501, 11, body, gray);
  }
  a.categories.forEach(([name, count], i) => {
    const y = 478 + i * 25;
    text(label(name), left, y - 3, 10, bold, ink, 185);
    rect(227, y, 268, 7);
    rect(227, y, (268 * count) / a.categories[0][1], 7, i === 0 ? orange : green);
    text(number(count), 497, y - 3, 10, bold, ink, 62, true);
  });
  rect(left, 643, span, 123, ink);
  text("CURRENT SYSTEM HEALTH", left + 16, 658, 9, mono, muted);
  text("AT GENERATION", 378, 658, 9, mono, muted, 165, true);
  text(o.systemStatus.status, left + 16, 675, 22, bold, white);
  text(o.summary.postureScore + "/100   POSTURE", 319, 683, 11, mono, white, 224, true);
  prose(o.systemStatus.reason.replaceAll("; ", " · "), left + 16, 707, span - 32, 2, 10.5, white);
  text(
    `${number(o.summary.activeThreats5m)} threats in the last 5 min     /     ${number(o.counts.blockedIps)} active IP blocks     /     ${number(o.counts.fraudDetections)} open fraud flags`,
    left + 16,
    744,
    9.5,
    body,
    muted,
    span - 32,
  );

  page(2, "Activity & findings");
  const date = (d: Date | null) => formatWatDateTime(d).replace(" WAT", "");
  section("Threat timeline", 143, "Latest 8   /   WAT");
  table(
    176,
    ["First detected", "Category", "Severity", "Current status"],
    [125, 190, 92, 116],
    a.events.map((e) => [date(e.at), label(e.type), label(e.severity), label(e.status)]),
    "No events in this period.",
  );
  section("Completed scans", 405, "Latest 5   /   WAT");
  table(
    438,
    ["Completed", "Trigger", "Result", "Score", "Crit / High / Med / Low"],
    [125, 84, 71, 67, 176],
    a.scans.map((s) => [
      date(s.at),
      label(s.trigger),
      label(s.status),
      s.score + "/100",
      [s.critical, s.high, s.medium, s.low].join("   /   "),
    ]),
    "No scans completed in the selected period.",
  );
  section("Priority watchlist", 600, "Latest scan in period");
  if (last && a.issues.length) {
    a.issues.slice(0, 3).forEach((f, i) => {
      const y = 635 + 48 * i;
      rect(left, y, span, 45);
      text(f.severity.toUpperCase(), left + 9, y + 7, 9, mono, tone(f.severity), 68);
      text(f.title, left + 84, y + 5, 10, bold, ink, 424);
      prose((f.fix ? "Fix " + f.fix + " · " : "") + f.detail, left + 84, y + 18, 425, 2, 9.3);
    });
    text(
      "Showing up to three control or dependency findings. See Scan Reports for the full result.",
      left,
      635 + 48 * Math.min(a.issues.length, 3),
      8.8,
      body,
      gray,
    );
  } else {
    rect(left, 635, span, 73);
    prose(
      !last
        ? "No scan available for this period. Review the scan schedule before drawing conclusions."
        : "The latest scan recorded no dependency or control findings. Service health is reported separately.",
      left + 14,
      653,
      span - 28,
    );
  }

  page(3, "Controls & actions");
  section("Security posture", 141, "Current at generation");
  const checks = o.posture.checks;
  const passed = checks.filter((c) => c.status === "pass").length;
  text(`${passed} of ${checks.length} controls passed`, left, 174, 11, bold);
  text(
    "Event chain  /  " +
      (o.chainIntegrity.valid ? "Verified" : "Alert") +
      "  ·  " +
      number(o.chainIntegrity.checkedCount) +
      " checked",
    221,
    174,
    10,
    bold,
    o.chainIntegrity.valid ? green : red,
    338,
    true,
  );
  checks.forEach((c, i) => {
    const x = left + (i % 2) * 266,
      y = 204 + Math.floor(i / 2) * 26;
    rect(x, y, 257, 23);
    text(c.status.toUpperCase(), x + 8, y + 6, 9, mono, tone(c.status));
    text(c.control, x + 44, y + 6, 9.4, body, ink, 208);
  });
  section("Services & runtimes", 362, "Latest available checks");
  o.services.forEach((s, i) => {
    const y = 401 + i * 24;
    text(label(s.serviceName), left, y, 10, bold, ink, 116);
    text(label(s.status), 157, y, 9.5, bold, tone(s.status));
    text(s.latencyMs + " ms", 216, y, 9.5, body, gray, 74, true);
    rect(left, y + 17, 254, 0.6, line);
  });
  runtimes.forEach((r, i) => {
    const y = 401 + i * 24;
    text(r.component, 306, y, 10, bold, ink, 122);
    text(r.detectedVersion, 435, y, 9.5, body, gray, 124, true);
    rect(306, y + 17, 253, 0.6, line);
  });
  section("Recommended actions", 573, "In priority order");
  actions(report).forEach((action, i) => {
    const y = 610 + i * 44;
    rect(left, y, 24, 24, ink);
    text("0" + (i + 1), left + 6, y + 6, 10, mono, white);
    prose(action, left + 35, y, span - 41, 2, 10.5, ink);
  });
  return Buffer.from(await doc.save());
}
