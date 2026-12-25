import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { startDatabase } from "./helpers/database.js";

const PASSWORD = "una-clave-larga";
const NEW_PASSWORD = "otra-clave-larga";
const realFetch = globalThis.fetch;

let database;
let prisma;
let Review;
let env;
let server;
let baseUrl;
let user;
let product;
let leakService; // Sustituye a Have I Been Pwned: los tests no salen a internet
let ipCounter = 0;

beforeAll(async () => {
  database = await startDatabase();
  prisma = (await import("../src/config/prismaClient.js")).default;
  ({ Review } = await import("../src/models/review.model.js"));
  ({ env } = await import("../src/config/env.js"));
  const app = (await import("../src/app.js")).default;

  server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}, 60_000);

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.spyOn(console, "log").mockImplementation(() => {});

  leakService = jest.fn(async () => new Response(""));
  jest.spyOn(globalThis, "fetch").mockImplementation((url, options) =>
    String(url).startsWith(baseUrl) ? realFetch(url, options) : leakService(url, options),
  );

  env.DEMO_USER_EMAIL = undefined;

  await prisma.product.deleteMany();
  await prisma.user.deleteMany();

  user = await prisma.user.create({
    data: {
      name: "Ana López",
      email: "ana@test.com",
      password: await bcrypt.hash(PASSWORD, 4),
    },
  });
  product = await prisma.product.create({ data: { name: "Taza", price: "10.50", stock: 5 } });
});

const request = async (method, path, { body, as } = {}) => {
  ipCounter += 1;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "X-Forwarded-For": `203.0.113.${ipCounter}`,
      ...(body && { "Content-Type": "application/json" }),
      ...(as && {
        Cookie: `token=${jwt.sign({ id: as.id, email: as.email, role: as.role }, env.JWT_SECRET)}`,
      }),
    },
    body: body && JSON.stringify(body),
  });

  return { status: response.status, cookies: response.headers.getSetCookie(), ...(await response.json()) };
};

const storedUser = () => prisma.user.findUnique({ where: { id: user.id } });

// Respuesta del servicio: finales de huella con las veces que se han filtrado
const leaked = (password, times) => {
  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  return async () => new Response(`${"0".repeat(35)}:3\r\n${hash.slice(5)}:${times}`);
};

describe("cambiar el nombre", () => {
  const rename = (body, as = user) => request("PUT", "/api/users/me", { as, body });

  test("guarda el nombre sin espacios sobrantes y no devuelve la contraseña", async () => {
    const response = await rename({ name: "  Ana María  " });

    expect(response.status).toBe(200);
    expect(response.data.name).toBe("Ana María");
    expect(response.data.password).toBeUndefined();
    expect((await storedUser()).name).toBe("Ana María");
  });

  test.each([[""], ["   "], ["a".repeat(61)], [5], [undefined]])("rechaza %p", async (name) => {
    expect((await rename({ name })).status).toBe(400);
    expect((await storedUser()).name).toBe("Ana López");
  });

  test("no permite cambiar el rol ni el email", async () => {
    await rename({ name: "Ana", role: "ADMIN", email: "otra@test.com" });

    expect(await storedUser()).toMatchObject({ role: "USER", email: "ana@test.com" });
  });

  test("exige iniciar sesión", async () => {
    expect((await rename({ name: "Ana" }, null)).status).toBe(401);
  });
});

describe("cambiar la contraseña", () => {
  const change = (body, as = user) =>
    request("PUT", "/api/users/me/password", {
      as,
      body: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, ...body },
    });
  const login = (password) =>
    request("POST", "/api/auth/login", { body: { email: user.email, password } });

  test("después solo se entra con la nueva", async () => {
    expect((await change()).status).toBe(200);
    expect((await login(NEW_PASSWORD)).status).toBe(200);
    expect((await login(PASSWORD)).status).toBe(401);
  });

  // La web cierra la sesión con cualquier 401
  test("si la actual no es correcta da 400, no 401, y no cambia nada", async () => {
    const response = await change({ currentPassword: "equivocada" });

    expect(response.status).toBe(400);
    expect(response.error).toBe("La contraseña actual no es correcta");
    expect((await login(PASSWORD)).status).toBe(200);
  });

  test.each([
    ["corta", { newPassword: "corta" }],
    ["igual que la actual", { newPassword: PASSWORD }],
    ["que no es texto", { newPassword: 12345678 }],
    ["ausente", { newPassword: undefined }],
  ])("rechaza una nueva %s", async (_, body) => {
    expect((await change(body)).status).toBe(400);
    expect((await login(PASSWORD)).status).toBe(200);
  });

  test("rechaza una filtrada", async () => {
    leakService.mockImplementation(leaked(NEW_PASSWORD, 20));

    const response = await change();

    expect(response.status).toBe(400);
    expect(response.error).toContain("filtrada");
    expect((await login(PASSWORD)).status).toBe(200);
  });

  test("bloquea tras 10 intentos fallidos, sin contar los demás errores", async () => {
    for (let i = 0; i < 12; i += 1) await change({ newPassword: "corta" });
    for (let i = 0; i < 10; i += 1) {
      expect((await change({ currentPassword: "equivocada" })).status).toBe(400);
    }

    expect((await change()).status).toBe(429);
  });

  test("exige iniciar sesión", async () => {
    expect((await change({}, null)).status).toBe(401);
  });
});

