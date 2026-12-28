// The look of all e-mails. A message is described once and both its versions are made from that, so they always say the same:
// {title, lead, code, shifts:[{day,start,end,duty,label,past}], details:[[label,text]], after, action:[label,link], profile, tone}
// Mail programs know neither variables nor most of the newer styles, that is why everything is a table with colours written
// in place. They are the ones from the beginning of web/style.css.

const mailTones = {ok:"#95d630", warn:"#ffc65f", bad:"#ff9ea6"};
const mailDuties = {packing:"#95d630", labels:"#3fd8c6", returns:"#bd9bff"};
const turnOffHint = ["Tyhle e-maily si můžeš vypnout v rozpisu, klepni na svoje jméno a na ", "Můj profil"];

const htmlText = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replace(/\r?\n/g,"<br>");

function messageText({lead,code,shifts=[],details=[],after,action,profile}) {
  return [lead, code,
    shifts.map(shift => (shift.label ? shift.label + ": " : "") + noticeSlot(shift) + (shift.duty ? " · " + dutyNames[shift.duty] : "")).join("\n"),
    details.map(([label, text]) => label + ": " + text).join("\n"),
    after, action?.join("\n"), profile && turnOffHint.join("") + "."].filter(Boolean).join("\n\n");
}

function messageHtml(env, {title,lead,code,shifts=[],details=[],after,action,profile,tone="ok"}) {
  const home = applicationLink(env, {});
  const table = "role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"";
  const row = (style, content) => `<tr><td style="${style}">${content}</td></tr>`;
  const paragraph = text => row("padding:0 0 16px;color:#f4f6f7;font-size:16px;line-height:1.5", htmlText(text));
  const inset = (color, content) => row("padding:0 0 8px", `<table ${table}><tr><td bgcolor="#1d2125" style="padding:12px 16px;background:#1d2125;border-left:3px solid ${color};border-radius:3px">${content}</td></tr></table>`);
  const slot = ({day,start,end,duty,label,past}) => inset(past && tone !== "bad" ? "#40474e" : mailTones[tone],
    `<span style="color:#b3bcc3;font-size:14px;line-height:1.4">${label ? label + " · " : ""}${noticeDate.format(new Date(day + "T12:00:00Z"))}</span><br>
    <strong style="color:${past ? "#b3bcc3;text-decoration:line-through" : "#f4f6f7"};font-size:20px;font-weight:600;line-height:1.4">${clockTime(start)}–${clockTime(end)}</strong>${
    duty ? `<span style="color:${mailDuties[duty]};font-size:15px;font-weight:600">&nbsp;&nbsp;&nbsp;${dutyNames[duty]}</span>` : ""}`);
  const space = row("height:12px;font-size:0;line-height:0", "&nbsp;");
  return `<!doctype html>
<html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no"><title>${htmlText(title)}</title></head>
<body style="margin:0;padding:0;background:#1d2125">
<div style="display:none;max-height:0;overflow:hidden">${htmlText([lead, code].filter(Boolean).join(" "))}</div>
<table ${table} bgcolor="#1d2125" style="background:#1d2125"><tr><td align="center" style="padding:20px 12px 32px">
<!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
<table ${table} bgcolor="#2a2f33" style="max-width:560px;background:#2a2f33;border-radius:8px;font-family:Barlow,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;text-align:left">
<tr><td style="padding:12px 20px;border-bottom:1px solid #40474e"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
${home ? `<td style="padding:0 10px 0 0"><img src="${home}ikona-192.png" alt="" width="48" height="48" style="display:block;border:0"></td>` : ""}
<td style="color:#f4f6f7;font-size:19px;font-style:italic;font-weight:800;line-height:1.2">Rozpis směn<br><span style="color:#b3bcc3;font-size:13px;font-style:normal;font-weight:400">YourGames.cz</span></td></tr></table></td></tr>
<tr><td style="padding:22px 20px 12px;word-break:break-word"><table ${table}>
${row("padding:0 0 8px;color:#f4f6f7;font-size:22px;font-weight:600;line-height:1.3", htmlText(title))}
${paragraph(lead)}
${code ? inset(mailTones.ok, `<strong style="color:#f4f6f7;font-family:Menlo,Consolas,monospace;font-size:32px;line-height:1.3;letter-spacing:6px">${code}</strong>`) + space : ""}
${shifts.length ? shifts.map(slot).join("\n") + space : ""}
${details.map(([label, text]) => row("padding:0 0 14px;color:#f4f6f7;font-size:16px;line-height:1.45", `<span style="color:#b3bcc3;font-size:14px">${label}</span><br>${htmlText(text)}`)).join("\n")}
${after ? paragraph(after) : ""}
${action ? row("padding:4px 0 16px", `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#95d630" style="background:#95d630;border-radius:5px;mso-padding-alt:12px 22px"><a href="${htmlText(action[1])}" style="display:inline-block;padding:12px 22px;color:#1d2b06;font-size:16px;font-weight:600;line-height:1.3;text-decoration:none">${htmlText(action[0])}</a></td></tr></table>`) : ""}
</table></td></tr>
${profile ? `<tr><td style="padding:14px 20px 18px;border-top:1px solid #40474e;color:#b3bcc3;font-size:14px;line-height:1.45">${turnOffHint[0]}<a href="${htmlText(profile)}" style="color:#95d630;font-weight:600">${turnOffHint[1]}</a>.</td></tr>` : ""}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
}

const messageBodies = (env, message) => ({text:messageText(message), html:messageHtml(env, message)});
