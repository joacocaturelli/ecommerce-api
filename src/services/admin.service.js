import mongoose from "mongoose";
import prisma from "../config/prismaClient.js";
import CustomError from "../utils/errors.utils.js";
import { Review } from "../models/review.model.js";
import { closeCheckoutSession } from "./stripe.service.js";
import { lockCart } from "../utils/locks.utils.js";

const LOW_STOCK = 5;

const orderDetails = {
  items: true,
  user: { select: { id: true, name: true, email: true } },
};

// Totales para la portada del panel
export const getSummary = async () => {
  try {
    const [active, inactive, users, reviews, orders, lowStock] = await Promise.all([
      prisma.product.count({ where: { isActive: true } }),
      prisma.product.count({ where: { isActive: false } }),
      prisma.user.count(),
      Review.countDocuments(),
      prisma.order.groupBy({ by: ["status"], _count: true, _sum: { total: true } }),
      prisma.product.findMany({
        where: { isActive: true, stock: { lte: LOW_STOCK } },
        select: { id: true, name: true, stock: true },
        orderBy: [{ stock: "asc" }, { name: "asc" }],
      }),
    ]);
    const byStatus = new Map(orders.map((group) => [group.status, group]));
    const count = (status) => byStatus.get(status)?._count ?? 0;

    return {
      ok: true,
      content: {
        products: { active, inactive },
        users,
        reviews,
        orders: {
          PENDING: count("PENDING"),
          PAID: count("PAID"),
          CANCELLED: count("CANCELLED"),
        },
        revenue: byStatus.get("PAID")?._sum.total ?? "0",
        lowStock,
      },
    };
  } catch (error) {
    console.log("Error getting admin summary:", error.message);
    throw error;
  }
};

export const getReviews = async () => {
  try {
    const reviews = await Review.find().sort({ createdAt: -1 });

    // Las reseñas están en MongoDB; los usuarios y productos, en PostgreSQL
    const [users, products] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: reviews.map((review) => review.userId) } },
        select: { id: true, name: true, email: true },
      }),
      prisma.product.findMany({
        where: { id: { in: reviews.map((review) => review.productId) } },
        select: { id: true, name: true },
      }),
    ]);
    const userById = new Map(users.map((user) => [user.id, user]));
    const productById = new Map(products.map((product) => [product.id, product]));

    return {
      ok: true,
      content: reviews.map(({ id, rating, comment, createdAt, userId, productId }) => ({
        id,
        rating,
        comment,
        createdAt,
        user: userById.get(userId) ?? null,
        product: productById.get(productId) ?? null,
      })),
    };
  } catch (error) {
    console.log("Error getting all reviews:", error.message);
    throw error;
  }
};

export const deleteReview = async (id) => {
  try {
    const result = mongoose.isValidObjectId(id) && (await Review.findByIdAndDelete(id));

    if (!result) {
      throw new CustomError("notFound");
    }

    return {
      ok: true,
      content: result,
    };
  } catch (error) {
    console.log("Error deleting review as admin:", error.message);
    throw error;
  }
};

export const getOrders = async () => {
  try {
    const orders = await prisma.order.findMany({
      include: orderDetails,
      orderBy: { createdAt: "desc" },
    });

    return {
      ok: true,
      content: orders,
    };
  } catch (error) {
    console.log("Error getting all orders:", error.message);
    throw error;
  }
};

export const getOrderById = async (id) => {
  try {
    const order = await prisma.order.findUnique({ where: { id }, include: orderDetails });

    if (!order) {
      throw new CustomError("notFound");
    }

    return {
      ok: true,
      content: order,
    };
  } catch (error) {
    console.log("Error getting order as admin:", error.message);
    throw error;
  }
};

// Solo se cancelan pedidos sin pagar. Primero se cierra su pago en Stripe:
// si se hiciera al revés, el cliente podría pagar un pedido ya cancelado.
export const cancelOrder = async (id) => {
  try {
    const order = await prisma.order.findUnique({ where: { id } });

    if (!order) {
      throw new CustomError("notFound");
    }

    if (order.status !== "PENDING") {
      throw new CustomError("conflict", "Solo se pueden cancelar pedidos pendientes de pago");
    }

    if (order.stripeSessionId) {
      await closeCheckoutSession(order.stripeSessionId, "Este pedido ya está pagado");
    }

    const cancelled = await prisma.$transaction(async (tx) => {
      await lockCart(tx, order.cartId);

      return tx.order.updateMany({
        where: { id, status: "PENDING", stripeSessionId: order.stripeSessionId },
        data: { status: "CANCELLED" },
      });
    });

    // El cliente repitió el checkout mientras tanto y tiene otro pago abierto
    if (cancelled.count === 0) {
      throw new CustomError("conflict", "El pedido acaba de cambiar, vuelve a intentarlo");
    }

    return await getOrderById(id);
  } catch (error) {
    console.log("Error cancelling order as admin:", error.message);
    throw error;
  }
};
