import bcrypt from "bcrypt";
import prisma from "../config/prismaClient.js";
import CustomError from "../utils/errors.utils.js";
import { isDemoEmail } from "../utils/common.utils.js";
import { Wishlist } from "../models/wishlist.model.js";

export const getProfile = async ({ email }) => {
  try {
    const result = await prisma.user.findUnique({
      where: { email },
      omit: { password: true },
    });

    if (!result) {
      throw new CustomError("notFound");
    }

    return {
      ok: true,
      content: { ...result, ...(isDemoEmail(email) && { isDemo: true }) },
    };
  } catch (error) {
    console.log("Error getting profile:", error.message);
    throw error;
  }
};

export const getUsers = async () => {
  try {
    const result = await prisma.user.findMany({
      omit: { password: true },
      include: { _count: { select: { orders: true } } },
      orderBy: { createdAt: "desc" },
    });

    return {
      ok: true,
      content: result.map(({ _count, ...user }) => ({
        ...user,
        orderCount: _count.orders,
        ...(isDemoEmail(user.email) && { isDemo: true }),
      })),
    };
  } catch (error) {
    console.log("Error getting all users:", error.message);
    throw error;
  }
};

export const getUserById = async (id) => {
  try {
    const result = await prisma.user.findUnique({
      where: { id },
      omit: { password: true },
    });

    if (!result) {
      throw new CustomError("notFound");
    }

    return {
      ok: true,
      content: result,
    };
  } catch (error) {
    console.log("Error geting user by Id:", error.message);
    throw error;
  }
};

export const updateUser = async (id, data) => {
  try {
    const result = await prisma.user.update({
      where: { id },
      omit: { password: true },
      data,
    });

    return {
      ok: true,
      content: result,
    };
  } catch (error) {
    console.log("Error updating user:", error.message);

    if (error.code === "P2025") {
      throw new CustomError("notFound");
    }

    throw error;
  }
};

// Devuelve ok: false si la contraseña actual no es correcta
export const changePassword = async (id, currentPassword, newPassword) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id },
      select: { password: true },
    });

    if (!user) {
      throw new CustomError("notFound");
    }

    if (!(await bcrypt.compare(currentPassword, user.password))) {
      return { ok: false };
    }

    await prisma.user.update({
      where: { id },
      data: { password: await bcrypt.hash(newPassword, 10) },
    });

    return { ok: true };
  } catch (error) {
    console.log("Error changing password:", error.message);
    throw error;
  }
};

// Borra al usuario con sus carritos y favoritos. Sus reseñas se quedan,
// firmadas como "Usuario eliminado".
export const deleteUser = async (id) => {
  try {
    const user = await getUserById(id);

    if (isDemoEmail(user.content.email)) {
      throw new CustomError("forbidden", "La cuenta demo no se puede borrar");
    }

    const result = await prisma.$transaction(async (tx) => {
      // Los pedidos se conservan siempre: son el historial de ventas
      if (await tx.order.findFirst({ where: { userId: id } })) {
        throw new CustomError("conflict", "Este usuario tiene pedidos y no se puede borrar");
      }

      await tx.cartItem.deleteMany({ where: { cart: { userId: id } } });
      await tx.cart.deleteMany({ where: { userId: id } });

      return tx.user.delete({ where: { id }, omit: { password: true } });
    });

    // Está en MongoDB, fuera de la transacción. Si falla solo quedan favoritos
    // sin dueño, que nadie puede ver
    await Wishlist.deleteMany({ userId: id }).catch((error) =>
      console.log("Error deleting user wishlist:", error.message),
    );

    return {
      ok: true,
      content: result,
    };
  } catch (error) {
    console.log("Error deleting user:", error.message);

    if (error.code === "P2025") {
      throw new CustomError("notFound");
    }

    // Añadió algo al carrito o compró justo mientras se borraba
    if (error.code === "P2003") {
      throw new CustomError("conflict", "El usuario está usando la tienda, vuelve a intentarlo");
    }

    throw error;
  }
};
