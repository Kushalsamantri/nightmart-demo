import crypto from "node:crypto";

const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");

  const derived = crypto
    .scryptSync(password, salt, SCRYPT_KEYLEN)
    .toString("hex");

  return `${salt}:${derived}`;
}

export function verifyPassword(
  password: string,
  storedHash: string
): boolean {
  const parts = storedHash.split(":");

  if (parts.length !== 2) {
    return false;
  }

  const [salt, expectedHex] = parts;

  if (!salt || !expectedHex) {
    return false;
  }

  const actual = crypto.scryptSync(
    password,
    salt,
    SCRYPT_KEYLEN
  );

  const expected = Buffer.from(expectedHex, "hex");

  if (actual.length !== expected.length) {
    return false;
  }

  return crypto.timingSafeEqual(actual, expected);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return crypto
    .createHash("sha256")
    .update(token)
    .digest("hex");
}