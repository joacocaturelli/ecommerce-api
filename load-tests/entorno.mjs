// Levanta la API en local con un PostgreSQL y un MongoDB reales pero desechables.
// Nunca usa el .env del proyecto ni las bases de datos de producción.
import { spawn } from "node:child_process";
import { readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import { MongoMemoryServer } from "mongodb-memory-server";

// bcrypt y mongoose son los del propio backend
const require = createRequire(new URL("../package.json", import.meta.url));
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");

const API_PORT = 4100;
const PG_PORT = 54329;

const folder = fileURLToPath(new URL(".", import.meta.url));
const dataDir = fileURLToPath(new URL(".datos/postgres", import.meta.url));
const serverFile = fileURLToPath(new URL("../src/server.js", import.meta.url));
const migrationsUrl = new URL("../prisma/migrations/", import.meta.url);

// Volumen de datos de la prueba
export const DATA = {
  users: 2000,
  products: 53,
  ordersPerUser: Number(process.env.PEDIDOS_POR_USUARIO ?? 10),
  reviewsPerProduct: 20,
};
export const PASSWORD = "prueba-de-carga";

const migrate = async (db) => {
  const entries = await readdir(migrationsUrl, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  for (const name of names.sort()) {
    await db.query(await readFile(new URL(`${name}/migration.sql`, migrationsUrl), "utf8"));
  }
};

const seedPostgres = async (db) => {
  // El mismo coste que usa el registro. Todos comparten contraseña para no tardar minutos
  const password = await bcrypt.hash(PASSWORD, 10);

  await db.query(
    `INSERT INTO users (id, name, email, password, updated_at)
     SELECT gen_random_uuid(), 'Usuario ' || n, 'carga' || n || '@example.com', $1, now()
     FROM generate_series(1, $2::int) n`,
    [password, DATA.users],
  );
  await db.query(
    `INSERT INTO products (id, name, description, price, stock, image_url, category, updated_at)
     SELECT gen_random_uuid(), 'Producto ' || n, repeat('Descripción de ejemplo. ', 8),
            10 + n, 1000000, 'https://example.com/producto-' || n || '.webp', 'TOPS', now()
     FROM generate_series(1, $1::int) n`,
    [DATA.products],
  );

  // Historial: cada pedido pagado tiene su carrito cerrado y dos productos
  await db.query(
    `WITH new_carts AS (
       INSERT INTO carts (id, user_id, status, updated_at)
       SELECT gen_random_uuid(), u.id, 'CHECKED_OUT', now()
       FROM generate_series(1, $1::int) n CROSS JOIN users u
       RETURNING id, user_id
     )
     INSERT INTO orders (id, user_id, cart_id, total, status, updated_at)
     SELECT gen_random_uuid(), user_id, id, 50, 'PAID', now() FROM new_carts`,
    [DATA.ordersPerUser],
  );
  await db.query(
    `WITH p AS (SELECT id, name, price, row_number() OVER (ORDER BY id) - 1 AS n FROM products),
          o AS (SELECT id, row_number() OVER (ORDER BY id) AS n FROM orders)
     INSERT INTO order_items (id, order_id, product_id, product_name, quantity, price)
     SELECT gen_random_uuid(), o.id, p.id, p.name, 1, p.price
     FROM o CROSS JOIN generate_series(0, 1) extra
     JOIN p ON p.n = (o.n + extra) % $1::int`,
    [DATA.products],
  );
  await db.query("VACUUM ANALYZE");
};

const seedMongo = async (uri, db) => {
  const { rows: users } = await db.query("SELECT id FROM users ORDER BY id LIMIT $1", [
    DATA.reviewsPerProduct,
  ]);
  const { rows: products } = await db.query("SELECT id FROM products");
  const connection = await mongoose.createConnection(uri).asPromise();

  await connection.collection("reviews").insertMany(
    products.flatMap(({ id: productId }) =>
      users.map(({ id: userId }, i) => ({
        productId,
        userId,
        rating: (i % 5) + 1,
        comment: "Reseña de ejemplo para la prueba de carga",
      })),
    ),
  );
  await connection.close();
};

const startApi = async (databaseUrl, mongoUri) => {
  const api = spawn(process.execPath, [serverFile], {
    // Desde esta carpeta, dotenv no encuentra el .env real del proyecto
    cwd: folder,
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      NODE_ENV: "production",
      PORT: String(API_PORT),
      JWT_SECRET: "solo-para-la-prueba-de-carga",
      DATABASE_URL: databaseUrl,
      DIRECT_URL: databaseUrl,
      MONGO_URI: mongoUri,
      CLOUDINARY_CLOUD_NAME: "test",
      CLOUDINARY_API_KEY: "test",
      CLOUDINARY_API_SECRET: "test",
      STRIPE_SECRET_KEY: "sk_test_fake",
      STRIPE_PUBLIC_KEY: "pk_test_fake",
      STRIPE_WEBHOOK_SECRET: "whsec_fake",
      FRONTEND_URL: "http://localhost:5173",
    },
  });
  const url = `http://127.0.0.1:${API_PORT}`;

  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (api.exitCode !== null) throw new Error("La API no ha arrancado");
    const ready = await fetch(`${url}/health`).then((res) => res.ok, () => false);
    if (ready) return { api, url };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  api.kill();
  throw new Error("La API no responde en /health");
};

export const startEnvironment = async () => {
  const cleanups = [];
  const stop = async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  };

  try {
    await rm(dataDir, { recursive: true, force: true });
    const postgres = new EmbeddedPostgres({
      databaseDir: dataDir,
      port: PG_PORT,
      user: "postgres",
      password: "postgres",
      persistent: false,
      initdbFlags: ["--encoding=UTF8", "--locale=C"],
      onLog: () => {},
    });
    await postgres.initialise();
    await postgres.start();
    cleanups.push(() => postgres.stop());

    const db = postgres.getPgClient();
    await db.connect();
    cleanups.push(() => db.end());
    await migrate(db);
    await seedPostgres(db);

    const mongo = await MongoMemoryServer.create();
    cleanups.push(() => mongo.stop());
    const mongoUri = mongo.getUri("tienda");
    await seedMongo(mongoUri, db);

    const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${PG_PORT}/postgres`;
    const { api, url } = await startApi(databaseUrl, mongoUri);
    cleanups.push(() => api.kill());

    return { url, db, stop };
  } catch (error) {
    await stop();
    throw error;
  }
};
