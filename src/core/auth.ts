import { createFreebuffAuth } from "@freebuff/auth";

export function makeAuth(clientId: string, origin: string, issuer?: string): any {
  if (clientId) {
    return createFreebuffAuth({
      clientId,
      baseUrl: origin,
      issuer,
      allowInsecureLocalhost: new URL(origin).protocol === "http:",
    });
  }
  return {
    issuer: "",
    clientId: "",
    async handle() {
      return null;
    },
    async authenticate() {
      return { user: null, cookies: [] as string[] };
    },
    async getUser() {
      return null;
    },
    wrap: <T extends (request: Request, ...rest: any[]) => any>(handler: T) => handler,
  };
}