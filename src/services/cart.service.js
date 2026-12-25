import prisma from "../config/prismaClient.js";
import CustomError from "../utils/errors.utils.js";
import { closeCheckoutSession, createCheckoutSession } from "./stripe.service.js";
import { lockCart } from "../utils/locks.utils.js";
import { Prisma } from "@prisma/client";
import { env } from "../config/env.js";

// Orden fijo: sin él, un producto cambia de sitio al modificar su cantidad
const cartItems = {
  include: { product: true },
  orderBy: [{ product: { name: "asc" } }, { id: "asc" }],
};

const findActiveCart = (userId) =>
  prisma.cart.findFirst({
    where: { userId, status: "ACTIVE" },
    include: { items: cartItems },
  });

const createCart = async (userId) => {
  // Si otra petición simultánea ya lo ha creado, no hace nada y usamos ese
  await prisma.cart.createMany({ data: { userId }, skipDuplicates: true });

  return findActiveCart(userId);
};

// Obtenemos el carrito active del user y si no tiene se lo creamos
export const getCart = async (userId) => {
  try {
    const result = (await findActiveCart(userId)) ?? (await createCart(userId));

    return {
      ok: true,
      content: result,
    };
  } catch (error) {
    console.log("Error getting cart:", error.message);
    throw error;
  }
};

// Obtener un carrito por Id
export const getCartById = async (cartId, userId) => {
  try {
    let result = await prisma.cart.findUnique({
      where: { id: cartId },
      include: { items: cartItems },
    });

    if (!result) {
      throw new CustomError("notFound");
    }

    if (result.userId !== userId) {
      throw new CustomError("forbidden");
    }

    return {
      ok: true,
      content: result,
    };
  } catch (error) {
    console.log("Error getting cart:", error.message);
    throw error;
  }
};

// Añadir un producto al carrito
export const addItem = async (userId, productId, quantity = 1) => {
  try {
    // Comprobar que el producto exista en la base de datos
    const product = await prisma.product.findUnique({
      where: { id: productId },
    });

    if (!product) {
      throw new CustomError("notFound");
    }

    if (!product.isActive) {
      throw new CustomError("notFound");
    }

    // Extraemos los datos del carrito y lo guardamos como cart
    const cartResult = await getCart(userId);
    const cart = cartResult.content;

    // Comprobar si existe el producto en el carrito
    const existingItem = await prisma.cartItem.findFirst({
      where: {
        cartId: cart.id,
        productId,
      },
    });

    // Corroboramos antes de añadir el producto al carrito que la
    // suma total (con lo que ya tenia previamente en el carrito)
    // no sea mayor al stock
    const finalQuantity = existingItem ? existingItem.quantity + quantity : quantity;

    if (product.stock < finalQuantity) {
      throw new CustomError(
        "badInput",
        `No hay stock suficiente. Unidades disponibles: ${product.stock}`,
      );
    }

    // Si existe el producto en el carrito y la cantidad
    // es correcta se la añadimos al producto
    if (existingItem) {
      return {
        ok: true,
        content: await prisma.cartItem.update({
          // Solo si nadie ha cambiado la cantidad desde que la leímos
          where: { id: existingItem.id, quantity: existingItem.quantity },
          data: { quantity: finalQuantity },
        }),
      };
    }

    // Si no existe creamos el producto en el carrito
    return {
      ok: true,
      content: await prisma.cartItem.create({
        data: {
          cartId: cart.id,
          productId,
          quantity,
        },
      }),
    };
  } catch (error) {
    // Otra petición simultánea ha añadido, cambiado o quitado este producto:
    // repetimos con los datos actuales
    if (error.code === "P2002" || error.code === "P2025") {
      return addItem(userId, productId, quantity);
    }

    console.log("Error adding item to cart:", error.message);
    throw error;
  }
};

// Fijar la cantidad de un producto que ya está en el carrito
export const updateItem = async (userId, productId, quantity) => {
  try {
    const { content: cart } = await getCart(userId);
    const item = cart.items.find((cartItem) => cartItem.productId === productId);

    if (!item || !item.product.isActive) {
      throw new CustomError("notFound");
    }

    if (item.product.stock < quantity) {
      throw new CustomError(
        "badInput",
        `No hay stock suficiente. Unidades disponibles: ${item.product.stock}`,
      );
    }

    return {
      ok: true,
      content: await prisma.cartItem.update({
        where: { id: item.id },
        data: { quantity },
      }),
    };
  } catch (error) {
    console.log("Error updating cart item:", error.message);

    // Se ha eliminado del carrito mientras tanto
    if (error.code === "P2025") {
      throw new CustomError("notFound");
    }

    throw error;
  }
};

export const removeItem = async (userId, productId) => {
  try {
    const { content: cart } = await getCart(userId);

    const result = await prisma.cartItem.delete({
      where: {
        cartId_productId: {
          cartId: cart.id,
          productId,
        },
      },
    });

    return {
      ok: true,
      content: result,
    };
  } catch (error) {
    console.log("Error deleting cart item", error.message);

    if (error.code === "P2025") {
      throw new CustomError("notFound");
    }

    throw error;
  }
};

