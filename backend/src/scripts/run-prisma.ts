import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: resolve(process.cwd(), ".env") });
dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prismaArgs = process.argv.slice(2);
if (prismaArgs.length === 0) {
  console.error("Usage: tsx src/scripts/run-prisma.ts <prisma-args...>");
  process.exit(1);
}

const bin = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(bin, ["prisma", ...prismaArgs], {
  stdio: "inherit",
  env: process.env,
  shell: process.platform === "win32",
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
