import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

describe("GET /api/v1/health", () => {
  const app = createApp();

  it("returns 200 and service status", async () => {
    const res = await request(app).get("/api/v1/health");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("stockroom-api");
    expect(typeof res.body.timestamp).toBe("string");
  });

  it("returns standard error JSON on unknown routes", async () => {
    const res = await request(app).get("/api/v1/unknown");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "Route not found: GET /api/v1/unknown",
      },
    });
  });
});
