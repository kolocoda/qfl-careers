export const EMAIL_VERSION = "2.0";
export const TEST_NOTICE = "Test email — sample data only. No action required.";

export type EmailBlock =
  | string
  | { reference: string; label: string }
  | { receipt: string }
  | { code: string }
  | { note: string }
  | { facts: [string, string][] }
  | { action: string; url: string }
  | { severityBanner: { tone: "critical" | "resolved" | "warning"; label: string; environment: string } }
  | { heading: string }
  | { orderedList: string[] }
  | { codeBlock: { label: string; content: string } }
  | { table: { headers: string[]; rows: string[][] } }
  | { actions: Array<{ label: string; url: string; primary?: boolean }> };

export interface Letter {
  subject: string;
  preheader: string;
  section: string;
  headline: string;
  blocks: EmailBlock[];
  team: string;
  candidate?: boolean;
  securityFooter?: { settingsUrl: string };
}

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const lines = (s: string) => escape(s).replace(/\r?\n/g, "<br>");
const mono = "'Geist Mono',Consolas,'Courier New',monospace";
const rule = "1px solid #d9dcde";
const orange = "#ff651f";

function renderBlock(block: EmailBlock, origin: string): { html: string; text: string } {
  if (typeof block === "string") {
    return { html: `<p style="margin:0 0 18px">${lines(block)}</p>`, text: block };
  }
  if ("receipt" in block) {
    return {
      text: "Application reference · " + block.receipt,
      html: `<p class="muted" style="margin:0;font-size:14px;color:#50575e">Application reference &nbsp;<span style="display:inline-block;font-family:${mono};user-select:all">${escape(block.receipt)}</span></p>`,
    };
  }
  if ("action" in block) {
    const url = new URL(block.url);
    if (url.origin !== origin || url.username || url.password || /[\s\\]/.test(block.url)) {
      throw new Error("Untrusted email action URL");
    }
    return {
      text: `${block.action}\n${block.url}`,
      html: `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:4px 0 24px"><tr>
        <td bgcolor="${orange}" style="border-radius:3px;mso-padding-alt:13px 22px">
          <a href="${escape(block.url)}" style="display:inline-block;padding:13px 22px;font-size:16px;line-height:22px;font-weight:600;background:${orange};color:#101214;text-decoration:none;border-radius:3px">${escape(block.action)}</a>
        </td></tr></table>`,
    };
  }
  if ("facts" in block) {
    return {
      text: block.facts.map(([k, v]) => `${k}: ${v}`).join("\n"),
      html: `<table width="100%" cellspacing="0" cellpadding="0" style="font:inherit;color:inherit;table-layout:fixed;border-collapse:collapse;margin:0 0 24px">
        ${block.facts.map(([k, v]) => `<tr><th scope="row" align="left" class="muted rule" style="width:34%;vertical-align:top;padding:10px 8px 10px 0;font-size:14px;font-weight:500;color:#50575e;border-bottom:${rule}">${escape(k)}</th>
        <td class="rule" style="border-bottom:${rule};padding:10px 0">${lines(v)}</td></tr>`).join("")}</table>`,
    };
  }
  if ("note" in block) {
    return {
      text: block.note,
      html: `<div style="margin:0 0 22px;padding:2px 0 2px 18px;border-left:3px solid ${orange};font-weight:500">${lines(block.note)}</div>`,
    };
  }
  if ("severityBanner" in block) {
    const { tone, label, environment } = block.severityBanner;
    const styles =
      tone === "critical"
        ? { bg: "#fef2f2", border: "#dc2626", text: "#991b1b" }
        : tone === "resolved"
        ? { bg: "#ecfdf5", border: "#059669", text: "#065f46" }
        : { bg: "#fffbeb", border: "#d97706", text: "#92400e" };
    return {
      text: `[${environment}] ${label}`,
      html: `<div style="margin:0 0 22px;padding:12px 16px;background:${styles.bg};border-left:4px solid ${styles.border};color:${styles.text};font-size:13px;line-height:19px;font-weight:700;letter-spacing:0.4px;text-transform:uppercase">
        <span style="font-family:${mono}">[${escape(environment)}]</span> &nbsp;${escape(label)}
      </div>`,
    };
  }
  if ("heading" in block) {
    return {
      text: block.heading.toUpperCase(),
      html: `<h2 class="muted" style="margin:24px 0 10px;font:700 12px/18px ${mono};letter-spacing:1.2px;text-transform:uppercase;color:#50575e;border-bottom:${rule};padding-bottom:6px">${escape(block.heading)}</h2>`,
    };
  }
  if ("orderedList" in block) {
    const items = block.orderedList.filter(Boolean);
    return {
      text: items.map((item, i) => `${i + 1}. ${item}`).join("\n"),
      html: `<ol style="margin:0 0 20px;padding-left:20px;font-size:15px;line-height:23px">${items
        .map((item) => `<li style="margin:0 0 8px">${lines(item)}</li>`)
        .join("")}</ol>`,
    };
  }
  if ("codeBlock" in block) {
    return {
      text: `${block.codeBlock.label}:\n${block.codeBlock.content}`,
      html: `<div style="margin:0 0 20px"><div class="muted" style="font-size:12px;font-weight:600;color:#50575e;margin-bottom:6px">${escape(block.codeBlock.label)}</div>
        <pre style="margin:0;padding:12px 14px;background:#f4f5f7;border:1px solid #d9dcde;border-radius:3px;font:12px/18px ${mono};color:#101214;white-space:pre-wrap;word-break:break-all;overflow-wrap:anywhere">${escape(block.codeBlock.content)}</pre></div>`,
    };
  }
  if ("table" in block) {
    const { headers, rows } = block.table;
    const textRows = [
      headers.join(" | "),
      ...rows.map((r) => r.join(" | ")),
    ].join("\n");
    return {
      text: textRows,
      html: `<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 22px;font-size:13px;line-height:19px">
        <thead><tr>${headers
          .map(
            (h) =>
              `<th align="left" style="padding:8px 8px 8px 0;border-bottom:2px solid #d9dcde;font-family:${mono};font-size:11px;text-transform:uppercase;color:#50575e">${escape(h)}</th>`
          )
          .join("")}</tr></thead>
        <tbody>${rows
          .map(
            (row) =>
              `<tr>${row
                .map(
                  (cell) =>
                    `<td class="rule" style="padding:8px 8px 8px 0;border-bottom:${rule};vertical-align:top">${lines(cell)}</td>`
                )
                .join("")}</tr>`
          )
          .join("")}</tbody></table>`,
    };
  }
  if ("actions" in block) {
    for (const act of block.actions) {
      const u = new URL(act.url);
      if (u.origin !== origin || u.username || u.password || /[\s\\]/.test(act.url)) {
        throw new Error("Untrusted email action URL");
      }
    }
    return {
      text: block.actions.map((a) => `${a.label}: ${a.url}`).join("\n"),
      html: `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:8px 0 22px"><tr>${block.actions
        .map((a) => {
          const bg = a.primary ? orange : "#101214";
          const fg = a.primary ? "#101214" : "#ffffff";
          return `<td style="padding:0 10px 8px 0"><a href="${escape(a.url)}" style="display:inline-block;padding:11px 18px;font-size:14px;line-height:20px;font-weight:600;background:${bg};color:${fg};text-decoration:none;border-radius:3px">${escape(a.label)}</a></td>`;
        })
        .join("")}</tr></table>`,
    };
  }
  const otp = "code" in block;
  const value = otp ? block.code : block.reference;
  const label = otp ? "One-time code" : block.label;
  return {
    text: `${label}\n${value}`,
    html: `<div class="rule" style="margin:24px 0;border-top:${rule};border-bottom:${rule};padding:16px 0 18px">
      <div class="muted" style="font-size:14px;line-height:20px;color:#50575e;margin-bottom:6px">${escape(label)}</div>
      <div style="font:600 ${otp ? "36px/44px" : "20px/28px"} ${mono};letter-spacing:${otp ? "5px" : "0"};word-break:break-all;overflow-wrap:anywhere;user-select:all">${escape(value)}</div></div>`,
  };
}

