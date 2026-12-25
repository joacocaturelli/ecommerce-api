import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { startDatabase } from "./helpers/database.js";

// Cloudinary responde como cuando el archivo no es realmente una imagen
jest.unstable_mockModule("../src/config/cloudinary.js", () => ({
  default: {
    uploader: {
      upload_stream: (options, callback) => ({
        end: () => callback({ http_code: 400, message: "Invalid image file" }),
      }),
    },
  },
}));

// Los tests no salen a internet a consultar contraseñas filtradas
jest.unstable_mockModule("../src/utils/leakedPassword.utils.js", () => ({
  isPasswordLeaked: async () => false,
}));

let database;
let prisma;
let server;
let baseUrl;
let user;
let admin;
let product;
let ipCounter = 0;
let errorLog;

beforeAll(async () => {
  database = await startDatabase();
  prisma = (await import("../src/config/prismaClient.js")).default;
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
  errorLog = jest.spyOn(console, "error").mockImplementation(() => {});

  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany();
  await prisma.product.deleteMany();
  await prisma.user.deleteMany();

  user = await prisma.user.create({ data: { email: "ana@test.com", password: "x" } });
  admin = await prisma.user.create({
    data: { email: "admin@test.com", password: "x", role: "ADMIN" },
  });
  product = await prisma.product.create({ data: { name: "Taza", price: "10.50", stock: 5 } });
});

const request = async (method, path, { body, as, headers = {}, raw } = {}) => {
  ipCounter += 1;
  const isForm = body instanceof FormData;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "X-Forwarded-For": `203.0.113.${ipCounter}`,
      ...(!isForm && (body || raw) && { "Content-Type": "application/json" }),
      ...(as && {
        Cookie: `token=${jwt.sign({ id: as.id, email: as.email, role: as.role }, process.env.JWT_SECRET)}`,
      }),
      ...headers,
    },
    body: raw ?? (isForm ? body : body && JSON.stringify(body)),
  });

  return { status: response.status, ...(await response.json()) };
};

const addToCart = (body) => request("POST", "/api/cart/items", { as: user, body });

const productForm = (type, size = 10) => {
  const form = new FormData();
  form.append("name", "Taza");
  form.append("price", "5");
  form.append("imageUrl", new Blob([new Uint8Array(size)], { type }), "foto");
  return form;
};

