import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";
import jwt from "jsonwebtoken";
import { startDatabase } from "./helpers/database.js";
import { createFakeStripe } from "./helpers/fakeStripe.js";

const stripe = createFakeStripe();
jest.unstable_mockModule("../src/config/stripe.js", () => ({ default: stripe }));

const REVIEW_ID = "64b000000000000000000001";
const realFetch = globalThis.fetch;

let database;
let prisma;
let Review;
let Wishlist;
let env;
let checkOut;
let handleCheckoutSessionCompleted;
let server;
let baseUrl;
let admin;
let user;
let product;
let ipCounter = 0;

beforeAll(async () => {
  database = await startDatabase();
  prisma = (await import("../src/config/prismaClient.js")).default;
  ({ Review } = await import("../src/models/review.model.js"));
  ({ Wishlist } = await import("../src/models/wishlist.model.js"));
  ({ env } = await import("../src/config/env.js"));
  ({ checkOut } = await import("../src/services/cart.service.js"));
  ({ handleCheckoutSessionCompleted } = await import("../src/services/stripe.service.js"));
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
  // El servicio de contraseñas filtradas: los tests no salen a internet
  jest.spyOn(globalThis, "fetch").mockImplementation((url, options) =>
    String(url).startsWith(baseUrl) ? realFetch(url, options) : new Response(""),
  );
  jest.spyOn(Review, "deleteMany").mockResolvedValue({ deletedCount: 0 });
  jest.spyOn(Wishlist, "deleteMany").mockResolvedValue({ deletedCount: 0 });

  stripe.reset();
  env.DEMO_USER_EMAIL = undefined;

  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany();
  await prisma.product.deleteMany();
  await prisma.user.deleteMany();

  admin = await prisma.user.create({
    data: { name: "Jefa", email: "admin@test.com", password: "x", role: "ADMIN" },
  });
  user = await prisma.user.create({
    data: { name: "Ana López", email: "ana@test.com", password: "x" },
  });
  product = await prisma.product.create({ data: { name: "Taza", price: "10.50", stock: 5 } });
});

const request = async (method, path, { body, as = admin } = {}) => {
  ipCounter += 1;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "X-Forwarded-For": `198.51.100.${ipCounter % 250}`,
      ...(body && { "Content-Type": "application/json" }),
      ...(as && {
        Cookie: `token=${jwt.sign({ id: as.id, email: as.email, role: as.role }, env.JWT_SECRET)}`,
      }),
    },
    body: body && JSON.stringify(body),
  });

  return { status: response.status, ...(await response.json()) };
};

const stored = (id) => prisma.user.findUnique({ where: { id } });
const fillCart = (quantity = 2) =>
  prisma.cart.create({
    data: { userId: user.id, items: { create: { productId: product.id, quantity } } },
  });
const placeOrder = async () => {
  await fillCart();
  return (await checkOut(user.id)).content;
};

describe("permisos de administrador", () => {
  const routes = [
    ["GET", "/api/admin/summary"],
    ["GET", "/api/admin/reviews"],
    ["DELETE", `/api/admin/reviews/${REVIEW_ID}`],
    ["GET", "/api/admin/orders"],
    ["GET", "/api/admin/orders/x"],
    ["PUT", "/api/admin/orders/x/cancel"],
    ["GET", "/api/users"],
    ["POST", "/api/users"],
    ["PUT", "/api/users/x"],
    ["DELETE", "/api/users/x"],
    ["DELETE", "/api/products/x"],
  ];

  test.each(routes)("%s %s pide sesión y rol ADMIN", async (method, path) => {
    expect((await request(method, path, { as: null })).status).toBe(401);
    expect((await request(method, path, { as: user })).status).toBe(403);
  });

  test("quien deja de ser ADMIN pierde el acceso aunque su sesión siga abierta", async () => {
    await prisma.user.update({ where: { id: admin.id }, data: { role: "USER" } });
    await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });

    expect((await request("GET", "/api/users")).status).toBe(403);
    expect((await request("GET", "/api/products?includeInactive=true")).status).toBe(403);
    expect((await request("GET", `/api/products/${product.id}`)).status).toBe(404);
  });

  test("un ADMIN borrado pierde el acceso aunque su sesión siga abierta", async () => {
    await prisma.user.delete({ where: { id: admin.id } });

    expect((await request("GET", "/api/users")).status).toBe(403);
  });

  test("quien pasa a ser ADMIN entra sin tener que volver a iniciar sesión", async () => {
    await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });

    expect((await request("GET", "/api/users", { as: user })).status).toBe(200);
  });
});

