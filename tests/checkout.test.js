import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";
import Stripe from "stripe";
import { startDatabase } from "./helpers/database.js";
import { createFakeStripe } from "./helpers/fakeStripe.js";

const stripe = createFakeStripe();
// La firma de los avisos se comprueba con la librería real
const { webhooks } = new Stripe("sk_test_fake");
stripe.webhooks = webhooks;
jest.unstable_mockModule("../src/config/stripe.js", () => ({ default: stripe }));

let database;
let prisma;
let checkOut;
let handleCheckoutSessionCompleted;
let handleCheckoutSessionCancelled;
let server;
let user;
let product;

beforeAll(async () => {
  database = await startDatabase();
  prisma = (await import("../src/config/prismaClient.js")).default;
  ({ checkOut } = await import("../src/services/cart.service.js"));
  ({ handleCheckoutSessionCompleted, handleCheckoutSessionCancelled } = await import(
    "../src/services/stripe.service.js"
  ));
  const { default: app } = await import("../src/app.js");
  server = app.listen(0);
}, 60_000);

afterAll(async () => {
  server?.close();
  await prisma?.$disconnect();
  await database?.stop();
});

beforeEach(async () => {
  jest.spyOn(console, "log").mockImplementation(() => {});
  stripe.reset();

  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany();
  await prisma.product.deleteMany();
  await prisma.user.deleteMany();

  user = await prisma.user.create({ data: { email: "ana@test.com", password: "x" } });
  product = await prisma.product.create({ data: { name: "Taza", price: "10.50", stock: 5 } });
  await prisma.cart.create({
    data: { userId: user.id, items: { create: { productId: product.id, quantity: 2 } } },
  });
});

const startCheckout = async () => (await checkOut(user.id)).content;
const getOrder = (id) => prisma.order.findUnique({ where: { id } });
const getStock = async () =>
  (await prisma.product.findUnique({ where: { id: product.id } })).stock;
const getCartStatus = async () =>
  (await prisma.cart.findFirst({ where: { userId: user.id } })).status;

describe("checkOut", () => {
  test("repetir el checkout cierra la sesión anterior y reutiliza el pedido", async () => {
    const first = await startCheckout();
    const second = await startCheckout();

    expect(second.id).toBe(first.id);
    expect(stripe.get(first.stripeSessionId).status).toBe("expired");
    expect(stripe.openSessions().map(({ id }) => id)).toEqual([second.stripeSessionId]);
  });

  test("si la sesión anterior ya está pagada no crea otra", async () => {
    const order = await startCheckout();
    stripe.pay(order.stripeSessionId);

    await expect(startCheckout()).rejects.toMatchObject({ statusCode: 409 });

    expect(stripe.openSessions()).toHaveLength(0);
    expect((await getOrder(order.id)).stripeSessionId).toBe(order.stripeSessionId);
  });

  test("si la sesión anterior ya había caducado crea una nueva", async () => {
    const first = await startCheckout();
    await stripe.checkout.sessions.expire(first.stripeSessionId);

    const second = await startCheckout();

    expect(stripe.openSessions().map(({ id }) => id)).toEqual([second.stripeSessionId]);
  });

  test("si Stripe ya no conoce la sesión anterior crea una nueva", async () => {
    const first = await startCheckout();
    stripe.forget(first.stripeSessionId);

    await expect(startCheckout()).resolves.toMatchObject({ id: first.id });
  });

  test("si no se puede cerrar la sesión anterior no abre una segunda", async () => {
    const order = await startCheckout();
    stripe.failNext("expire");

    await expect(startCheckout()).rejects.toThrow("Stripe no responde");

    expect(stripe.openSessions().map(({ id }) => id)).toEqual([order.stripeSessionId]);
    expect((await getOrder(order.id)).stripeSessionId).toBe(order.stripeSessionId);
  });

  test("si Stripe falla al crear la sesión se puede volver a intentar", async () => {
    stripe.failNext("create");
    await expect(startCheckout()).rejects.toThrow("Stripe no responde");

    await expect(startCheckout()).resolves.toMatchObject({ status: "PENDING" });
    expect(await prisma.order.count()).toBe(1);
  });

  test("dos checkouts simultáneos dejan un solo pedido y una sola sesión abierta", async () => {
    const results = await Promise.allSettled([startCheckout(), startCheckout()]);
    const completed = results.filter(({ status }) => status === "fulfilled");

    expect(completed.length).toBeGreaterThan(0);
    expect(await prisma.order.count()).toBe(1);

    const [order] = await prisma.order.findMany();
    expect(stripe.openSessions().map(({ id }) => id)).toEqual([order.stripeSessionId]);
  });
});

