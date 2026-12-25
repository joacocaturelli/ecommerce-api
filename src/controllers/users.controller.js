import * as usersService from "../services/users.service.js";
import * as authService from "../services/auth.service.js";
import CustomError from "../utils/errors.utils.js";
import { isDemoEmail } from "../utils/common.utils.js";

const cleanName = (value) => {
  const name = value.trim();

  if (!name) {
    throw new CustomError("badInput", "El nombre no puede estar vacío");
  }

  return name;
};

const cleanRole = (value) => {
  const role = typeof value === "string" && value.toUpperCase();

  if (!["ADMIN", "USER"].includes(role)) {
    throw new CustomError("badInput", "El rol no es válido");
  }

  return role;
};

export const getProfile = async (req, res, next) => {
  try {
    const { email } = res.locals;

    const result = await usersService.getProfile({ email });

    return res.json({
      ok: true,
      data: result.content,
    });
  } catch (error) {
    return next(error);
  }
};

export const updateMyName = async (req, res, next) => {
  try {
    const name = cleanName(req.body.name);

    const result = await usersService.updateUser(res.locals.id, { name });

    return res.json({
      ok: true,
      data: result.content,
    });
  } catch (error) {
    return next(error);
  }
};

export const updateMyPassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (currentPassword === newPassword) {
      throw new CustomError("badInput", "La contraseña nueva debe ser distinta de la actual");
    }

    const result = await usersService.changePassword(res.locals.id, currentPassword, newPassword);

    if (!result.ok) {
      res.locals.wrongPassword = true; // Lo cuenta passwordLimiter

      // Es un 400 porque la web entiende cualquier 401 como sesión caducada
      throw new CustomError("badInput", "La contraseña actual no es correcta");
    }

    return res.json({
      ok: true,
      data: "Contraseña actualizada",
    });
  } catch (error) {
    return next(error);
  }
};

export const getUsers = async (req, res, next) => {
  try {
    const result = await usersService.getUsers();

    return res.json({
      ok: true,
      data: result.content,
    });
  } catch (error) {
    return next(error);
  }
};

export const getUserById = async (req, res, next) => {
  try {
    const { id } = req.params;

    const result = await usersService.getUserById(id);

    return res.json({
      ok: true,
      data: result.content,
    });
  } catch (error) {
    return next(error);
  }
};

// Un ADMIN crea la cuenta de otra persona
export const createUser = async (req, res, next) => {
  try {
    const { email, password, name, role } = req.body;
    const emailNormalized = email.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+$/.test(emailNormalized)) {
      throw new CustomError("badInput", "El email no es válido");
    }

    const result = await authService.registerUser({
      email: emailNormalized,
      password,
      name: cleanName(name),
      role: role === undefined ? "USER" : cleanRole(role),
    });

    return res.status(201).json({
      ok: true,
      data: result.content,
    });
  } catch (error) {
    return next(error);
  }
};

export const updateUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, role } = req.body;
    const data = {
      ...(name !== undefined && { name: cleanName(name) }),
      ...(role !== undefined && { role: cleanRole(role) }),
    };

    // Así siempre queda al menos un ADMIN
    if (data.role === "USER" && id === res.locals.id) {
      throw new CustomError("forbidden", "No puedes quitarte el rol de administrador");
    }

    if (data.role === "ADMIN") {
      const user = await usersService.getUserById(id);

      if (isDemoEmail(user.content.email)) {
        throw new CustomError("forbidden", "La cuenta demo no puede ser administradora");
      }
    }

    const result = await usersService.updateUser(id, data);

    return res.json({
      ok: true,
      data: result.content,
    });
  } catch (error) {
    return next(error);
  }
};

export const deleteUser = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (id === res.locals.id) {
      throw new CustomError("forbidden", "No puedes borrar tu propia cuenta");
    }

    const result = await usersService.deleteUser(id);

    return res.json({
      ok: true,
      data: result.content,
    });
  } catch (error) {
    return next(error);
  }
};