describe("usuarios", () => {
  test("la lista incluye cuántos pedidos tiene cada uno y nunca la contraseña", async () => {
    await placeOrder();
    env.DEMO_USER_EMAIL = "ana@test.com";

    const { data } = await request("GET", "/api/users");
    const ana = data.find(({ id }) => id === user.id);

    expect(ana).toMatchObject({ orderCount: 1, isDemo: true });
    expect(data.find(({ id }) => id === admin.id)).toMatchObject({ orderCount: 0 });
    expect(JSON.stringify(data)).not.toContain("password");
  });

  describe("crear", () => {
    const valid = { name: " Luis ", email: "LUIS@test.com", password: "una-clave-larga" };
    const create = (body) => request("POST", "/api/users", { body: { ...valid, ...body } });

    test("crea un cliente si no se indica el rol", async () => {
      const response = await create();

      expect(response.status).toBe(201);
      expect(response.data).toMatchObject({ name: "Luis", email: "luis@test.com", role: "USER" });
      expect(response.data.password).toBeUndefined();
      expect((await stored(response.data.id)).password).not.toBe(valid.password);
    });

    test("puede crear otro administrador", async () => {
      expect((await create({ role: "ADMIN" })).data.role).toBe("ADMIN");
    });

    test.each([
      [{ role: "JEFE" }],
      [{ role: 5 }],
      [{ name: "   " }],
      [{ name: "a".repeat(61) }],
      [{ email: "" }],
      [{ email: "sin-arroba" }],
      [{ password: "corta" }],
    ])("rechaza %p", async (body) => {
      expect((await create(body)).status).toBe(400);
      expect(await prisma.user.count()).toBe(2);
    });

    test("avisa si el email ya existe", async () => {
      expect((await create({ email: "Ana@test.com" })).status).toBe(409);
    });
  });

  test("el registro público sigue sin poder elegir el rol", async () => {
    const response = await request("POST", "/api/auth/register", {
      as: null,
      body: { name: "Eva", email: "eva@test.com", password: "una-clave-larga", role: "ADMIN" },
    });

    expect(response.data.role).toBe("USER");
  });

  describe("editar", () => {
    const edit = (id, body) => request("PUT", `/api/users/${id}`, { body });

    test("cambia el nombre sin tocar el rol, y al revés", async () => {
      expect((await edit(user.id, { name: " Ana María " })).status).toBe(200);
      expect(await stored(user.id)).toMatchObject({ name: "Ana María", role: "USER" });

      expect((await edit(user.id, { role: "admin" })).status).toBe(200);
      expect(await stored(user.id)).toMatchObject({ name: "Ana María", role: "ADMIN" });
    });

    test.each([[{}], [{ name: "  " }], [{ role: "JEFE" }], [{ name: "a".repeat(61) }], [{ role: 1 }]])(
      "rechaza %p",
      async (body) => {
        expect((await edit(user.id, body)).status).toBe(400);
      },
    );

    test("no cambia el email ni la contraseña", async () => {
      await edit(user.id, { name: "Ana", email: "otra@test.com", password: "robada-robada" });

      expect(await stored(user.id)).toMatchObject({ email: "ana@test.com", password: "x" });
    });

    test("nadie puede quitarse a sí mismo el rol de ADMIN, pero sí cambiar su nombre", async () => {
      expect((await edit(admin.id, { role: "USER" })).status).toBe(403);
      expect((await edit(admin.id, { name: "Marta", role: "ADMIN" })).status).toBe(200);
      expect(await stored(admin.id)).toMatchObject({ name: "Marta", role: "ADMIN" });
    });

    test("la cuenta demo no puede ser ADMIN", async () => {
      env.DEMO_USER_EMAIL = user.email;

      expect((await edit(user.id, { role: "ADMIN" })).status).toBe(403);
      expect((await stored(user.id)).role).toBe("USER");
    });

    test("devuelve 404 si no existe", async () => {
      expect((await edit("no-existe", { name: "Ana" })).status).toBe(404);
    });
  });

  describe("borrar", () => {
    const remove = (id) => request("DELETE", `/api/users/${id}`);

    test("borra también sus carritos y favoritos", async () => {
      await fillCart();

      expect((await remove(user.id)).status).toBe(200);
      expect(await stored(user.id)).toBeNull();
      expect(await prisma.cart.count()).toBe(0);
      expect(await prisma.cartItem.count()).toBe(0);
      expect(Wishlist.deleteMany).toHaveBeenCalledWith({ userId: user.id });
      expect(Review.deleteMany).not.toHaveBeenCalled();
    });

    test("con pedidos no borra nada y explica por qué", async () => {
      await placeOrder();

      const response = await remove(user.id);

      expect(response.status).toBe(409);
      expect(response.error).toMatch(/pedidos/);
      expect(await stored(user.id)).not.toBeNull();
      expect(await prisma.cartItem.count()).toBe(1);
      expect(Wishlist.deleteMany).not.toHaveBeenCalled();
    });

    test("si MongoDB falla, el usuario queda borrado igualmente", async () => {
      Wishlist.deleteMany.mockRejectedValue(new Error("sin conexión"));

      expect((await remove(user.id)).status).toBe(200);
      expect(await stored(user.id)).toBeNull();
    });

    test("no permite borrarse a uno mismo ni la cuenta demo", async () => {
      env.DEMO_USER_EMAIL = user.email;

      expect((await remove(admin.id)).status).toBe(403);
      expect((await remove(user.id)).status).toBe(403);
      expect(await prisma.user.count()).toBe(2);
    });

    test("devuelve 404 si no existe", async () => {
      expect((await remove("no-existe")).status).toBe(404);
    });
  });
});

