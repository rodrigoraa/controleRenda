import "dotenv/config";
import { readConfig } from "./config";
import { createPool, migrate } from "./db";
import { createServer } from "./app";
import { createBankFeed, readBankConfig } from "./bank-feed";
import { recordBankPurchases } from "./bank-purchase-queue";
import { LedgerRepository } from "./ledger-repository";
const config = readConfig(),
  pool = createPool(config.DATABASE_URL, config.PG_POOL_MAX);
let app: Awaited<ReturnType<typeof createServer>> | undefined;
try {
  await migrate(pool);
  const ledger = process.env.FINANCE_LEGACY_MODE === "true" ? undefined : new LedgerRepository(pool);
  let bankFeed: ReturnType<typeof createBankFeed> | undefined;
  try {
    const bankConfig = readBankConfig(process.env);
    if (bankConfig) {
      if (!config.APP_ORIGIN.startsWith("https://")) throw new Error();
      bankFeed = createBankFeed(bankConfig,
        ledger ? undefined : (purchases) => recordBankPurchases(pool, bankConfig.ownerEmail, purchases),
        ledger && ((data, unavailable) => ledger.import(bankConfig.ownerEmail, data, unavailable)),
      );
    }
  } catch {
    console.warn(
      "Contas bancárias desativadas. Confira a configuração do MeuPluggy.",
    );
  }
  app = await createServer(config, pool, bankFeed, ledger);
  const stop = async () => {
    await app?.close();
    await pool.end();
  };
  process.once("SIGTERM", () => {
    void stop();
  });
  process.once("SIGINT", () => {
    void stop();
  });
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (error) {
  console.error(
    "Não foi possível iniciar o servidor.",
    error instanceof Error ? error.message : "Erro interno.",
  );
  await app?.close();
  await pool.end();
  process.exitCode = 1;
}
