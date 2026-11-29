import type { RequestHandler } from "express";

/** DNS-rebinding protection: reject unexpected Host headers. */
export function hostGuard(allowedHosts: string[] | undefined): RequestHandler {
  if (!allowedHosts || allowedHosts.length === 0) return (_req, _res, next) => next();
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  return (req, res, next) => {
    const host = (req.headers.host ?? "").toLowerCase();
    const hostname = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0] ?? "";
    if (allowed.has(host) || allowed.has(hostname)) return next();
    res.status(403).json({ error: "forbidden", error_description: "Host not allowed" });
  };
}

/**
 * The MCP Streamable HTTP spec requires Origin validation. Non-browser MCP
 * clients send no Origin and are allowed; any Origin present must be allow-listed.
 */
export function originGuard(allowedOrigins: string[]): RequestHandler {
  const allowed = new Set(allowedOrigins.map((o) => o.toLowerCase().replace(/\/$/, "")));
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (!origin || allowed.has(origin.toLowerCase())) return next();
    res.status(403).json({ error: "forbidden", error_description: "Origin not allowed" });
  };
}
