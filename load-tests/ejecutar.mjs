// Uso: node ejecutar.mjs <compra|carrito|limite> [usuarios] [nombre del resultado]
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { startEnvironment } from "./entorno.mjs";
import { runK6 } from "./k6.mjs";

const [scenario, users = scenario === "limite" ? "1" : "100", name = scenario] =
  process.argv.slice(2);
const script = fileURLToPath(new URL(`escenarios/${scenario}.js`, import.meta.url));

if (!scenario || !existsSync(script)) {
  console.error("Uso: node ejecutar.mjs <compra|carrito|limite> [usuarios] [nombre]");
  process.exit(1);
}

console.log("Preparando bases de datos y API locales...");
const environment = await startEnvironment();

try {
  process.exitCode = await runK6(scenario, {
    url: environment.url,
    users,
    resultFile: new URL(`resultados/${name}.json`, import.meta.url),
  });

  // k6 solo ve las respuestas: los duplicados se cuentan en la base de datos
  if (scenario === "carrito") {
    const { rows } = await environment.db.query(
      `SELECT count(*)::int AS carritos, count(DISTINCT user_id)::int AS usuarios
       FROM carts WHERE status = 'ACTIVE'`,
    );
    const [{ carritos, usuarios }] = rows;
    console.log(`Base de datos: ${carritos} carritos activos para ${usuarios} usuarios`);
    if (usuarios === 0 || carritos !== usuarios) process.exitCode = 1;
  }
} finally {
  await environment.stop();
}