describe("borrar un producto", () => {
  const remove = (id = product.id) => request("DELETE", `/api/products/${id}`);
  const deactivate = () =>
    prisma.product.update({ where: { id: product.id }, data: { isActive: false } });

  test("borra uno desactivado con sus reseñas y favoritos", async () => {
    await deactivate();

    expect((await remove()).status).toBe(200);
    expect(await prisma.product.count()).toBe(0);
    expect(Review.deleteMany).toHaveBeenCalledWith({ productId: product.id });
    expect(Wishlist.deleteMany).toHaveBeenCalledWith({ productId: product.id });
  });

  test("si está activo pide desactivarlo antes", async () => {
    const response = await remove();

    expect(response.status).toBe(409);
    expect(response.error).toMatch(/[Dd]esactiva/);
    expect(await prisma.product.count()).toBe(1);
  });

  test("no borra uno que está en un carrito", async () => {
    await fillCart();
    await deactivate();

    const response = await remove();

    expect(response.status).toBe(409);
    expect(response.error).toMatch(/carrito/);
    expect(Review.deleteMany).not.toHaveBeenCalled();
  });

  test("no borra uno que está en un pedido", async () => {
    await placeOrder();
    await prisma.cartItem.deleteMany();
    await deactivate();

    const response = await remove();

    expect(response.status).toBe(409);
    expect(response.error).toMatch(/pedido/);
  });

  test("devuelve 404 si no existe", async () => {
    expect((await remove("no-existe")).status).toBe(404);
  });
});