describe("carrito", () => {
  test.each([0, -1, 1.5, "dos", null])("rechaza la cantidad %p", async (quantity) => {
    expect((await addToCart({ productId: product.id, quantity })).status).toBe(400);
    expect(await prisma.cartItem.count()).toBe(0);
  });

  test("acepta cantidad 1 y usa 1 si no se indica", async () => {
    expect((await addToCart({ productId: product.id, quantity: 1 })).status).toBe(201);
    expect((await addToCart({ productId: product.id })).data.quantity).toBe(2);
  });

  test("al pasarse del stock dice cuántas unidades quedan", async () => {
    const response = await addToCart({ productId: product.id, quantity: 6 });

    expect(response.status).toBe(400);
    expect(response.error).toContain("5");
  });

  describe("cambiar la cantidad", () => {
    const setQuantity = (body, as = user) => request("PUT", "/api/cart/items", { as, body });

    test("fija la cantidad en lugar de sumarla", async () => {
      await addToCart({ productId: product.id, quantity: 2 });

      const response = await setQuantity({ productId: product.id, quantity: 4 });

      expect(response.status).toBe(200);
      expect(response.data.quantity).toBe(4);
      expect((await prisma.cartItem.findFirst()).quantity).toBe(4);
    });

    test.each([0, -1, 1.5, "dos", null, undefined])("rechaza la cantidad %p", async (quantity) => {
      await addToCart({ productId: product.id, quantity: 2 });

      expect((await setQuantity({ productId: product.id, quantity })).status).toBe(400);
      expect((await prisma.cartItem.findFirst()).quantity).toBe(2);
    });

    test("no supera el stock y dice cuántas unidades quedan", async () => {
      await addToCart({ productId: product.id });

      const response = await setQuantity({ productId: product.id, quantity: 6 });

      expect(response.status).toBe(400);
      expect(response.error).toContain("5");
    });

    test("responde 404 si el producto no está en el carrito o ya no está a la venta", async () => {
      expect((await setQuantity({ productId: product.id, quantity: 1 })).status).toBe(404);

      await addToCart({ productId: product.id });
      await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });
      expect((await setQuantity({ productId: product.id, quantity: 2 })).status).toBe(404);
    });

    test("no toca el carrito de otro usuario", async () => {
      await addToCart({ productId: product.id });

      expect((await setQuantity({ productId: product.id, quantity: 3 }, admin)).status).toBe(404);
      expect((await prisma.cartItem.findFirst()).quantity).toBe(1);
    });

    test("exige iniciar sesión", async () => {
      expect((await setQuantity({ productId: product.id, quantity: 1 }, null)).status).toBe(401);
    });

    test("el carrito tiene un orden fijo, por nombre", async () => {
      const second = await prisma.product.create({ data: { name: "Vaso", price: "3", stock: 5 } });
      await addToCart({ productId: second.id });
      await addToCart({ productId: product.id });
      await setQuantity({ productId: second.id, quantity: 2 });

      const cart = await request("GET", "/api/cart", { as: user });

      expect(cart.data.items.map((item) => item.product.name)).toEqual(["Taza", "Vaso"]);
    });
  });

  test("el checkout dice qué producto ya no está disponible y se puede quitar", async () => {
    await addToCart({ productId: product.id });
    await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });

    const checkout = await request("POST", "/api/cart/checkout", { as: user });
    expect(checkout.status).toBe(409);
    expect(checkout.error).toContain("Taza");

    const cart = await request("GET", "/api/cart", { as: user });
    expect(cart.data.items[0].product.isActive).toBe(false);

    const removed = await request("DELETE", "/api/cart/items", {
      as: user,
      body: { productId: product.id },
    });
    expect(removed.status).toBe(200);
  });

  test("el checkout dice de qué producto falta stock", async () => {
    await addToCart({ productId: product.id, quantity: 3 });
    await prisma.product.update({ where: { id: product.id }, data: { stock: 2 } });

    const checkout = await request("POST", "/api/cart/checkout", { as: user });

    expect(checkout.status).toBe(409);
    expect(checkout.error).toContain("Taza");
  });
});

describe("un solo carrito activo por usuario", () => {
  test("varias peticiones a la vez usan el mismo carrito", async () => {
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => request("GET", "/api/cart", { as: user })),
    );

    expect(responses.map((response) => response.status)).toEqual(Array(6).fill(200));
    expect(new Set(responses.map((response) => response.data.id)).size).toBe(1);
    expect(await prisma.cart.count({ where: { userId: user.id } })).toBe(1);
  });

  test("añadir el mismo producto varias veces a la vez suma las unidades", async () => {
    const responses = await Promise.all(
      Array.from({ length: 3 }, () => addToCart({ productId: product.id, quantity: 1 })),
    );

    expect(responses.every((response) => response.status < 300)).toBe(true);
    expect(await prisma.cartItem.findMany()).toMatchObject([{ quantity: 3 }]);
  });

  test("la base de datos rechaza un segundo carrito activo", async () => {
    await prisma.cart.create({ data: { userId: user.id } });

    await expect(prisma.cart.create({ data: { userId: user.id } })).rejects.toMatchObject({
      code: "P2002",
    });
  });

  test("permite uno activo junto a los ya comprados, y uno por usuario", async () => {
    await prisma.cart.createMany({
      data: [
        { userId: user.id, status: "CHECKED_OUT" },
        { userId: user.id, status: "CHECKED_OUT" },
        { userId: user.id },
        { userId: admin.id },
      ],
    });

    expect(await prisma.cart.count()).toBe(4);
  });
});

test("todas las tablas tienen activada la seguridad por filas (RLS)", async () => {
  const tables = await prisma.$queryRaw`
    SELECT relname, relrowsecurity FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'`;

  expect(tables.length).toBeGreaterThan(0);
  expect(tables.filter((table) => !table.relrowsecurity)).toEqual([]);
});

