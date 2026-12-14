import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { Request } from "express";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errors.js";
import type { AppRole, AuthContext, IAuthContext } from "../transfers/contracts.js";

const validRoles = new Set<AppRole>([
  "administrator",
  "godown_in_charge",
  "merchandiser",
  "store_manager",
  "store_staff",
  "viewer",
]);

export const APP_ROLES: readonly AppRole[] = [...validRoles];

export function hashPassword(plainText: string): string {
  if (plainText.length < 6) {
    throw new AppError(400, "WEAK_PASSWORD", "Password must be at least 6 characters.");
  }
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(plainText, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainText: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }
  const actual = scryptSync(plainText, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

function parseExpiresInSeconds(value: string): number {
  const trimmed = value.trim().toLowerCase();
  const match = /^(\d+)([smhd])?$/.exec(trimmed);
  if (!match) return 12 * 3600;
  const amount = Number(match[1]);
  switch (match[2]) {
    case "s":
      return amount;
    case "m":
      return amount * 60;
    case "d":
      return amount * 86400;
    case "h":
    default:
      return amount * 3600;
  }
}

function resolveJwtSecret(explicitSecret?: string): string {
  const secret = explicitSecret ?? env.JWT_SECRET;
  if (secret && secret.length >= 16) {
    return secret;
  }
  if (env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET (min 16 chars) is required in production.");
  }
  return "stockroom-local-development-jwt-secret";
}

function base64UrlEncode(input: Buffer | string): string {
  const buffer = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buffer.toString("base64url");
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

export interface JwtClaims {
  sub: string;
  companyId: string;
  role: AppRole;
  username: string;
  name: string;
  iat: number;
  exp: number;
}

export function signJwt(
  claims: Omit<JwtClaims, "iat" | "exp">,
  options: { secret?: string; expiresIn?: string } = {},
): string {
  const secret = resolveJwtSecret(options.secret);
  const now = Math.floor(Date.now() / 1000);
  const ttlSeconds = parseExpiresInSeconds(options.expiresIn ?? env.JWT_EXPIRES_IN);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      ...claims,
      iat: now,
      exp: now + ttlSeconds,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = createHmac("sha256", secret).update(signingInput).digest("base64url");
  return `${signingInput}.${signature}`;
}

export function verifyJwt(token: string, explicitSecret?: string): JwtClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) return null;

  const secret = resolveJwtSecret(explicitSecret);
  const signingInput = `${headerPart}.${payloadPart}`;
  const expectedSig = createHmac("sha256", secret).update(signingInput).digest();
  let actualSig: Buffer;
  try {
    actualSig = base64UrlDecode(signaturePart);
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(payloadPart).toString("utf8")) as Partial<JwtClaims>;
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof parsed.sub !== "string" ||
      typeof parsed.companyId !== "string" ||
      typeof parsed.role !== "string" ||
      !validRoles.has(parsed.role as AppRole) ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= now
    ) {
      return null;
    }
    return parsed as JwtClaims;
  } catch {
    return null;
  }
}

export interface LoginResult {
  token: string;
  user: {
    id: string;
    companyId: string;
    companyName: string;
    companyCode: string | null;
    username: string;
    name: string;
    role: AppRole;
    siteIds: string[];
  };
}

export class AuthService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly jwtSecret?: string,
  ) {}

  async login(input: {
    username: string;
    password: string;
    companyCode?: string;
    companyId?: string;
  }): Promise<LoginResult> {
    const username = input.username.trim().toLowerCase();
    const companyCode = input.companyCode?.trim().toUpperCase();

    const explicitTenantFilter = Boolean(input.companyId || companyCode);
    const users = await this.prisma.user.findMany({
      where: {
        username,
        ...(input.companyId ? { companyId: input.companyId } : {}),
        ...(companyCode
          ? { company: { code: companyCode } }
          : explicitTenantFilter
            ? {}
            : { company: { isActive: true } }),
      },
      include: {
        company: true,
        siteAccesses: { select: { siteId: true } },
      },
      take: 2,
    });

    if (users.length === 0) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid username or password.");
    }
    if (users.length > 1) {
      throw new AppError(
        400,
        "COMPANY_CODE_REQUIRED",
        "Multiple companies match this username; provide a companyCode.",
      );
    }

    const user = users[0];
    if (!verifyPassword(input.password, user.passwordHash)) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid username or password.");
    }
    if (!user.isActive || !user.company.isActive) {
      throw new AppError(403, "ACCOUNT_DISABLED", "This user account has been deactivated.");
    }
    if (!validRoles.has(user.role as AppRole)) {
      throw new AppError(403, "INVALID_ROLE", "User role is not permitted.");
    }

    const role = user.role as AppRole;
    const siteIds = user.siteAccesses.map((access) => access.siteId);
    const token = signJwt(
      {
        sub: user.id,
        companyId: user.companyId,
        role,
        username: user.username,
        name: user.name,
      },
      { secret: this.jwtSecret },
    );

    return {
      token,
      user: {
        id: user.id,
        companyId: user.companyId,
        companyName: user.company.name,
        companyCode: user.company.code,
        username: user.username,
        name: user.name,
        role,
        siteIds,
      },
    };
  }

  async resolveAuthContextFromToken(token: string): Promise<AuthContext | null> {
    const claims = verifyJwt(token, this.jwtSecret);
    if (!claims) {
      return null;
    }
    const user = await this.prisma.user.findFirst({
      where: { id: claims.sub, companyId: claims.companyId },
      include: {
        company: { select: { isActive: true } },
        siteAccesses: { select: { siteId: true } },
      },
    });
    if (!user || !user.isActive || !user.company.isActive) {
      return null;
    }
    if (!validRoles.has(user.role as AppRole)) {
      return null;
    }
    return {
      companyId: user.companyId,
      userId: user.id,
      role: user.role as AppRole,
      siteIds: user.siteAccesses.map((access) => access.siteId),
    };
  }
}

export class JwtAuthContext implements IAuthContext {
  private readonly authService: AuthService;

  constructor(
    prisma: PrismaClient,
    private readonly fallback?: IAuthContext,
    jwtSecret?: string,
  ) {
    this.authService = new AuthService(prisma, jwtSecret);
  }

  async resolve(request: Request): Promise<AuthContext | null> {
    const header =
      request.headers?.authorization ??
      (typeof request.header === "function" ? request.header("authorization") : undefined);
    if (header && header.toLowerCase().startsWith("bearer ")) {
      const token = header.slice(7).trim();
      if (!token) return null;
      return this.authService.resolveAuthContextFromToken(token);
    }

    if (this.fallback) {
      return this.fallback.resolve(request);
    }
    return null;
  }
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.authorization;
  if (!header || !header.toLowerCase().startsWith("bearer ")) {
    return null;
  }
  const token = header.slice(7).trim();
  return token || null;
}

export function requireRole(actor: AuthContext, allowed: readonly AppRole[], message: string): void {
  if (!allowed.includes(actor.role)) {
    throw new AppError(403, "FORBIDDEN", message);
  }
}

export function requireSiteAccess(actor: AuthContext, siteId: string): void {
  if (!actor.siteIds.includes(siteId)) {
    throw new AppError(403, "SITE_ACCESS_DENIED", "You do not have access to this site.");
  }
}
