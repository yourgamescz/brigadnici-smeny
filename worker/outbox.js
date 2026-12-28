// Outgoing e-mails. Each one is stored first and deleted once the mail server takes it, so neither an outage
// nor a restart loses it. Login codes do not belong here, they are useless when they come late.
const sendingTime = 60, longestPause = 900, giveUpAfter = 2 * 24 * 3600;

// "content" is the whole mail, or {announce} which is composed at the last moment, see announcedMail().
// The same message waits only once, however many times somebody asks for it.
function queueMail(db, key, recipient, content) {
  db.prepare("INSERT OR REPLACE INTO outbox(key,recipient,content,created_at) VALUES(?,?,?,?)")
    .run(key, recipient, JSON.stringify(content), nowSeconds());
}

// Says whether the mail is gone. One which somebody else is just sending counts as well.
async function sendQueued(env, seq) {
  const now = nowSeconds();
  const row = env.DB.prepare("UPDATE outbox SET sending=? WHERE seq=? AND sending<=? RETURNING *").get(now + sendingTime, seq, now);
  if (!row) return true;
  const done = () => env.DB.prepare("DELETE FROM outbox WHERE seq=?").run(seq);
  try {
    const content = JSON.parse(row.content), mail = content.announce ? announcedMail(env, content) : content;
    if (mail) await env.sendMail(mail);
    done();
    return true;
  } catch (error) {
    const attempts = row.attempts + 1, late = nowSeconds() - row.created_at >= giveUpAfter;
    // An outage would fill the log, so only the first failure and the end are written down.
    if (attempts === 1 || late) logError((late ? "e-mail se nepodařilo odeslat ani za dva dny · " : "e-mail se neodeslal, zkusí se znovu · ") + row.key.split("/")[0], error);
    if (late) done();
    else env.DB.prepare("UPDATE outbox SET attempts=?,sending=0,next_try=? WHERE seq=?")
      .run(attempts, nowSeconds() + Math.min(60 * 2 ** (attempts - 1), longestPause), seq);
    return false;
  }
}

// Messages for one person go in the order they were written, so a cancelled shift is never followed by its confirmation.
async function sendTo(env, recipient) {
  for (const {seq} of env.DB.prepare("SELECT seq FROM outbox WHERE recipient=? ORDER BY seq").all(recipient)) {
    if (!await sendQueued(env, seq)) return false;
  }
  return true;
}

// The server calls it every minute. After three failures in a row it is an outage and the rest waits for the next minute.
async function sendWaiting(env) {
  const people = env.DB.prepare(`SELECT recipient FROM outbox AS mail WHERE next_try<=?
    AND seq=(SELECT MIN(seq) FROM outbox WHERE recipient=mail.recipient) ORDER BY seq`).all(nowSeconds());
  let failures = 0;
  for (const {recipient} of people) {
    failures = await sendTo(env, recipient) ? 0 : failures + 1;
    if (failures === 3) return;
  }
}