describe("errores", () => {
  test("los mensajes salen en español", async () => {
    expect((await request("GET", "/api/cart")).error).toBe(
      "Inicia sesión para continuar",
    );
    expect((await request("GET", "/api/products/noexiste")).error).toBe("No encontrado");
  });

  test("un JSON mal formado da 400", async () => {
    const response = await request("POST", "/api/auth/login", { raw: "{mal" });

    expect(response).toMatchObject({ status: 400, ok: false });
    expect(response.error).not.toContain("JSON at position");
  });

  test("una petición sin body da 400", async () => {
    expect((await request("POST", "/api/auth/login")).status).toBe(400);
    expect((await request("POST", "/api/wishlist/items", { as: user })).status).toBe(400);
  });

  test("una firma de Stripe incorrecta da 400", async () => {
    const response = await request("POST", "/api/stripe/webhook", {
      raw: "{}",
      headers: { "stripe-signature": "t=1,v1=falsa" },
    });

    expect(response.status).toBe(400);
  });

  test("un error inesperado da 500 sin detalles y queda registrado", async () => {
    const failure = new Error("detalle interno");
    jest.spyOn(prisma.product, "findMany").mockRejectedValue(failure);

    const response = await request("GET", "/api/products");

    expect(response).toMatchObject({ status: 500, error: "Algo ha salido mal" });
    expect(errorLog.mock.calls.flat()).toContain(failure);
  });

  test("los errores esperados no llenan el registro", async () => {
    await request("GET", "/api/products/noexiste");

    expect(errorLog).not.toHaveBeenCalled();
  });
});

describe("imágenes", () => {
  const upload = (body) => request("POST", "/api/products", { as: admin, body });

  test("un GIF da 400 con los formatos admitidos", async () => {
    const response = await upload(productForm("image/gif"));

    expect(response.status).toBe(400);
    expect(response.error).toContain("WebP");
  });

  test("más de 5 MB da 400 con el límite", async () => {
    const response = await upload(productForm("image/png", 5 * 1024 * 1024 + 1));

    expect(response.status).toBe(400);
    expect(response.error).toContain("5 MB");
  });

  test("un archivo que no es una imagen de verdad da 400", async () => {
    expect((await upload(productForm("image/png"))).status).toBe(400);
  });
});

describe("categoría de los productos", () => {
  const create = (category) =>
    request("POST", "/api/products", {
      as: admin,
      body: { name: "Gorra", price: "10", ...(category !== undefined && { category }) },
    });
  const update = (body) =>
    request("PUT", `/api/products/${product.id}`, { as: admin, body });

  test("se guarda al crear y aparece en el catálogo", async () => {
    const response = await create("ACCESSORIES");

    expect(response.status).toBe(201);
    expect(response.data.category).toBe("ACCESSORIES");

    const { data } = await request("GET", "/api/products");
    expect(data.find(({ id }) => id === response.data.id).category).toBe("ACCESSORIES");
  });

  test("es opcional", async () => {
    expect((await create()).data.category).toBeNull();
  });

  test("se puede cambiar sola, y editar otro campo no la borra", async () => {
    expect((await update({ category: "PANTS" })).data.category).toBe("PANTS");
    expect((await update({ price: "12" })).data.category).toBe("PANTS");
  });

  test.each([["INVENTADA"], ["pants"], [["PANTS"]], ["toString"], [5]])(
    "rechaza %p con un 400",
    async (category) => {
      expect((await create(category)).status).toBe(400);
      expect((await update({ category })).status).toBe(400);
    },
  );
});

