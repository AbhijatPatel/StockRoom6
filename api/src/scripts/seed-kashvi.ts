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
    {
      code: "KR-1055",
      name: "Teal Embroidered Palazzo Set",
      category: "Kurti Set",
      fabric: "Rayon Slub",
      supplier: "Jaipur Loom House",
      season: "AW26",
      defaultMrp: 2199,
      colours: [{ name: "Teal", firstReceiptAt: freshDate }],
    },
    {
      code: "KR-1104",
      name: "Mustard Block-Print Cotton Kurta",
      category: "Kurti",
      fabric: "Pure Cotton",
      supplier: "Indore Print Works",
      season: "AW26",
      defaultMrp: 1499,
      colours: [{ name: "Mustard", firstReceiptAt: agedDate }],
    },
    {
      code: "LG-201",
      name: "Crimson Bridal Zardozi Lehenga",
      category: "Lehenga",
      fabric: "Raw Silk",
      supplier: "Jaipur Bridal Loom",
      season: "WEDDING-26",
      defaultMrp: 18500,
      sorOnly: true,
      colours: [{ name: "Crimson", firstReceiptAt: freshDate }],
    },
    {
      code: "LG-208",
      name: "Ivory Mirrorwork Lehenga",
      category: "Lehenga",
      fabric: "Georgette",
      supplier: "Surat Zari Exports",
      season: "WEDDING-26",
      defaultMrp: 14900,
      sorOnly: true,
      colours: [{ name: "Ivory", firstReceiptAt: freshDate }],
    },
  ];

  const primaryVariants: Array<{ id: string; code: string; styleId: string }> = [];
  const variantByCode = new Map<string, string>();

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

        variantByCode.set(skuCode, variant.id);
        if (sc.code === "KR-1042") {
          primaryVariants.push({ id: variant.id, code: skuCode, styleId: style.id });
        }

        if (!("sorOnly" in sc && sc.sorOnly)) {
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
        } else {
          // Ensure SOR-only lehengas have 0 owned stock even if previously seeded
          const balances = await prisma.stockBalance.findMany({
            where: { companyId: company.id, skuId: variant.id, onHand: { gt: 0 } },
          });
          for (const bal of balances) {
            await prisma.$transaction(async (tx) => {
              await ledger.postMovement(tx, {
                companyId: company.id,
                skuId: variant.id,
                siteId: bal.siteId,
                type: "ADJUSTMENT",
                quantityDelta: -bal.onHand,
                reason: "sor-only-owned-cleanup",
                userId: adminUserId,
              });
            });
          }
        }
      }
    }
  }

  const kr1042MaroonM = variantByCode.get("KR-1042-MAROON-M");
  const kr1042MaroonL = variantByCode.get("KR-1042-MAROON-L");
  const lg201CrimsonM = variantByCode.get("LG-201-CRIMSON-M");
  const lg208IvoryL = variantByCode.get("LG-208-IVORY-L");

  const staffUser = await prisma.user.findUnique({
    where: { companyId_username: { companyId: company.id, username: "staff_s1" } },
  });
  const actorId = staffUser?.id ?? adminUserId;

  // 1. Seed 3-day Customer Hold at S1 (if none exists)
  if (kr1042MaroonM) {
    const existingHold = await prisma.customerHold.findFirst({
      where: { companyId: company.id, siteId: s1Id, skuId: kr1042MaroonM, status: "ACTIVE" },
    });
    if (!existingHold) {
      await prisma.$transaction(async (tx) => {
        await tx.customerHold.create({
          data: {
            companyId: company.id,
            siteId: s1Id,
            skuId: kr1042MaroonM,
            quantity: 1,
            customerName: "Meera Tiwari",
            customerPhone: "9826011223",
            placedByUserId: actorId,
            expiresAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
            status: "ACTIVE",
          },
        });
        await tx.stockBalance.updateMany({
          where: { companyId: company.id, siteId: s1Id, skuId: kr1042MaroonM },
          data: { onHold: { increment: 1 } },
        });
      });
    }
  }

  // 2. Seed Tailor Allocation at S1 (if none exists)
  if (kr1042MaroonL) {
    const existingTailor = await prisma.tailorAllocation.findFirst({
      where: { companyId: company.id, siteId: s1Id, skuId: kr1042MaroonL, status: "AT_TAILOR" },
    });
    if (!existingTailor) {
      await prisma.$transaction(async (tx) => {
        await tx.tailorAllocation.create({
          data: {
            companyId: company.id,
            siteId: s1Id,
            skuId: kr1042MaroonL,
            quantity: 1,
            tailorName: "Master Irfan (MG Road)",
            dueBackAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
            note: "Sleeve length alteration for festive order",
            allocatedByUserId: actorId,
            status: "AT_TAILOR",
          },
        });
        await tx.stockBalance.updateMany({
          where: { companyId: company.id, siteId: s1Id, skuId: kr1042MaroonL },
          data: { atTailor: { increment: 1 } },
        });
      });
    }
  }

  // 3. Seed Pending Blind Count at S1 (if none exists)
  if (kr1042MaroonM) {
    const existingCount = await prisma.countSession.findFirst({
      where: { companyId: company.id, siteId: s1Id, rackLabel: "Rack A-1" },
    });
    if (!existingCount) {
      await prisma.countSession.create({
        data: {
          companyId: company.id,
          siteId: s1Id,
          rackLabel: "Rack A-1",
          status: "PENDING_APPROVAL",
          countedByUserId: actorId,
          lines: {
            create: [
              {
                skuId: kr1042MaroonM,
                observedQuantity: 5,
                expectedQuantity: 4,
                difference: 1,
                reason: "MISCOUNT",
                reasonNote: "Found extra piece returned from display mannequin",
              },
            ],
          },
        },
      });
    }
  }

  // 4. Seed Open Store Stock Request (S2 -> GDN)
  if (kr1042MaroonM) {
    const existingReq = await prisma.stockRequest.findFirst({
      where: { companyId: company.id, fromSiteId: gdnId, toSiteId: s2Id, skuId: kr1042MaroonM },
    });
    if (!existingReq) {
      await prisma.stockRequest.create({
        data: {
          companyId: company.id,
          fromSiteId: gdnId,
          toSiteId: s2Id,
          skuId: kr1042MaroonM,
          quantityRequested: 3,
          status: "PENDING",
          note: "Weekend festive rush replenishment for Vijay Nagar",
          requestedByUserId: adminUserId,
        },
      });
    }
  }

  // 5. Seed Sale-or-Return (SOR) Lehenga Lots + Consignment Sale (15 Feb Return-Due)
  const sorDueDate = new Date("2027-02-15T00:00:00.000Z");
  if (lg201CrimsonM && lg208IvoryL) {
    const existingLot1 = await prisma.sorLot.findFirst({
      where: { companyId: company.id, skuId: lg201CrimsonM, supplier: "Jaipur Bridal Loom" },
    });
    if (!existingLot1) {
      const lot1 = await prisma.sorLot.create({
        data: {
          companyId: company.id,
          siteId: s1Id,
          skuId: lg201CrimsonM,
          supplier: "Jaipur Bridal Loom",
          season: "WEDDING-26",
          returnDueDate: sorDueDate,
          quantityReceived: 6,
          quantitySold: 2,
          quantityReturned: 0,
        },
      });
      await prisma.sorMovement.createMany({
        data: [
          {
            companyId: company.id,
            sorLotId: lot1.id,
            siteId: s1Id,
            skuId: lg201CrimsonM,
            type: "SOR_RECEIPT",
            quantityDelta: 6,
            reason: "Wedding season Sale-or-Return consignment receipt",
            reference: "CH-SOR-201",
            userId: adminUserId,
          },
          {
            companyId: company.id,
            sorLotId: lot1.id,
            siteId: s1Id,
            skuId: lg201CrimsonM,
            type: "SOR_SALE",
            quantityDelta: -2,
            reason: "Consignment bridal sale recorded at MG Road",
            reference: "POS-SOR-88",
            userId: actorId,
          },
        ],
      });
    }

    const existingLot2 = await prisma.sorLot.findFirst({
      where: { companyId: company.id, skuId: lg208IvoryL, supplier: "Surat Zari Exports" },
    });
    if (!existingLot2) {
      const lot2 = await prisma.sorLot.create({
        data: {
          companyId: company.id,
          siteId: gdnId,
          skuId: lg208IvoryL,
          supplier: "Surat Zari Exports",
          season: "WEDDING-26",
          returnDueDate: sorDueDate,
          quantityReceived: 5,
          quantitySold: 1,
          quantityReturned: 0,
        },
      });
      await prisma.sorMovement.createMany({
        data: [
          {
            companyId: company.id,
            sorLotId: lot2.id,
            siteId: gdnId,
            skuId: lg208IvoryL,
            type: "SOR_RECEIPT",
            quantityDelta: 5,
            reason: "Wedding season Sale-or-Return consignment receipt",
            reference: "CH-SOR-208",
            userId: adminUserId,
          },
          {
            companyId: company.id,
            sorLotId: lot2.id,
            siteId: gdnId,
            skuId: lg208IvoryL,
            type: "SOR_SALE",
            quantityDelta: -1,
            reason: "Consignment lehenga sale",
            reference: "POS-SOR-92",
            userId: actorId,
          },
        ],
      });
    }
  }

  // 6. Seed Sample Data Import Report (so Data Import history shows row outcomes)
  const existingImport = await prisma.importJob.findFirst({
    where: { companyId: company.id, fileName: "KASHVI_STOCK_DUMP_18NOV.xlsx" },
  });
  if (!existingImport) {
    await prisma.importJob.create({
      data: {
        companyId: company.id,
        fileName: "KASHVI_STOCK_DUMP_18NOV.xlsx",
        fileHash: "kashvi-seed-18nov-sample-hash-0001",
        status: "COMPLETED",
        totalRows: 3,
        loadedAsIsCount: 1,
        loadedCorrectedCount: 1,
        skippedCount: 1,
        createdByUserId: adminUserId,
        completedAt: new Date(),
        rows: {
          create: [
            {
              rowNumber: 1,
              rawStyleCode: "KR-1042",
              normalizedStyleCode: "KR-1042",
              rawColour: "Maroon",
              normalizedColour: "Maroon",
              rawSize: "M",
              normalizedSize: "M",
              outcome: "LOADED_AS_IS",
            },
            {
              rowNumber: 2,
              rawStyleCode: " kr-1088 ",
              normalizedStyleCode: "KR-1088",
              rawColour: "pista green",
              normalizedColour: "Pista",
              rawSize: "2XL",
              normalizedSize: "XXL",
              outcome: "LOADED_CORRECTED",
              correctionsApplied: ["trimmed style code", "normalized colour", "mapped 2XL to XXL"],
            },
            {
              rowNumber: 3,
              rawStyleCode: "KR-9999",
              normalizedStyleCode: null,
              rawColour: "",
              normalizedColour: null,
              rawSize: "L",
              normalizedSize: "L",
              outcome: "SKIPPED",
              reason: "Blank colour or negative stock row excluded",
            },
          ],
        },
      },
    });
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
