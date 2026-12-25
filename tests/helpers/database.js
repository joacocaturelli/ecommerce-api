import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const migrationsUrl = new URL("../../prisma/migrations/", import.meta.url);

const getFreePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

// Levanta un Postgres en memoria con las migraciones reales del proyecto
export const startDatabase = async () => {
  const db = await PGlite.create();
  const entries = await readdir(migrationsUrl, { withFileTypes: true });
  const migrations = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  for (const name of migrations.sort()) {
    await db.exec(await readFile(new URL(`${name}/migration.sql`, migrationsUrl), "utf8"));
  }

  const port = await getFreePort();
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 20 });
  await server.start();

  process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`;

  return {
    stop: async () => {
      await server.stop();
      await db.close();
    },
  };
};