describe("validación de tipos y longitud", () => {
  const register = (data) =>
    request("POST", "/api/auth/register", {
      body: { name: "Ana", email: "nueva@test.com", password: "una-clave-larga", ...data },
    });

  test.each([
    ["email numérico", { email: 5 }],
    ["email objeto", { email: { a: 1 } }],
    ["nombre lista", { name: ["Ana"] }],
    ["nombre largo", { name: "a".repeat(61) }],
    ["email largo", { email: `${"a".repeat(250)}@test.com` }],
    ["contraseña corta", { password: "corta" }],
  ])("registro con %s da 400", async (_, data) => {
    expect((await register(data)).status).toBe(400);
  });

  test("un registro válido sigue funcionando y repetirlo lo explica", async () => {
    expect((await register({ name: "a".repeat(60) })).status).toBe(201);
    expect(await register()).toMatchObject({
      status: 409,
      error: "Ya existe una cuenta con ese email",
    });
  });

  test.each([
    ["email", { email: ["ana@test.com"], password: "x" }],
    ["contraseña", { email: "ana@test.com", password: 12345678 }],
  ])("login con %s que no es texto da 400", async (_, body) => {
    expect((await request("POST", "/api/auth/login", { body })).status).toBe(400);
  });

  test.each([[5], [{ not: "" }], [["a"]]])("productId %p da 400", async (productId) => {
    const options = { as: user, body: { productId } };

    expect((await request("POST", "/api/cart/items", options)).status).toBe(400);
    expect((await request("DELETE", "/api/cart/items", options)).status).toBe(400);
    expect((await request("POST", "/api/wishlist/items", options)).status).toBe(400);
    expect((await request("DELETE", "/api/wishlist/items", options)).status).toBe(400);
  });

  test.each([["a".repeat(1001)], [{ a: 1 }]])("comentario no válido da 400", async (comment) => {
    const body = { rating: 5, comment };

    expect(
      (await request("POST", `/api/products/${product.id}/reviews`, { as: user, body })).status,
    ).toBe(400);
    expect(
      (await request("PUT", `/api/reviews/${product.id}`, { as: user, body })).status,
    ).toBe(400);
  });

  test("un producto con nombre demasiado largo da 400", async () => {
    const body = { name: "a".repeat(121), price: 5 };

    expect((await request("POST", "/api/products", { as: admin, body })).status).toBe(400);
    expect(
      (await request("PUT", `/api/products/${product.id}`, { as: admin, body })).status,
    ).toBe(400);
  });
});

describe("sesión", () => {
  const login = async () => {
    const password = "una-clave-larga";
    await prisma.user.update({
      where: { id: user.id },
      data: { password: await bcrypt.hash(password, 4) },
    });

    return fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.250" },
      body: JSON.stringify({ email: user.email, password }),
    });
  };

  test("el login devuelve el usuario y deja el token solo en la cookie", async () => {
    const response = await login();
    const [cookie] = response.headers.getSetCookie();
    const { data } = await response.json();

    expect(data).toEqual({
      user: { id: user.id, name: user.name, email: user.email, role: "USER" },
    });
    expect(cookie).toMatch(/^token=ey.+HttpOnly/);

    const profile = await fetch(`${baseUrl}/api/users/me`, {
      headers: { Cookie: cookie.split(";")[0] },
    });
    expect(profile.status).toBe(200);
  });
});

describe("productos desactivados", () => {
  let inactive;

  beforeEach(async () => {
    inactive = await prisma.product.create({
      data: { name: "Oculto", price: "5", stock: 1, isActive: false },
    });
  });

  test("el catálogo es público y no los incluye", async () => {
    for (const path of ["/api/products", "/api/products?includeInactive=false"]) {
      const response = await request("GET", path);

      expect(response.status).toBe(200);
      expect(response.data.map(({ id }) => id)).toEqual([product.id]);
    }
  });

  test("solo un administrador puede listarlos", async () => {
    const path = "/api/products?includeInactive=true";

    expect((await request("GET", path)).status).toBe(401);
    expect((await request("GET", path, { as: user })).status).toBe(403);
    expect((await request("GET", path, { as: admin })).data).toHaveLength(2);
  });

  test("solo un administrador puede abrirlos", async () => {
    const path = `/api/products/${inactive.id}`;

    expect((await request("GET", path)).status).toBe(404);
    expect((await request("GET", path, { as: user })).status).toBe(404);
    expect((await request("GET", path, { as: admin })).data.id).toBe(inactive.id);
  });

  test("la ficha de un producto activo se abre aunque la sesión no sea válida", async () => {
    const response = await request("GET", `/api/products/${product.id}`, {
      headers: { Cookie: "token=caducado" },
    });

    expect(response.status).toBe(200);
  });
});
