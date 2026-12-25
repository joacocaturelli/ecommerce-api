import prisma from "../config/prismaClient.js";
import CustomError from "../utils/errors.utils.js";

// Se mira en la base de datos y no en el token: si a alguien se le quita
// el rol o se borra su cuenta, pierde el acceso en ese momento
export const isAdmin = async (id) => {
  if (!id) return false;

  const user = await prisma.user.findUnique({ where: { id }, select: { role: true } });

  return user?.role === "ADMIN";
};

// Requerimos que el usario tenga el rol ADMIN
export const requiredRole = async (req, res, next) => {
  // Si no lo tiene, no le damos acceso a la ruta
  if (!(await isAdmin(res.locals.id))) {
    return next(new CustomError("forbidden"));
  }

  return next();
};
