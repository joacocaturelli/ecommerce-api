import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DATA, PASSWORD } from "./entorno.mjs";

// Ejecuta un escenario de k6 y devuelve su código de salida
export const runK6 = (scenario, { url, users, resultFile, quiet = false }) =>
  new Promise((resolve, reject) => {
    const script = fileURLToPath(new URL(`escenarios/${scenario}.js`, import.meta.url));
    const k6 = spawn(process.env.K6_BIN ?? "k6", ["run", "--quiet", script], {
      stdio: quiet ? ["ignore", "ignore", "inherit"] : "inherit",
      env: {
        ...process.env,
        K6_NO_USAGE_REPORT: "true",
        BASE_URL: url,
        USERS: users,
        PASSWORD,
        ACCOUNTS: String(DATA.users),
        RESULT_FILE: fileURLToPath(resultFile),
      },
    });
    k6.once("error", (error) =>
      reject(error.code === "ENOENT" ? new Error("No encuentro k6. Mira el README.") : error),
    );
    k6.once("exit", (code) => resolve(code ?? 1));
  });