// Hacemos el checkout del carrito
export const checkOut = async (userId) => {
  try {
    let order; // Declaramos la variable

    // Si ya habia una sesion de pago abierta para este carrito la cerramos
    // antes de crear otra, para que no se pueda pagar dos veces
    const previousOrder = await prisma.order.findFirst({
      where: {
        userId,
        status: "PENDING",
        stripeSessionId: { not: null },
        cart: { status: "ACTIVE" },
      },
    });
    const closedSessionId = previousOrder?.stripeSessionId ?? null;

    if (closedSessionId) {
      await closeCheckoutSession(closedSessionId);
    }

    // Creamos la orden usando $transaction para que si una de las peticiones a la DB falla
    // o si lanzamos una excepcion, se haga un rollback cancelando todas las peticiones
    await prisma.$transaction(async (tx) => {
      // Buscamos el carrito activo del usuario
      const activeCart = await tx.cart.findFirst({
        where: {
          userId,
          status: "ACTIVE",
        },
      });

      if (!activeCart) {
        throw new CustomError("notFound");
      }

      await lockCart(tx, activeCart.id);

      // Lo leemos de nuevo: pudo cambiar mientras esperabamos el bloqueo
      const cart = await tx.cart.findUnique({
        where: { id: activeCart.id },
        include: { items: { include: { product: true } } },
      });

      if (cart.status !== "ACTIVE") {
        throw new CustomError("alreadyPaid");
      }

      if (cart.items.length === 0) {
        throw new CustomError("badInput");
      }

      // Calculamos el total actual del carrito
      const total = cart.items.reduce(
        (sum, { product, quantity }) => sum.plus(product.price.times(quantity)), // La forma recomendada por Prisma para decimales
        new Prisma.Decimal(0),
      );

      // Comprobamos que todo se pueda comprar y, si no, decimos qué producto falla
      for (const { product, quantity } of cart.items) {
        if (!product.isActive) {
          throw new CustomError(
            "unavailable",
            `"${product.name}" ya no está disponible. Quítalo del carrito para continuar`,
          );
        }

        if (product.stock < quantity) {
          throw new CustomError(
            "unavailable",
            `No hay stock suficiente de "${product.name}". Unidades disponibles: ${product.stock}`,
          );
        }
      }

      // Buscamos si ya existe una orden pendiente
      // que pertenezca al mismo carrito
      const pendingOrder = await tx.order.findFirst({
        where: {
          cartId: cart.id,
          status: "PENDING",
        },
      });

      // Otro checkout simultaneo ya abrio una sesion que nosotros no hemos cerrado
      if (pendingOrder?.stripeSessionId && pendingOrder.stripeSessionId !== closedSessionId) {
        throw new CustomError("checkoutInProgress");
      }

      if (pendingOrder) {
        // Si existe reutilizamos la orden pendiente
        // de ESTE carrito
        order = await tx.order.update({
          where: {
            id: pendingOrder.id,
          },
          data: {
            total,
            stripeSessionId: null,
          },
        });

        // Eliminamos los items anteriores de la orden (no del carrito)
        await tx.orderItem.deleteMany({
          where: {
            orderId: order.id,
          },
        });
      } else {
        // Si no existe una orden pendiente la creamos
        // vinculada al carrito
        order = await tx.order.create({
          data: {
            userId,
            cartId: cart.id,
            total,
            status: "PENDING",
          },
        });
      }

      // Creamos el snapshot actual de los productos
      for (const { product, quantity } of cart.items) {
        // Guardamos el historial: que se compro, cuanto y a que precio
        await tx.orderItem.create({
          data: {
            orderId: order.id,
            productId: product.id,
            productName: product.name,
            quantity,
            price: product.price,
          },
        });
      }
    });

    // Obtenemos la orden con sus items
    const orderWithItems = await prisma.order.findUnique({
      where: {
        id: order.id,
      },
      include: {
        items: {
          include: {
            product: true,
          },
        },
      },
    });

    if (!orderWithItems) {
      throw new CustomError("badError");
    }

    // Creamos la sesion con Stripe
    const stripeResult = await createCheckoutSession({
      order: orderWithItems,
      items: orderWithItems.items,
      frontendUrl: env.FRONTEND_URL,
    });

    if (!stripeResult.ok) {
      throw new CustomError("badError");
    }

    // Guardamos el ID de la sesion de Stripe solo si la orden sigue como la dejamos
    const saved = await prisma.order.updateMany({
      where: {
        id: order.id,
        status: "PENDING",
        stripeSessionId: null,
        updatedAt: order.updatedAt,
      },
      data: {
        stripeSessionId: stripeResult.content.id,
      },
    });

    // Si otro checkout la ha cambiado mientras tanto, esta sesion ya no vale
    if (saved.count === 0) {
      await closeCheckoutSession(stripeResult.content.id);
      throw new CustomError("checkoutInProgress");
    }

    // Obtenemos de nuevo la orden actualizada con el ID de Stripe
    const finalOrder = await prisma.order.findUnique({
      where: {
        id: order.id,
      },
      include: {
        items: {
          include: {
            product: true,
          },
        },
      },
    });

    return {
      ok: true,
      content: {
        ...finalOrder,
        url: stripeResult.content.url,
      },
    };
  } catch (error) {
    console.log("Error doing checking out:", error.message);
    throw error;
  }
};
