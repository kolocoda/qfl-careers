import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { NextRequest } from "next/server";
import { expect } from "vitest";
import { POST as auth } from "@/app/api/v1/pro-admin/auth/passkey/route";
import { CHALLENGE_COOKIE, SETUP_COOKIE } from "@/lib/passkey-origin";
import { getDb } from "@/db/client";
import { staffPasskeys } from "@/db/schema";

const origin = "http://localhost:3000";
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest();
export function request(body: object, cookie = "", path = "auth/passkey") {
  return new NextRequest(origin + "/api/v1/pro-admin/" + path, {
    method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

export function readCookie(response: Response, name: string) {
  const value = response.headers.get("set-cookie")?.match(new RegExp(name + "=([^;]+)"))?.[1];
  if (!value) throw new Error("Missing " + name);
  return name + "=" + value;
}

// A local ES256 authenticator for exercising the actual WebAuthn verifier in route tests.
export function testKey(userId: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([
    [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")],
  ]));
  const raw = randomBytes(32);
  const id = raw.toString("base64url");
  const base = { id, rawId: id, type: "public-key", clientExtensionResults: {} };
  const userHandle = hash("staff:" + userId).toString("base64url");
  const rpHash = hash("localhost");
  let counter = 0;
  return {
    id,
    async seed() {
      const db = await getDb();
      await db.insert(staffPasskeys).values({ userId, id, publicKey: Buffer.from(cose).toString("base64url"), counter: 0 });
    },
    async register(setup: Response) {
      const cookie = readCookie(setup, SETUP_COOKIE);
      const options = await auth(request({ action: "options", purpose: "register" }, cookie));
      expect(options.status).toBe(200);
      const data = await options.json();
      expect(data.user.id).toBe(userHandle);
      const client = Buffer.from(JSON.stringify({ type: "webauthn.create", origin, challenge: data.challenge }));
      const authData = Buffer.concat([rpHash, Buffer.from([0x45]), Buffer.alloc(20), Buffer.from([0, raw.length]), raw, cose]);
      const attestation = isoCBOR.encode(new Map<string, string | Uint8Array | Map<never, never>>([
        ["fmt", "none"], ["attStmt", new Map<never, never>()], ["authData", authData],
      ]));
      const credential = { ...base, response: { clientDataJSON: client.toString("base64url"), attestationObject: Buffer.from(attestation).toString("base64url") } };
      return auth(request({ action: "verify", purpose: "register", credential }, cookie + "; " + readCookie(options, CHALLENGE_COOKIE)));
    },
    async assertion(session = "", flags = 5, clientOrigin = origin) {
      const purpose = session ? "stepup" : "login";
      const options = await auth(request({ action: "options", purpose }, session));
      expect(options.status).toBe(200);
      const { challenge } = await options.json();
      const client = Buffer.from(JSON.stringify({ type: "webauthn.get", origin: clientOrigin, challenge }));
      const count = Buffer.alloc(4);
      count.writeUInt32BE(++counter);
      const data = Buffer.concat([rpHash, Buffer.from([flags]), count]);
      const credential = { ...base, response: {
        authenticatorData: data.toString("base64url"), clientDataJSON: client.toString("base64url"), userHandle,
        signature: sign("sha256", Buffer.concat([data, hash(client)]), privateKey).toString("base64url"),
      } };
      const challengeCookie = readCookie(options, CHALLENGE_COOKIE);
      return (other = session) => auth(request({ action: "verify", purpose, credential }, [challengeCookie, other].filter(Boolean).join("; ")));
    },
  };
}