// Use one visible image even if the client removes the entire style block.
function masthead(origin: string) {
  const logo = (theme: string, suffix: string, width: number) =>
    `<img class="${theme}" width="${width}" src="${escape(origin)}/brand/lockup${suffix}.png" alt="Quantum Forge Labs" style="width:${width}px;max-width:100%;height:auto;border:0;${theme === "fallback" ? "display:block" : "display:none;max-height:0;overflow:hidden;mso-hide:all"}">`;
  return logo("fallback", "-graphite", 196) + "<!--[if !mso]><!-->" +
    logo("light", "", 175) + logo("dark", "-white", 175) + "<!--<![endif]-->";
}

export function renderLetter(letter: Letter, origin: string, test = false) {
  const base = new URL(origin);
  if (!["https:", "http:"].includes(base.protocol) || base.origin !== origin) throw new Error("Invalid email origin");
  const { headline, section, team, candidate, preheader, securityFooter } = letter;
  if (securityFooter) {
    const sUrl = new URL(securityFooter.settingsUrl);
    if (sUrl.origin !== origin || sUrl.username || sUrl.password || /[\s\\]/.test(securityFooter.settingsUrl)) {
      throw new Error("Untrusted email settings URL");
    }
  }
  const subject = (test ? "[TEST] " : "") + letter.subject;
  if (/[\r\n]/.test(subject)) throw new Error("Invalid email subject");
  const content = letter.blocks.filter(Boolean).map(block => renderBlock(block, origin));
  const support = origin + "/privacy";
  const signoff = `Quantum Forge Labs ${team}`;
  const textBody = [
    test && TEST_NOTICE, headline, ...content.map(b => b.text), signoff, "Enugu, Nigeria",
    candidate && `Privacy & candidate support\n${support}`,
    securityFooter && `You received this security alert because your account has role: Admin.\nNotification settings: ${securityFooter.settingsUrl}\nDo not forward: contains security details.`,
  ].filter(Boolean).join("\n\n");
  const htmlBody = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${escape(subject)}</title>
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:light){
 .fallback{display:none!important}.light{display:block!important;max-height:none!important}
}
@media (prefers-color-scheme:dark){
 .fallback{display:none!important}.dark{display:block!important;max-height:none!important}
 .back{background:#090b0c!important}.paper{background:#101214!important;color:#f6f7f7!important}
 .muted{color:#c6cbd0!important}.rule{border-color:#383e45!important}
 .link{color:#ff9966!important}.notice{background:#352116!important;color:#ffd4bc!important}
}
@media only screen and (max-width:520px){
 .outer{padding:0!important}.pad{padding-left:22px!important;padding-right:22px!important}
 h1{font-size:28px!important;line-height:33px!important}
}
</style></head>
<body class="back" style="margin:0;background:#f6f7f7">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escape(test ? TEST_NOTICE + " " + preheader : preheader)}${"&#847;&zwnj;&nbsp;".repeat(48)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="back" bgcolor="#f6f7f7"><tr><td align="center" class="outer" style="padding:32px 12px">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:600px;table-layout:fixed;font:16px/25px Geist,'Helvetica Neue',Arial,sans-serif;color:#101214;overflow-wrap:anywhere;word-break:break-word;text-align:left" class="paper">
<tr><td class="pad rule" style="padding:27px 40px;border-bottom:${rule}">${masthead(origin)}</td></tr>
${test ? `<tr><td class="notice pad" style="padding:10px 40px;background:#fff0e8;color:#873307;font-size:13px;line-height:20px;font-weight:600">${TEST_NOTICE}</td></tr>` : ""}
<tr><td class="pad" style="padding:34px 40px 32px">
<div class="muted" style="font:600 12px/18px ${mono};letter-spacing:1.3px;text-transform:uppercase;color:#50575e"><span style="display:inline-block;width:30px;border-top:2px solid ${orange};vertical-align:middle;margin-right:12px"></span>${escape(section)}</div>
<h1 style="font-size:32px;line-height:37px;letter-spacing:-1.1px;font-weight:600;margin:14px 0 25px">${escape(headline)}</h1>
${content.map(b => b.html).join("\n")}
<p style="margin:28px 0 0;font-size:15px;line-height:22px;font-weight:600">Quantum Forge Labs <span style="display:inline-block">${escape(team)}</span></p>
</td></tr>
<tr><td class="pad rule muted" style="border-top:${rule};color:#50575e;font-size:13px;line-height:21px;padding:20px 40px 24px">QFL Careers &nbsp; / &nbsp; Enugu, Nigeria
${candidate ? `<br><a class="link" href="${escape(support)}" style="color:#aa3500;text-decoration:underline">Privacy &amp; candidate support</a>` : ""}
${securityFooter ? `<br>You received this security alert because your account has role: <strong>Admin</strong>. <a class="link" href="${escape(securityFooter.settingsUrl)}" style="color:#aa3500;text-decoration:underline">Notification settings</a><br><strong>Do not forward: contains security details.</strong>` : ""}</td></tr>
</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
  if (/\{\{[^{}]*\}\}/.test(subject + textBody + htmlBody)) throw new Error("Unresolved template placeholder");
  return { subject, preheader: test ? TEST_NOTICE + " " + preheader : preheader, textBody, htmlBody };
}