describe("reseñas", () => {
  test("lista todas con su producto y su autor, aunque alguno ya no exista", async () => {
    const createdAt = new Date("2026-12-01");
    jest.spyOn(Review, "find").mockReturnValue({
      sort: async () => [
        { id: "r1", userId: user.id, productId: product.id, rating: 5, comment: "Bien", createdAt },
        { id: "r2", userId: "borrado", productId: "borrado", rating: 1, createdAt },
      ],
    });

    const { data } = await request("GET", "/api/admin/reviews");

    expect(data[0]).toMatchObject({
      id: "r1",
      rating: 5,
      comment: "Bien",
      user: { name: "Ana López", email: "ana@test.com" },
      product: { id: product.id, name: "Taza" },
    });
    expect(data[1]).toMatchObject({ id: "r2", user: null, product: null });
  });

  test("borra una reseña", async () => {
    const remove = jest.spyOn(Review, "findByIdAndDelete").mockResolvedValue({ id: REVIEW_ID });

    expect((await request("DELETE", `/api/admin/reviews/${REVIEW_ID}`)).status).toBe(200);
    expect(remove).toHaveBeenCalledWith(REVIEW_ID);
  });

  test("devuelve 404 si no existe o el id no es válido", async () => {
    jest.spyOn(Review, "findByIdAndDelete").mockResolvedValue(null);

    expect((await request("DELETE", `/api/admin/reviews/${REVIEW_ID}`)).status).toBe(404);
    expect((await request("DELETE", "/api/admin/reviews/no-es-un-id")).status).toBe(404);
  });
});

describe("pedidos", () => {
  const cancel = (id) => request("PUT", `/api/admin/orders/${id}/cancel`);
  const status = async (id) => (await prisma.order.findUnique({ where: { id } })).status;

  test("lista y muestra los de cualquier cliente, sin su contraseña", async () => {
    const order = await placeOrder();
    const expected = {
      id: order.id,
      status: "PENDING",
      total: "21",
      user: { id: user.id, name: "Ana López", email: "ana@test.com" },
      items: [{ productName: "Taza", quantity: 2 }],
    };

    const list = await request("GET", "/api/admin/orders");
    const detail = await request("GET", `/api/admin/orders/${order.id}`);

    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject(expected);
    expect(detail.data).toMatchObject(expected);
    expect(JSON.stringify([list, detail])).not.toContain("password");
    expect((await request("GET", "/api/admin/orders/no-existe")).status).toBe(404);
  });

  test("cancelar uno pendiente cierra su pago y el cliente puede volver a comprar", async () => {
    const order = await placeOrder();

    expect((await cancel(order.id)).status).toBe(200);
    expect(await status(order.id)).toBe("CANCELLED");
    expect(stripe.openSessions()).toHaveLength(0);

    const next = (await checkOut(user.id)).content;
    expect(next.id).not.toBe(order.id);
  });

  test("no cancela uno que se acaba de pagar", async () => {
    const order = await placeOrder();
    const session = stripe.pay(order.stripeSessionId);

    const response = await cancel(order.id);

    expect(response.status).toBe(409);
    expect(response.error).not.toMatch(/tu pedido/);

    await handleCheckoutSessionCompleted(session);
    expect(await status(order.id)).toBe("PAID");
    expect((await cancel(order.id)).status).toBe(409);
    expect(await status(order.id)).toBe("PAID");
  });

  test("si Stripe falla, el pedido sigue pendiente", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    const order = await placeOrder();
    stripe.failNext("expire");

    expect((await cancel(order.id)).status).toBe(500);
    expect(await status(order.id)).toBe("PENDING");
  });

  test("devuelve 404 si no existe", async () => {
    expect((await cancel("no-existe")).status).toBe(404);
  });
});

describe("resumen", () => {
  test("cuenta lo que hay y avisa del poco stock de productos activos", async () => {
    jest.spyOn(Review, "countDocuments").mockResolvedValue(3);
    await prisma.product.create({ data: { name: "Plato", price: "5", stock: 50 } });
    await prisma.product.create({ data: { name: "Viejo", price: "5", stock: 0, isActive: false } });
    const order = await placeOrder();
    await handleCheckoutSessionCompleted(stripe.pay(order.stripeSessionId));

    const { data } = await request("GET", "/api/admin/summary");

    expect(data).toEqual({
      products: { active: 2, inactive: 1 },
      users: 2,
      reviews: 3,
      orders: { PENDING: 0, PAID: 1, CANCELLED: 0 },
      revenue: "21",
      lowStock: [{ id: product.id, name: "Taza", stock: 3 }],
    });
  });

  test("sin ventas los ingresos son 0", async () => {
    jest.spyOn(Review, "countDocuments").mockResolvedValue(0);

    expect((await request("GET", "/api/admin/summary")).data.revenue).toBe("0");
  });
});
