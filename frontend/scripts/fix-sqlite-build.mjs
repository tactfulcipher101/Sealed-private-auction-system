// The wallet uses sqlite's SAHPool storage. Turbopack cannot build the other OPFS worker, so remove it and switch that mode off.
import { readFileSync, writeFileSync } from "node:fs";

const filePath = "node_modules/@aztec-labs/sqlite3mc-wasm/vendor/jswasm/sqlite3.mjs";
let source = readFileSync(filePath, "utf8");

function replaceOnce(targets, replacement) {
  if (source.includes(replacement)) return;
  const target = targets.find((candidate) => source.split(candidate).length === 2);
  if (!target) throw new Error("sqlite3.mjs changed, check this fix");
  source = source.replace(target, () => replacement);
}

replaceOnce(
  [
    "new Worker(new URL(/* turbopackIgnore: true */ proxyUri, import.meta.url));",
    "new Worker(new URL(proxyUri, import.meta.url));",
  ],
  '(() => { throw new Error("OPFS async worker is not bundled"); })();',
);
// Isolation wakes both OPFS modes, which crashed storage. The wallet only needs SAHPool.
replaceOnce(["if( !sqlite3.opfs || sqlite3.config.disable?.vfs?.opfs ){"], "if( true /* opfs off */ ){");
replaceOnce(["if( !sqlite3.opfs || sqlite3.config.disable?.vfs?.['opfs-wl'] ){"], "if( true /* opfs-wl off */ ){");
writeFileSync(filePath, source);
