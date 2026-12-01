import { loadEnvConfig } from "@next/env";
import { Pool } from "pg";
import { createPostgresApiClientStore, generateApiKey, type ApiPlan } from "../src/core/api-v1/auth";

const PLANS: Record<ApiPlan, { rpm: number; daily: number }> = {
  free: { rpm: 30, daily: 500 },
  pro: { rpm: 120, daily: 5_000 },
  partner: { rpm: 300, daily: 50_000 },
};

function readArg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  loadEnvConfig(process.cwd());
  const url = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_DIRECT_URL ou DATABASE_URL não configurada.");

  const name = (readArg("--name") ?? "Travel Vision Client").trim();
  const planArg = (readArg("--plan") ?? "pro").trim().toLowerCase() as ApiPlan;
  if (!(planArg in PLANS)) {
    throw new Error("Plano inválido. Use: free | pro | partner.");
  }
  const allowSynthetic = process.argv.includes("--allow-synthetic");
  const limits = PLANS[planArg];
  const { rawKey, keyPrefix, keyHash } = generateApiKey("tv_live_");

  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const store = createPostgresApiClientStore(pool);
    const created = await store.insert({
      name,
      keyPrefix,
      keyHash,
      plan: planArg,
      rpmLimit: limits.rpm,
      dailyLimit: limits.daily,
      allowSynthetic,
      isActive: true,
    });
    console.log("API key criada com sucesso (guarde agora; o segredo não pode ser recuperado depois):");
    console.log(JSON.stringify({
      id: created.id,
      name: created.name,
      plan: created.plan,
      rpmLimit: created.rpmLimit,
      dailyLimit: created.dailyLimit,
      keyPrefix: created.keyPrefix,
      apiKey: rawKey,
    }, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Falha ao criar API key:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
