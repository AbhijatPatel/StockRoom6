import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { APP_ROLES, hashPassword } from "../modules/auth/auth.service.js";
import type { AppRole } from "../modules/transfers/contracts.js";

dotenv.config({ path: resolve(process.cwd(), ".env") });
dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();

async function main() {
  const [rawUsername, rawPassword, rawRole = "administrator", ...rawNameParts] = process.argv.slice(2);
  const rawName = rawNameParts.join(" ").replace(/\^"/g, '"').replace(/^"|"$/g, "");
  if (!rawUsername || !rawPassword) {
    console.error(
      "Usage: npm run user:create --workspace backend -- <username> <password> [role] [fullName]",
    );
    process.exitCode = 1;
    return;
  }

  const username = rawUsername.trim().toLowerCase();
  const role = rawRole.trim() as AppRole;
  if (!APP_ROLES.includes(role)) {
    console.error(`Invalid role '${role}'. Allowed: ${APP_ROLES.join(", ")}`);
    process.exitCode = 1;
    return;
  }

  const company = await prisma.company.findFirst({
    where: { code: "KASHVI", isActive: true },
    include: { sites: { where: { isActive: true }, select: { id: true } } },
  });
  if (!company) {
    console.error("Company 'KASHVI' not found. Run 'npm run seed --workspace backend' first.");
    process.exitCode = 1;
    return;
  }

  const passwordHash = hashPassword(rawPassword);
  const name = rawName?.trim() || username;
  const existing = await prisma.user.findUnique({
    where: { companyId_username: { companyId: company.id, username } },
  });

  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: { name, role, passwordHash, isActive: true },
      })
    : await prisma.user.create({
        data: {
          companyId: company.id,
          username,
          name,
          passwordHash,
          role,
          isActive: true,
        },
      });

  for (const site of company.sites) {
    await prisma.userSiteAccess.upsert({
      where: {
        companyId_userId_siteId: {
          companyId: company.id,
          userId: user.id,
          siteId: site.id,
        },
      },
      create: { companyId: company.id, userId: user.id, siteId: site.id },
      update: {},
    });
  }

  console.log(
    `User '${user.username}' (${user.role}) saved for company ${company.code} with access to ${company.sites.length} site(s).`,
  );
}

main()
  .catch((err) => {
    console.error("Failed to create user:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
