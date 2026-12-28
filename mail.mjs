// Odesílání e-mailů. createMailer() vrátí funkci, která zprávu předá, nebo vyhodí chybu.
// Chyby nesmí obsahovat adresy ani odpověď serveru, protože se zapisují do logu.
import net from "node:net";
import tls from "node:tls";
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";

const timeLimit = 10_000;
const base64 = (text) => Buffer.from(text, "utf8").toString("base64");

// RFC 2047: háčky a čárky v hlavičce po kouscích, které se vejdou do limitu délky řádku.
function headerText(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const parts = [""];
  for (const character of text.replace(/[\r\n]+/g, " ")) {
    if (Buffer.byteLength(parts.at(-1) + character) > 42) parts.push("");
    parts[parts.length - 1] += character;
  }
  return parts.map((part) => `=?utf-8?B?${base64(part)}?=`).join("\r\n ");
}

// Přijme "adresa@domena.cz" i "Jméno <adresa@domena.cz>".
function address(value) {
  const [, name = "", email] = value.trim().match(/^(?:(.*?)\s*<)?([^\s<>]+)>?$/) ?? [];
  if (!/^[\x21-\x7e]+@[\x21-\x7e]+$/.test(email) || /[,;:"\\()[\]]/.test(email)) throw new Error("Neplatná e-mailová adresa");
  const plain = name.replace(/^"|"$/g, "");
  const label = /^[\x20-\x7e]*$/.test(plain) ? JSON.stringify(plain) : headerText(plain);
  return { email, header: plain ? `${label} <${email}>` : email };
}

const bodyPart = (type, content) => [
  `Content-Type: text/${type}; charset=utf-8`,
  "Content-Transfer-Encoding: base64",
  "",
  ...base64(content.replace(/\r?\n/g, "\r\n")).match(/.{1,76}/g),
];

// Program příjemce si vybere poslední verzi, kterou umí. Proto je text první.
export function composeMessage({ from, to, replyTo, subject, text, html }) {
  const sender = address(from), boundary = randomUUID();
  return [
    "From: " + sender.header,
    "To: " + address(to).header,
    ...(replyTo ? ["Reply-To: " + address(replyTo).header] : []),
    "Subject: " + headerText(subject),
    "Date: " + new Date().toUTCString().replace("GMT", "+0000"),
    `Message-ID: <${randomUUID()}@${sender.email.split("@")[1]}>`,
    "Auto-Submitted: auto-generated",
    "MIME-Version: 1.0",
    ...(html ? [
      `Content-Type: multipart/alternative;\r\n boundary="${boundary}"`,
      "",
      "--" + boundary, ...bodyPart("plain", text),
      "--" + boundary, ...bodyPart("html", html),
      `--${boundary}--`,
    ] : bodyPart("plain", text)),
  ].join("\r\n");
}

// Jeden rozhovor se serverem: pošle příkaz a počká na celou odpověď.
function conversation(socket) {
  let buffer = "", waiting = null, failure = null;
  const settle = () => {
    if (!waiting) return;
    const answer = buffer.match(/^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\r?\n/);
    if (!answer && !failure) return;
    const { resolve, reject } = waiting;
    waiting = null;
    if (!answer) return reject(failure);
    buffer = buffer.slice(answer[0].length);
    resolve({ code: Number(answer[1]), text: answer[0] });
  };
  const onData = (chunk) => { buffer += chunk; settle(); };
  const fail = (error) => { failure ??= error; settle(); };
  const onError = (error) => fail(new Error("SMTP spojení selhalo: " + (error.code || error.message)));
  const onClose = () => fail(new Error("SMTP server ukončil spojení"));
  socket.setEncoding("utf8");
  socket.on("data", onData).on("error", onError).on("close", onClose);
  return {
    async command(line, expected, label = line) {
      if (line) socket.write(line + "\r\n");
      const answer = await new Promise((resolve, reject) => { waiting = { resolve, reject }; settle(); });
      if (!expected.includes(answer.code)) throw new Error(`SMTP server odpověděl ${answer.code} na ${label}`);
      return answer.text;
    },
    // Nešifrovaná data přijatá před přepnutím na TLS se nesmí dostat do šifrované části.
    release() {
      if (buffer) throw new Error("SMTP server poslal data navíc před zapnutím šifrování");
      socket.off("data", onData).off("error", onError).off("close", onClose);
    },
  };
}

async function sendSmtp({ host, port, user, password, from, tlsOptions }, mail) {
  const message = composeMessage({ from, ...mail });
  const secure = { host, servername: net.isIP(host) ? undefined : host, ...tlsOptions };
  const greeting = "EHLO " + (hostname().includes(".") ? hostname() : "[127.0.0.1]");
  let socket = port === 465 ? tls.connect({ port, ...secure }) : net.connect({ host, port });
  const timer = setTimeout(() => socket.destroy(Object.assign(new Error(), { code: "vypršel čas" })), timeLimit);
  try {
    let server = conversation(socket);
    await server.command("", [220], "připojení");
    let features = await server.command(greeting, [250], "EHLO");
    if (port !== 465) {
      if (!/STARTTLS/i.test(features)) throw new Error("SMTP server nenabízí šifrování");
      await server.command("STARTTLS", [220]);
      server.release();
      socket = tls.connect({ socket, ...secure });
      server = conversation(socket);
      features = await server.command(greeting, [250], "EHLO");
    }
    if (/^250[ -]AUTH\b.*\bPLAIN\b/im.test(features)) {
      await server.command("AUTH PLAIN " + base64(`\0${user}\0${password}`), [235], "přihlášení");
    } else {
      await server.command("AUTH LOGIN", [334], "přihlášení");
      await server.command(base64(user), [334], "přihlášení");
      await server.command(base64(password), [235], "přihlášení");
    }
    await server.command(`MAIL FROM:<${address(from).email}>`, [250], "odesílatele");
    await server.command(`RCPT TO:<${address(mail.to).email}>`, [250, 251], "příjemce");
    await server.command("DATA", [354]);
    // Tělo je v base64 a hlavičky ani oddělovače tečkou nezačínají, takže není co zdvojovat.
    await server.command(message + "\r\n.", [250], "předání zprávy");
    socket.write("QUIT\r\n");
    socket.end();
  } catch (error) {
    socket.destroy();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Náhradní cesta přes HTTPS, když hosting blokuje porty pro SMTP.
async function sendResend({ apiKey, from }, { to, replyTo, subject, text, html, key }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(timeLimit),
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify({ from, to: [to], reply_to: replyTo, subject, text, html }),
  });
  if (!response.ok) throw new Error("Resend odpověděl " + response.status);
}

export function createMailer({ smtp, resend }) {
  return smtp ? (mail) => sendSmtp(smtp, mail) : (mail) => sendResend(resend, mail);
}