describe("pago completado", () => {
  test("marca el pedido como pagado, descuenta stock y cierra el carrito", async () => {
    const order = await startCheckout();

    await handleCheckoutSessionCompleted(stripe.pay(order.stripeSessionId));

    expect((await getOrder(order.id)).status).toBe("PAID");
    expect(await getStock()).toBe(3);
    expect(await getCartStatus()).toBe("CHECKED_OUT");
    expect(stripe.refunded).toEqual([]);
  });

  test("un evento repetido no descuenta stock ni reembolsa", async () => {
    const order = await startCheckout();
    const session = stripe.pay(order.stripeSessionId);

    await Promise.all([
      handleCheckoutSessionCompleted(session),
      handleCheckoutSessionCompleted(session),
    ]);
    await handleCheckoutSessionCompleted(session);

    expect(await getStock()).toBe(3);
    expect(stripe.refunded).toEqual([]);
  });

  test("pagar una sesión antigua se reembolsa y el pedido sigue pendiente", async () => {
    const order = await startCheckout();
    const oldSession = stripe.pay(order.stripeSessionId);
    // Pedido que ya apuntaba a una sesión más nueva
    await prisma.order.update({ where: { id: order.id }, data: { stripeSessionId: "cs_new" } });

    await handleCheckoutSessionCompleted(oldSession);

    expect(stripe.refunded).toEqual([oldSession.payment_intent]);
    expect((await getOrder(order.id)).status).toBe("PENDING");
    expect(await getStock()).toBe(5);
    expect(await getCartStatus()).toBe("ACTIVE");
  });

  test("un segundo cobro de un pedido ya pagado se reembolsa", async () => {
    const order = await startCheckout();
    await handleCheckoutSessionCompleted(stripe.pay(order.stripeSessionId));
    const extra = await stripe.checkout.sessions.create({ metadata: { orderId: order.id } });

    await handleCheckoutSessionCompleted(stripe.pay(extra.id));

    expect(stripe.refunded).toEqual([`pi_${extra.id}`]);
    expect((await getOrder(order.id)).status).toBe("PAID");
    expect(await getStock()).toBe(3);
  });

  test("sin stock se reembolsa, se cancela y no se descuenta ningún producto", async () => {
    const other = await prisma.product.create({ data: { name: "Plato", price: "5", stock: 5 } });
    const cart = await prisma.cart.findFirst({ where: { userId: user.id } });
    await prisma.cartItem.create({ data: { cartId: cart.id, productId: other.id } });
    const order = await startCheckout();
    await prisma.product.update({ where: { id: product.id }, data: { stock: 1 } });
    const session = stripe.pay(order.stripeSessionId);

    await handleCheckoutSessionCompleted(session);

    expect(stripe.refunded).toEqual([session.payment_intent]);
    expect((await getOrder(order.id)).status).toBe("CANCELLED");
    expect(await getStock()).toBe(1);
    expect((await prisma.product.findUnique({ where: { id: other.id } })).stock).toBe(5);
    expect(await getCartStatus()).toBe("ACTIVE");
  });

  test("si falla el reembolso el reintento de Stripe lo completa una sola vez", async () => {
    const order = await startCheckout();
    await prisma.product.update({ where: { id: product.id }, data: { stock: 0 } });
    const session = stripe.pay(order.stripeSessionId);
    stripe.failNext("refund");

    await expect(handleCheckoutSessionCompleted(session)).rejects.toThrow("Stripe no responde");
    // Aunque vuelva a haber stock, el reintento no debe convertirlo en venta
    await prisma.product.update({ where: { id: product.id }, data: { stock: 5 } });
    await handleCheckoutSessionCompleted(session);
    await handleCheckoutSessionCompleted(session);

    expect(stripe.refunded).toEqual([session.payment_intent]);
    expect((await getOrder(order.id)).status).toBe("CANCELLED");
    expect(await getStock()).toBe(5);
  });

  test("dos pedidos del mismo carrito no se cobran los dos", async () => {
    const order = await startCheckout();
    const duplicate = await prisma.order.create({
      data: { userId: user.id, cartId: order.cartId, total: order.total },
    });
    const extra = await stripe.checkout.sessions.create({ metadata: { orderId: duplicate.id } });
    await prisma.order.update({
      where: { id: duplicate.id },
      data: { stripeSessionId: extra.id },
    });
    await handleCheckoutSessionCompleted(stripe.pay(order.stripeSessionId));

    await handleCheckoutSessionCompleted(stripe.pay(extra.id));

    expect(stripe.refunded).toEqual([`pi_${extra.id}`]);
    expect((await getOrder(duplicate.id)).status).toBe("CANCELLED");
  });

  test("dos compradores no pueden llevarse la última unidad", async () => {
    await prisma.product.update({ where: { id: product.id }, data: { stock: 2 } });
    const other = await prisma.user.create({ data: { email: "luis@test.com", password: "x" } });
    await prisma.cart.create({
      data: { userId: other.id, items: { create: { productId: product.id, quantity: 2 } } },
    });
    const orders = [await startCheckout(), (await checkOut(other.id)).content];

    await Promise.all(
      orders.map((order) => handleCheckoutSessionCompleted(stripe.pay(order.stripeSessionId))),
    );

    const statuses = await Promise.all(orders.map(async ({ id }) => (await getOrder(id)).status));
    expect(statuses.sort()).toEqual(["CANCELLED", "PAID"]);
    expect(await getStock()).toBe(0);
    expect(stripe.refunded).toHaveLength(1);
  });
});

