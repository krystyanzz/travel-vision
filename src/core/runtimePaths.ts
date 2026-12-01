import os from "node:os";
import path from "node:path";

/**
 * Diretório de cache gravável em tempo de execução.
 * Na Vercel, `process.cwd()` (/var/task) é somente leitura; usamos `os.tmpdir()` (/tmp).
 */
export function runtimeCacheDir(subdir: string, env: Record<string, string | undefined> = process.env): string {
  const base = env.VERCEL ? path.join(os.tmpdir(), "travel-vision-cache") : path.join(process.cwd(), ".cache");
  return path.join(base, subdir);
}
