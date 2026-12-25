import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import prisma from "../config/prismaClient.js";
import CustomError from "../utils/errors.utils.js";
import { env } from "../config/env.js";
import { isDemoEmail } from "../utils/common.utils.js";

// Datos públicos del usuario y su token de 1 hora
const createSession = ({ id, name, email, role }) => ({
  token: jwt.sign({ id, name, email, role }, env.JWT_SECRET, { expiresIn: "1h" }),
  user: { id, name, email, role, ...(isDemoEmail(email) && { isDemo: true }) },
});

// Registrar un nuevo usuario
// role solo lo indica un ADMIN al crear usuarios desde el panel
export const registerUser = async ({ password, email, name, role }) => {
  try {
    // Hasheamos la contraseña y la guardamos
    const hashedPassword = await bcrypt.hash(password, 10);

    // Creamos el usuario en la db con su mail, role y contraseña hasheada
    const result = await prisma.user.create({
      data: { email, password: hashedPassword, name, role },
    });

    const userData = {
      id: result.id,
      name: result.name,
      email: result.email,
      role: result.role,
    };

    return {
      ok: true,
      content: userData,
    };
  } catch (error) {
    console.log("Error registering user", error.message);

    if (error.code === "P2002") {
      throw new CustomError("conflict", "Ya existe una cuenta con ese email");
    }
    throw error;
  }
};

export const loginUser = async ({ email, password }) => {
  try {
    const user = await prisma.user.findUnique({
      select: { id: true, password: true, role: true, name: true },
      where: { email }, // Buscamos el usuario por su email
    });

    if (!user) {
      throw new CustomError("wrongCredentials");
    }

    const isValid = await bcrypt.compare(password, user.password); // Comparamos su contraseña

    if (!isValid) {
      throw new CustomError("wrongCredentials");
    }

    return {
      ok: true,
      content: createSession({ ...user, email }),
    };
  } catch (error) {
    console.log("Error logging user", error.message);
    throw error;
  }
};

// Entrar en la cuenta demo sin contraseña
export const loginDemo = async () => {
  try {
    const user =
      env.DEMO_USER_EMAIL &&
      (await prisma.user.findUnique({ where: { email: env.DEMO_USER_EMAIL } }));

    // Aunque se configure mal, nunca abrimos una cuenta de administrador
    if (!user || user.role !== "USER") {
      throw new CustomError("notFound", "La demo no está disponible");
    }

    return {
      ok: true,
      content: createSession(user),
    };
  } catch (error) {
    console.log("Error logging demo user", error.message);
    throw error;
  }
};
