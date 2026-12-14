import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function seedIntactSets(input: {
  companyId: string;
  siteId: string;
  setDefinitionId: string;
  intactSets: number;
}): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "set_count_balances" (
      "id",
      "company_id",
      "site_id",
      "set_definition_id",
      "intact_sets",
      "updated_at"
    )
    VALUES (
      ${randomUUID()}::uuid,
      ${input.companyId}::uuid,
      ${input.siteId}::uuid,
      ${input.setDefinitionId}::uuid,
      ${input.intactSets},
      CURRENT_TIMESTAMP
    )
  `;
}

describe("set inventory persistence", () => {
  it("seeds intact sets and rejects a negative balance", async () => {
    const companyId = randomUUID();
    const siteId = randomUUID();
    const setDefinitionId = randomUUID();

    await prisma.setDefinition.create({
      data: {
        id: setDefinitionId,
        companyId,
        styleId: randomUUID(),
        code: "RATIO-SET",
        name: "Ratio set",
        sizeRatio: { S: 1, M: 2, L: 2, XL: 2, XXL: 1 },
      },
    });

    await seedIntactSets({ companyId, siteId, setDefinitionId, intactSets: 2 });

    await expect(
      prisma.$executeRaw`
        UPDATE "set_count_balances"
        SET "intact_sets" = -1
        WHERE "company_id" = ${companyId}::uuid
          AND "site_id" = ${siteId}::uuid
          AND "set_definition_id" = ${setDefinitionId}::uuid
      `,
    ).rejects.toThrow();
  });

  it("allows BROKEN events with actor and time, but rejects updates and deletes", async () => {
    const companyId = randomUUID();
    const siteId = randomUUID();
    const setDefinitionId = randomUUID();
    const userId = randomUUID();
    const eventId = randomUUID();

    await prisma.setDefinition.create({
      data: {
        id: setDefinitionId,
        companyId,
        styleId: randomUUID(),
        code: "AUDIT-SET",
        name: "Audit set",
        sizeRatio: { S: 1, M: 1 },
      },
    });

    const inserted = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "set_events" (
        "id",
        "company_id",
        "site_id",
        "set_definition_id",
        "event_type",
        "sets_delta",
        "user_id",
        "reason"
      )
      VALUES (
        ${eventId}::uuid,
        ${companyId}::uuid,
        ${siteId}::uuid,
        ${setDefinitionId}::uuid,
        'BROKEN',
        -1,
        ${userId}::uuid,
        'One set separated for repair'
      )
      RETURNING "id"
    `;

    expect(inserted).toEqual([{ id: eventId }]);

    await expect(
      prisma.$executeRaw`
        UPDATE "set_events"
        SET "reason" = 'changed'
        WHERE "id" = ${eventId}::uuid
      `,
    ).rejects.toThrow("append-only");

    await expect(
      prisma.$executeRaw`
        DELETE FROM "set_events"
        WHERE "id" = ${eventId}::uuid
      `,
    ).rejects.toThrow("append-only");

    const persisted = await prisma.$queryRaw<
      Array<{ userId: string; createdAt: Date }>
    >`
      SELECT "user_id" AS "userId", "created_at" AS "createdAt"
      FROM "set_events"
      WHERE "id" = ${eventId}::uuid
    `;

    expect(persisted).toHaveLength(1);
    expect(persisted[0].userId).toBe(userId);
    expect(persisted[0].createdAt).toBeInstanceOf(Date);
  });
});
