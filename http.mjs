// Spojuje node:http s aplikací, která pracuje s objekty Request a Response.
export async function respond(req, res, { origin, handle }) {
  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) headers.set(name, String(value));
    const hasBody = !["GET", "HEAD"].includes(req.method);
    const response = await handle(new Request(new URL(req.url, origin), {
      method: req.method, headers, ...(hasBody ? { body: req, duplex: "half" } : {}),
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    // Cesta může obsahovat registrační odkaz, proto se nezapisuje.
    console.error("Rozpis · požadavek se nepodařilo zpracovat ·", error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}
