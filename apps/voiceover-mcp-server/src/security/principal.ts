import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

/** The authenticated caller. Sessions are owned by `id`. */
export interface Principal {
  id: string;
  clientId: string;
  scopes: string[];
}

export function principalFromAuth(auth: AuthInfo | undefined): Principal | null {
  if (!auth) return null;
  const subject = typeof auth.extra?.["principal"] === "string" ? (auth.extra["principal"] as string) : auth.clientId;
  return { id: subject, clientId: auth.clientId, scopes: auth.scopes };
}
