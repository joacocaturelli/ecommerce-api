import stripe from "../config/stripe.js";
import prisma from "../config/prismaClient.js";
import { Prisma } from "@prisma/client";
import CustomError from "../utils/errors.utils.js";
import { lockCart } from "../utils/locks.utils.js";

export const createCheckoutSession = async ({ order, items, frontendUrl }) => {
  try {
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      mode: "payment",

      line_items: items.map((item) => ({
        price_data: {
          currency: "eur",
          product_data: {
            name: item.productName,
          },
          unit_amount: Math.round(Number(item.price) * 100),
        },
        quantity: item.quantity,
      })),

      metadata: {
        orderId: order.id,
      },

      success_url: `${frontendUrl}/order/${order.id}/success`,
      cancel_url: `${frontendUrl}/cart`,
    });

    return {
      ok: true,
      content: session,
    };
  } catch (error) {
    console.log("Error creating Stripe checkout session", error.message);
    throw error;
  }
};

// Cierra una sesión de pago para que nadie pueda pagarla.
// Si ya se ha pagado lanza un error para no cobrar dos veces.
export const closeCheckoutSession = async (sessionId, paidMessage) => {
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return;
  } catch (error) {
    // La sesión no existe en esta cuenta de Stripe: no se puede pagar
    if (error.code === "resource_missing") {
      return;
    }

    // Stripe solo deja cerrar sesiones abiertas. Miramos en qué estado está:
    // pudo pagarse justo antes de que la cerráramos.
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (session.status === "expired") {
      return;
    }

    if (session.status === "complete") {
      throw new CustomError("alreadyPaid", paidMessage);
    }

    console.log("Error closing Stripe checkout session", error.message);
    throw error;
  }
};

// Devuelve el cobro de una sesión. Se puede llamar varias veces con la misma
// sesión porque Stripe reenvía los eventos: solo se reembolsa una vez.
const refundSession = async (session) => {
  if (!session.payment_intent) {
    return;
  }

  try {
    await stripe.refunds.create(
      {
        payment_intent: session.payment_intent,
        metadata: { orderId: session.metadata.orderId, sessionId: session.id },
      },
      { idempotencyKey: `refund-${session.id}` },
    );
    console.log("Refunded Stripe checkout session", session.id);
  } catch (error) {
    if (error.code !== "charge_already_refunded") {
      throw error;
    }
  }
};

// Reserva el stock de todos los productos o de ninguno
const takeStock = async (tx, items) => {
  const productIds = items.map((item) => item.productId);

  // Bloqueamos los productos, siempre en el mismo orden, para que
  // dos compras a la vez no puedan llevarse la última unidad
  await tx.$queryRaw`
    SELECT id FROM products
    WHERE id IN (${Prisma.join(productIds)})
    ORDER BY id
    FOR UPDATE`;

  const products = await tx.product.findMany({
    where: { id: { in: productIds }, isActive: true },
  });
  const stockById = new Map(products.map((product) => [product.id, product.stock]));

  if (items.some((item) => (stockById.get(item.productId) ?? 0) < item.quantity)) {
    return false;
  }

  for (const item of items) {
    await tx.product.update({
      where: { id: item.productId },
      data: { stock: { decrement: item.quantity } },
    });
  }

  return true;
};

export const handleCheckoutSessionCompleted = async (session) => {
  try {
    // Obtenemos el ID de nuestra orden desde los metadatos
    // que guardamos cuando creamos la sesión de Stripe.
    const orderId = session.metadata?.orderId;

    if (!orderId) {
      throw new CustomError("badInput");
    }

    // El cliente ya ha pagado: o se queda con su pedido o recupera el dinero
    const accepted = await prisma.$transaction(async (tx) => {
      const found = await tx.order.findUnique({ where: { id: orderId } });

      if (!found) {
        throw new CustomError("notFound");
      }

      await lockCart(tx, found.cartId);

      const order = await tx.order.findUnique({
        where: {
          id: orderId,
        },
        include: {
          items: true,
          cart: true,
        },
      });

      const isCurrentSession = order.stripeSessionId === session.id;

      // Idempotencia:
      // si Stripe vuelve a enviar el evento, no procesamos la compra otra vez.
      if (order.status === "PAID" && isCurrentSession) {
        return true;
      }

      // Una sesión antigua o un pedido cancelado: se devuelve el dinero
      // y el pedido se queda como está
      if (order.status !== "PENDING" || !isCurrentSession) {
        return false;
      }

      // Si el carrito ya se compró con otro pedido, o no queda stock,
      // cancelamos. Se guarda antes de reembolsar para que un reintento
      // de Stripe no pueda convertir en venta un pago ya devuelto.
      const canFulfill =
        order.cart.status === "ACTIVE" && (await takeStock(tx, order.items));

      if (!canFulfill) {
        await tx.order.update({
          where: { id: order.id },
          data: { status: "CANCELLED" },
        });
        return false;
      }

      // Marcamos la orden como pagada
      await tx.order.update({
        where: {
          id: order.id,
        },
        data: {
          status: "PAID",
        },
      });

      // Cerramos el carrito activo del usuario
      await tx.cart.update({
        where: {
          id: order.cartId,
        },
        data: {
          status: "CHECKED_OUT",
        },
      });

      return true;
    });

    if (!accepted) {
      await refundSession(session);
    }

    return {
      ok: true,
    };
  } catch (error) {
    console.log("Error processing checkout.session.completed:", error.message);
    throw error;
  }
};

export const handleCheckoutSessionCancelled = async (session) => {
  try {
    const orderId = session.metadata?.orderId;

    if (!orderId) {
      throw new CustomError("badInput");
    }

    await prisma.$transaction(async (tx) => {
      const found = await tx.order.findUnique({ where: { id: orderId } });

      if (!found) {
        throw new CustomError("notFound");
      }

      await lockCart(tx, found.cartId);

      // Solo se cancela si sigue pendiente y la sesión caducada es la suya:
      // al repetir el checkout cerramos la anterior y el pedido sigue vivo
      await tx.order.updateMany({
        where: {
          id: orderId,
          status: "PENDING",
          stripeSessionId: session.id,
        },
        data: {
          status: "CANCELLED",
        },
      });
    });

    return {
      ok: true,
    };
  } catch (error) {
    console.log("Error cancelling the order via Stripe:", error.message);
    throw error;
  }
};
