import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";

describe("API health", () => {
  const app = createApp();

  it.each(["/health", "/api/v1/health"])("returns 200 at %s", async (path) => {
    const res = await request(app).get(path);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("stockroom-api");
    expect(typeof res.body.timestamp).toBe("string");
  });

  it("allows the staged frontend and local Vite origins", async () => {
    const frontendUrl = "https://stockroom6-test.onrender.com";
    const originalUrl = env.FRONTEND_URL;
    env.FRONTEND_URL = frontendUrl;
    try {
      const stagingApp = createApp();
      for (const origin of [frontendUrl, "http://localhost:5173"]) {
        const response = await request(stagingApp).get("/health").set("Origin", origin);
        expect(response.headers["access-control-allow-origin"]).toBe(origin);
      }
      const response = await request(stagingApp)
        .get("/health")
        .set("Origin", "https://unrelated.example");
      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    } finally {
      env.FRONTEND_URL = originalUrl;
    }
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
