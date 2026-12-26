// Compara GET /api/orders sin y con los índices de pedidos, sobre los mismos datos.
// Alterna las dos versiones varias veces para que ninguna salga favorecida.
// Uso: node comparar-indices.mjs   (PEDIDOS_POR_USUARIO=100 para más datos)
import { readFile, writeFile } from "node:fs/promises";
import { runK6 } from "./k6.mjs";
import { DATA, startEnvironment } from "./entorno.mjs";

const ROUNDS = 3;
const migration = await readFile(
  new URL("../prisma/migrations/20261226200000_add_order_indexes/migration.sql", import.meta.url),
  "utf8",
);
const orders = DATA.users * DATA.ordersPerUser;
const resultUrl = (name) => new URL(`resultados/${name}.json`, import.meta.url);
const tempUrl = new URL(".datos/ronda.json", import.meta.url);

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

console.log(`Preparando ${orders} pedidos...`);
const { url, db, stop } = await startEnvironment();

try {
  const rounds = { sinIndices: [], conIndices: [] };

  for (let round = 0; round < ROUNDS; round += 1) {
    for (const version of Object.keys(rounds)) {
      await db.query(
        'DROP INDEX IF EXISTS "orders_user_id_created_at_idx"; DROP INDEX IF EXISTS "order_items_order_id_idx"',
      );
      if (version === "conIndices") await db.query(migration);
      await db.query("ANALYZE");

      const code = await runK6("pedidos", { url, users: "50", resultFile: tempUrl, quiet: true });
      const { metricas } = JSON.parse(await readFile(tempUrl, "utf8"));
      const { med, "p(95)": p95 } = metricas["http_req_duration{name:pedidos}"];
      const result = {
        med,
        p95,
        errores: metricas.http_req_failed.rate,
        comprobaciones: metricas.checks.rate,
        descartadas: metricas.dropped_iterations?.count ?? 0,
      };
      rounds[version].push(result);
      console.log(version, result);
      // El umbral de latencia no se exige aquí, pero las respuestas deben ser correctas
      if (code !== 0) throw new Error("La ronda tiene errores");
    }
  }

  const summary = Object.fromEntries(
    Object.entries(rounds).map(([version, results]) => [
      version,
      { med: median(results.map((r) => r.med)), p95: median(results.map((r) => r.p95)) },
    ]),
  );
  const reduction = (key) =>
    Math.round((1 - summary.conIndices[key] / summary.sinIndices[key]) * 1000) / 10;
  const result = {
    fecha: new Date().toISOString(),
    pedidos: orders,
    medianaDeLasRondas: summary,
    reduccionPorcentaje: { med: reduction("med"), p95: reduction("p95") },
    rondas: rounds,
  };

  await writeFile(resultUrl(`indices-${orders}`), `${JSON.stringify(result, null, 2)}\n`);
  console.log(result.medianaDeLasRondas, result.reduccionPorcentaje);
} finally {
  await stop();
}
