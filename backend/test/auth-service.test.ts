import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  hashPassword,
  requireRole,
  requireSiteAccess,
  signJwt,
  verifyJwt,
  verifyPassword,
} from "../src/modules/auth/auth.service.js";

describe("auth service helpers", () => {
  it("hashes and verifies passwords with scrypt", () => {
    const hash = hashPassword("SecretPass#123");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("SecretPass#123", hash)).toBe(true);
    expect(verifyPassword("WrongPass", hash)).toBe(false);
  });

  it("signs and verifies JWT claims and rejects tampered tokens", () => {
    const secret = "test-secret-key-minimum-length";
    const companyId = randomUUID();
    const userId = randomUUID();

    const token = signJwt(
      {
        sub: userId,
        companyId,
        role: "store_manager",
        username: "mgr_s1",
        name: "Store Manager",
      },
      { secret, expiresIn: "1h" },
    );

    const decoded = verifyJwt(token, secret);
    expect(decoded).not.toBeNull();
    expect(decoded?.sub).toBe(userId);
    expect(decoded?.companyId).toBe(companyId);
    expect(decoded?.role).toBe("store_manager");

    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.invalid_signature`;
    expect(verifyJwt(tampered, secret)).toBeNull();
  });

  it("enforces role and site access rules cleanly", () => {
    const s1 = randomUUID();
    const s2 = randomUUID();
    const actor = {
      companyId: randomUUID(),
      userId: randomUUID(),
      role: "store_manager" as const,
      siteIds: [s1],
    };

    expect(() => requireRole(actor, ["store_manager", "administrator"], "Role required")).not.toThrow();
    expect(() => requireRole(actor, ["administrator"], "Forbidden for store manager")).toThrow(/Forbidden/);
    expect(() => requireSiteAccess(actor, s1)).not.toThrow();
    expect(() => requireSiteAccess(actor, s2)).toThrow(/access/i);
  });
});
