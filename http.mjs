// Spojuje node:http s aplikací, která pracuje s objekty Request a Response.
export async function respond(req, res, { origin, handle, extra }) {
  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) headers.set(name, String(value));
    const hasBody = !["GET", "HEAD"].includes(req.method);
    const response = await handle(new Request(new URL(req.url, origin), {
      method: req.method, headers, ...(hasBody ? { body: req, duplex: "half" } : {}),
    }));
    res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...extra }).end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    // Cesta může obsahovat registrační odkaz, proto se nezapisuje.
    console.error("Rozpis · požadavek se nepodařilo zpracovat ·", error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}

// Zařízení s IPv6 má celý rozsah adres, za jednoho návštěvníka se proto počítá jeho síť.
export const visitor = (address) => address?.includes(":") ? address.split(":").slice(0, 4).join(":") : address;

// Brzda proti zahlcení. Řekne, že návštěvník v téhle minutě překročil limit.
export function createLimiter(limit) {
  let minute = 0, counts = new Map();
  return (client) => {
    const now = Math.floor(Date.now() / 60_000);
    if (now !== minute) [minute, counts] = [now, new Map()];
    counts.set(client, (counts.get(client) ?? 0) + 1);
    return counts.get(client) > limit;
  };
}
