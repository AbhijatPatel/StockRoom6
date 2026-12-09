import { PrismaClient } from "@prisma/client";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { createDevelopmentTransferDependencies } from "./modules/transfers/development-adapters.js";

const prisma = new PrismaClient();
const app = createApp(createDevelopmentTransferDependencies(prisma));

app.listen(env.PORT, () => {
  console.log(`StockRoom API listening on http://localhost:${env.PORT}`);
});