describe("contraseñas filtradas en el registro", () => {
  const register = () =>
    request("POST", "/api/auth/register", {
      body: { name: "Eva", email: "eva@test.com", password: PASSWORD },
    });

  test("rechaza una filtrada y no crea la cuenta", async () => {
    leakService.mockImplementation(leaked(PASSWORD, 20));

    expect((await register()).status).toBe(400);
    expect(await prisma.user.count()).toBe(1);
  });

  test("solo envía los 5 primeros caracteres de la huella", async () => {
    await register();

    const hash = createHash("sha1").update(PASSWORD).digest("hex").toUpperCase();
    expect(leakService).toHaveBeenCalledTimes(1);
    expect(String(leakService.mock.calls[0][0])).toBe(
      `https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`,
    );
  });

  test("ignora el relleno del servicio, que llega con 0 veces", async () => {
    leakService.mockImplementation(leaked(PASSWORD, 0));

    expect((await register()).status).toBe(201);
  });

  test.each([
    ["no responde", async () => { throw new Error("sin conexión"); }],
    ["da error", async () => new Response("", { status: 503 })],
  ])("si el servicio %s deja registrarse", async (_, answer) => {
    leakService.mockImplementation(answer);

    expect((await register()).status).toBe(201);
  });
});

describe("autor de las reseñas", () => {
  const authorOf = async (review) => {
    jest.spyOn(Review, "find").mockResolvedValue([{ rating: 5, comment: "Bien", ...review }]);
    const { data } = await request("GET", `/api/products/${product.id}/reviews`);
    return data;
  };

  test.each([
    ["Ana López", "Ana L."],
    ["ana maría lópez", "ana L."],
    ["Ana", "Ana"],
    ["ana@test.com", "ana"],
    ["@ana", "Usuario"],
  ])("%s aparece como %s", async (name, author) => {
    await prisma.user.update({ where: { id: user.id }, data: { name } });

    expect(await authorOf({ userId: user.id })).toEqual([
      { userId: user.id, rating: 5, comment: "Bien", author },
    ]);
  });

  test("una cuenta que ya no existe aparece como usuario eliminado", async () => {
    expect((await authorOf({ userId: "no-existe" }))[0].author).toBe("Usuario eliminado");
  });
});

describe("demo", () => {
  const enter = () => request("POST", "/api/auth/demo");

  test("sin configurar está desactivada", async () => {
    expect((await request("GET", "/api/auth/demo")).data).toEqual({ enabled: false });
    expect((await enter()).status).toBe(404);
  });

  test("abre la sesión de la cuenta configurada", async () => {
    env.DEMO_USER_EMAIL = user.email;

    expect((await request("GET", "/api/auth/demo")).data).toEqual({ enabled: true });

    const response = await enter();
    expect(response.status).toBe(200);
    expect(response.data.user).toMatchObject({ id: user.id, isDemo: true });
    expect(response.cookies[0]).toMatch(/^token=ey.+HttpOnly/);
  });

  test("nunca abre una cuenta de administrador", async () => {
    env.DEMO_USER_EMAIL = user.email;
    await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });

    const response = await enter();

    expect(response.status).toBe(404);
    expect(response.cookies).toEqual([]);
  });

  test("no puede cambiar la cuenta ni tocar reseñas, pero sí comprar", async () => {
    env.DEMO_USER_EMAIL = user.email;
    const review = { rating: 5, comment: "Hola" };
    const blocked = [
      ["PUT", "/api/users/me", { name: "Otro" }],
      ["PUT", "/api/users/me/password", { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }],
      ["POST", `/api/products/${product.id}/reviews`, review],
      ["PUT", `/api/reviews/${product.id}`, review],
      ["DELETE", `/api/reviews/${product.id}`],
    ];

    for (const [method, path, body] of blocked) {
      expect(await request(method, path, { as: user, body })).toMatchObject({
        status: 403,
        error: expect.stringContaining("demo"),
      });
    }

    const added = await request("POST", "/api/cart/items", {
      as: user,
      body: { productId: product.id },
    });
    expect(added.status).toBe(201);

    await prisma.cartItem.deleteMany();
    await prisma.cart.deleteMany();
  });

  test("el perfil indica si la cuenta es la demo", async () => {
    expect((await request("GET", "/api/users/me", { as: user })).data.isDemo).toBeUndefined();

    env.DEMO_USER_EMAIL = user.email;
    expect((await request("GET", "/api/users/me", { as: user })).data.isDemo).toBe(true);
  });
});