describe("sesión caducada", () => {
  test("cancela el pedido si es la sesión actual", async () => {
    const order = await startCheckout();

    await handleCheckoutSessionCancelled(stripe.get(order.stripeSessionId));

    expect((await getOrder(order.id)).status).toBe("CANCELLED");
  });

  test("no cancela el pedido si es una sesión antigua", async () => {
    const first = await startCheckout();
    const second = await startCheckout();

    await handleCheckoutSessionCancelled(stripe.get(first.stripeSessionId));

    expect(await getOrder(second.id)).toMatchObject({
      status: "PENDING",
      stripeSessionId: second.stripeSessionId,
    });
  });
});

describe("aviso de Stripe", () => {
  const sendEvent = async (type, session) => {
    const payload = JSON.stringify({
      id: "evt_test",
      object: "event",
      type,
      data: { object: session },
    });
    const signature = webhooks.generateTestHeaderString({
      payload,
      secret: process.env.STRIPE_WEBHOOK_SECRET,
    });

    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/stripe/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": signature },
      body: payload,
    });
    return response.status;
  };

  let errorLog;

  beforeEach(() => {
    errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    errorLog.mockClear();
  });

  test("un pago válido da 200 y marca el pedido como pagado", async () => {
    const order = await startCheckout();

    expect(
      await sendEvent("checkout.session.completed", stripe.pay(order.stripeSessionId)),
    ).toBe(200);
    expect((await getOrder(order.id)).status).toBe("PAID");
  });

  test.each(["checkout.session.completed", "checkout.session.expired"])(
    "%s de un pedido que no existe da 200 y queda registrado",
    async (type) => {
      const session = { id: "cs_test_perdida", metadata: { orderId: "noexiste" } };

      expect(await sendEvent(type, session)).toBe(200);
      expect(errorLog.mock.calls.flat().join(" ")).toContain("cs_test_perdida");
      expect(stripe.refunded).toHaveLength(0);
    },
  );

  test("una sesión sin pedido da 200", async () => {
    expect(
      await sendEvent("checkout.session.completed", { id: "cs_test_ajena", metadata: {} }),
    ).toBe(200);
  });

  test("un fallo temporal da error para que Stripe lo reintente", async () => {
    const order = await startCheckout();
    const session = stripe.pay(order.stripeSessionId);
    await prisma.product.update({ where: { id: product.id }, data: { stock: 0 } });
    stripe.failNext("refund");

    expect(await sendEvent("checkout.session.completed", session)).toBe(500);
    expect(await sendEvent("checkout.session.completed", session)).toBe(200);
    expect(stripe.refunded).toEqual([session.payment_intent]);
  });
});
