import "dotenv/config";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../modules/auth/auth.service.js";
import { LedgerService } from "../modules/ledger/ledger.service.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();
const ledger = new LedgerService(prisma);

const KASHVI_SITES = [
  { code: "GDN", name: "Palda Godown", type: "GODOWN" },
  { code: "S1", name: "MG Road Flagship Store", type: "STORE" },
  { code: "S2", name: "Vijay Nagar Store", type: "STORE" },
  { code: "S3", name: "Sapna Sangeeta Store", type: "STORE" },
  { code: "S4", name: "Rajwada Ethnic Store", type: "STORE" },
  { code: "S5", name: "Treasure Island Mall Store", type: "STORE" },
  { code: "OUT", name: "Dewas Naka Outlet", type: "OUTLET" },
] as const;

const SIZES = ["S", "M", "L", "XL", "XXL"] as const;

async function main() {
  const company = await prisma.company.upsert({
    where: { code: "KASHVI" },
    create: {
      code: "KASHVI",
      name: "Kashvi Apparel Retail",
      isActive: true,
    },
    update: { name: "Kashvi Apparel Retail", isActive: true },
  });

  const siteByCode = new Map<string, { id: string; code: string; name: string }>();
  for (const s of KASHVI_SITES) {
    const site = await prisma.site.upsert({
      where: {
        companyId_code: { companyId: company.id, code: s.code },
      },
      create: {
        companyId: company.id,
        code: s.code,
        name: s.name,
        type: s.type,
        isActive: true,
      },
      update: { name: s.name, type: s.type, isActive: true },
    });
    siteByCode.set(s.code, { id: site.id, code: s.code, name: site.name });

    for (const rackName of ["Rack A-1", "Rack B-1"]) {
      await prisma.location.upsert({
        where: {
          companyId_siteId_name: {
            companyId: company.id,
            siteId: site.id,
            name: rackName,
          },
        },
        create: {
          companyId: company.id,
          siteId: site.id,
          name: rackName,
          type: "RACK",
          isActive: true,
        },
        update: { isActive: true },
      });
    }
  }

  const allSiteIds = [...siteByCode.values()].map((s) => s.id);
  const gdnId = siteByCode.get("GDN")!.id;
  const s1Id = siteByCode.get("S1")!.id;
  const s2Id = siteByCode.get("S2")!.id;
  const outId = siteByCode.get("OUT")!.id;

  const explicitSeedPw = process.env.SEED_DEFAULT_PASSWORD?.trim();
  const seedPassword = explicitSeedPw || "Kashvi@2026";
  const customAdminUsername = process.env.SEED_ADMIN_USERNAME?.trim().toLowerCase();
  const usersToSeed = [
    { username: "admin", name: "Nikhil Jain (Admin)", role: "administrator", sites: allSiteIds },
    ...(customAdminUsername && customAdminUsername !== "admin"
      ? [{ username: customAdminUsername, name: `${customAdminUsername} (Admin)`, role: "administrator", sites: allSiteIds }]
      : []),
    { username: "godown", name: "Rajesh Sharma (Palda Godown)", role: "godown_in_charge", sites: allSiteIds },
    { username: "merch", name: "Ananya Verma (Merchandiser)", role: "merchandiser", sites: allSiteIds },
    { username: "mgr_s1", name: "Pooja Gupta (MG Road Mgr)", role: "store_manager", sites: [s1Id] },
    { username: "staff_s1", name: "Ravi Chouhan (MG Road Staff)", role: "store_staff", sites: [s1Id] },
    { username: "viewer", name: "Audit Viewer", role: "viewer", sites: allSiteIds },
  ];

  const passwordHash = hashPassword(seedPassword);
  let adminUserId = "";

  for (const u of usersToSeed) {
    const existing = await prisma.user.findUnique({
      where: { companyId_username: { companyId: company.id, username: u.username } },
    });
    const user = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: {
            name: u.name,
            role: u.role,
            isActive: true,
            ...(explicitSeedPw ? { passwordHash } : {}),
          },
        })
      : await prisma.user.create({
          data: {
            companyId: company.id,
            username: u.username,
            name: u.name,
            passwordHash,
            role: u.role,
            isActive: true,
          },
        });

    if (u.username === "admin") {
      adminUserId = user.id;
    }

    for (const sId of u.sites) {
      await prisma.userSiteAccess.upsert({
        where: {
          companyId_userId_siteId: {
            companyId: company.id,
            userId: user.id,
            siteId: sId,
          },
        },
        create: { companyId: company.id, userId: user.id, siteId: sId },
        update: {},
      });
    }
  }

  const agedDate = new Date(Date.now() - 105 * 24 * 60 * 60 * 1000);
  const freshDate = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

  const stylesConfig = [
    {
      code: "KR-1042",
      name: "Chanderi Festive Anarkali Set",
      category: "Kurti Set",
      fabric: "Chanderi Silk",
      supplier: "Jaipur Loom House",
      season: "AW26",
      defaultMrp: 2499,
      colours: [
        { name: "Maroon", firstReceiptAt: agedDate },
        { name: "Navy", firstReceiptAt: freshDate },
      ],
    },
    {
      code: "KR-1088",
      name: "Mulmul Printed Straight Kurti",
      category: "Kurti",
      fabric: "Cotton Mulmul",
      supplier: "Indore Print Works",
      season: "SS26",
      defaultMrp: 1299,
      colours: [{ name: "Pista", firstReceiptAt: freshDate }],
    },
  ];

  const primaryVariants: Array<{ id: string; code: string; styleId: string }> = [];

  for (const sc of stylesConfig) {
    const style = await prisma.style.upsert({
      where: { companyId_code: { companyId: company.id, code: sc.code } },
      create: {
        companyId: company.id,
        code: sc.code,
        name: sc.name,
        category: sc.category,
        fabric: sc.fabric,
        supplier: sc.supplier,
        season: sc.season,
        defaultMrp: sc.defaultMrp,
        ageingThresholdDays: 90,
      },
      update: {
        name: sc.name,
        category: sc.category,
        fabric: sc.fabric,
        supplier: sc.supplier,
        season: sc.season,
        defaultMrp: sc.defaultMrp,
      },
    });

    await prisma.setDefinition.upsert({
      where: {
        companyId_styleId_code: {
          companyId: company.id,
          styleId: style.id,
          code: "SET-8PC",
        },
      },
      create: {
        companyId: company.id,
        styleId: style.id,
        code: "SET-8PC",
        name: `${sc.code} Standard Set (1-2-2-2-1)`,
        sizeRatio: { S: 1, M: 2, L: 2, XL: 2, XXL: 1 },
        isActive: true,
      },
      update: { isActive: true },
    });

    for (const c of sc.colours) {
      for (const sz of SIZES) {
        const skuCode = `${sc.code}-${c.name.toUpperCase()}-${sz}`;
        const variant = await prisma.itemVariant.upsert({
          where: {
            companyId_styleId_colour_size: {
              companyId: company.id,
              styleId: style.id,
              colour: c.name,
              size: sz,
            },
          },
          create: {
            companyId: company.id,
            styleId: style.id,
            code: skuCode,
            colour: c.name,
            size: sz,
            mrp: sc.defaultMrp,
            firstReceiptAt: c.firstReceiptAt,
          },
          update: {
            firstReceiptAt: c.firstReceiptAt,
            mrp: sc.defaultMrp,
          },
        });

        if (sc.code === "KR-1042") {
          primaryVariants.push({ id: variant.id, code: skuCode, styleId: style.id });
        }

        const existingOpening = await prisma.stockMovement.findFirst({
          where: {
            companyId: company.id,
            skuId: variant.id,
            type: "OPENING",
            reason: "kashvi-seed-opening",
          },
        });
        if (!existingOpening) {
          await prisma.$transaction(async (tx) => {
            await ledger.openingMovement(tx, {
              companyId: company.id,
              skuId: variant.id,
              siteId: gdnId,
              quantityDelta: 12,
              reason: "kashvi-seed-opening",
              userId: adminUserId,
            });
            await ledger.openingMovement(tx, {
              companyId: company.id,
              skuId: variant.id,
              siteId: s1Id,
              quantityDelta: 4,
              reason: "kashvi-seed-opening",
              userId: adminUserId,
            });
            await ledger.openingMovement(tx, {
              companyId: company.id,
              skuId: variant.id,
              siteId: s2Id,
              quantityDelta: 3,
              reason: "kashvi-seed-opening",
              userId: adminUserId,
            });
            await ledger.openingMovement(tx, {
              companyId: company.id,
              skuId: variant.id,
              siteId: outId,
              quantityDelta: 2,
              reason: "kashvi-seed-opening",
              userId: adminUserId,
            });
          });
        }
      }
    }
  }

  console.log("Kashvi seed complete.");
  console.log(`Company ID: ${company.id}`);
  console.log(
    "Sites:",
    [...siteByCode.values()].map((s) => `${s.code}=${s.id}`).join(", "),
  );
  if (primaryVariants[0]) {
    console.log(`Primary style ID (KR-1042): ${primaryVariants[0].styleId}`);
    console.log(`Sample SKU (${primaryVariants[0].code}): ${primaryVariants[0].id}`);
  }
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
