import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EMAIL_VERSION } from "../src/lib/email-layout";
import { getMailSinkRoot } from "../src/lib/env";
import { renderSamples, sampleOrigin } from "./email-samples";

// No database, worker, delivery provider or application records in this path.
const sink = join(getMailSinkRoot(), "samples");
const gallery = join(process.cwd(), ".local-data/email-preview");
for (const dir of [sink, gallery]) mkdirSync(dir, { recursive: true });
const samples = renderSamples();
const logos = ["lockup", "lockup-white", "lockup-graphite"].map(name => [
  `${sampleOrigin}/brand/${name}.png`,
  "data:image/png;base64," + readFileSync(`public/brand/${name}.png`, "base64"),
]);
for (const { id, normal, test } of samples) {
  for (const [key, message] of [[id, normal], [id + ".test", test]] as const) {
    if (!message) continue;
    let html = message.htmlBody;
    for (const [url, data] of logos) html = html.replaceAll(url, data);
    writeFileSync(join(gallery, key + ".html"), html);
    writeFileSync(join(gallery, key + ".txt"), message.subject + "\n\n" + message.textBody);
  }
  writeFileSync(join(sink, id + ".json"), JSON.stringify({
    to: "preview@example.invalid", templateName: id, templateVersion: EMAIL_VERSION, ...test,
  }, null, 2));
}

const data = JSON.stringify({ samples, logos }).replaceAll("<", "\\u003c");
const html = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QFL Careers · Email previews</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#edeff0;color:#101214;font:15px/1.5 Arial,sans-serif}
header{background:#101214;color:white;padding:22px 4vw;display:flex;gap:20px;align-items:center;justify-content:space-between}
header img{width:160px}header span{font:12px monospace;text-transform:uppercase;letter-spacing:1px;border-left:3px solid #ff651f;padding-left:12px}
main{max-width:1160px;margin:auto;padding:24px 16px}section{display:flex;gap:14px;flex-wrap:wrap}
label{display:grid;gap:6px;font-size:13px;flex:1;min-width:115px}label:first-child{flex:3;min-width:min(100%,260px)}
select{width:100%;padding:10px;border:1px solid #c6cbd0;border-radius:3px;background:white;color:#101214;font:inherit;font-size:15px}
h1{font-size:20px;line-height:1.25;letter-spacing:-.45px;margin:28px 0 4px}p{margin:0 0 20px;color:#50575e}
article{overflow:auto}iframe,pre{margin:auto;display:block;border:0;width:100%;background:white}
pre{padding:24px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere} [hidden]{display:none}
</style></head><body>
<header><img src="${logos[1][1]}" alt="Quantum Forge Labs"><span>Careers / Email previews</span></header>
<main><section>
<label>Message<select id="message"></select></label>
<label>Edition<select id="edition"><option value="normal">Standard</option><option value="test">Test</option></select></label>
<label>Theme<select id="theme"><option value="auto">Device</option><option value="light">Light</option><option value="dark">Dark</option><option value="fallback">Fallback</option></select></label>
<label>Width<select id="width"><option value="760">Desktop</option><option value="600">600 px</option><option value="390">390 px</option><option value="320">320 px</option></select></label>
<label>Format<select id="format"><option>HTML</option><option>Plain text</option></select></label>
</section><h1></h1><p></p><article><iframe title="Email body" sandbox="allow-same-origin"></iframe><pre hidden></pre></article></main>
<script>
const {samples,logos} = ${data};
const select = id => document.getElementById(id);
const frame = document.querySelector("iframe"), plain = document.querySelector("pre");
samples.forEach(({id},i)=>select("message").add(new Option(id.replaceAll("_"," ").replace(/^./,c=>c.toUpperCase()),i)));
function update(){
 const sample=samples[select("message").value];
 select("edition").disabled=!sample.normal;
 if (!sample.normal) select("edition").value="test";
 const mail=sample[select("edition").value];
 document.querySelector("h1").textContent=mail.subject;
 document.querySelector("p").textContent=mail.preheader;
 plain.textContent=mail.textBody;
 frame.hidden=select("format").value!=="HTML";plain.hidden=!frame.hidden;
 plain.style.maxWidth=frame.style.maxWidth=select("width").value+"px";
 let html=mail.htmlBody;
 for(const [url,data] of logos)html=html.replaceAll(url,data);
 const theme=select("theme").value;
 if(theme!=="auto")html=html.replace(/@media \(prefers-color-scheme:(dark|light)\)/g,(_,mode)=>mode===theme?"@media all":"@media not all");
 frame.srcdoc=html;
}
function resize(){frame.style.height="1px";frame.style.height=frame.contentDocument.documentElement.scrollHeight+"px"}
frame.onload=()=>{resize();frame.contentDocument.addEventListener("click",e=>e.preventDefault())};
window.addEventListener("resize",resize);
document.querySelectorAll("select").forEach(el=>el.onchange=update);update();
</script></body></html>`;
writeFileSync(join(gallery, "index.html"), html);
console.log(`${samples.length} test messages in ${sink}\nGallery: ${gallery}/index.html`);
