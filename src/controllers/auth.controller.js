import * as authService from "../services/auth.service.js";
import { cookieOptions } from "../utils/common.utils.js";
import { env } from "../config/env.js";

export const registerUser = async (req, res, next) => {
  try {
    const { email, password, name } = req.body;

    const emailNormalized = email.toLowerCase();

    const result = await authService.registerUser({
      email: emailNormalized,
      password,
      name,
    });

    return res.status(201).json({
      ok: true,
      data: result.content,
    });
  } catch (error) {
    return next(error);
  }
};

export const loginUser = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const emailNormalized = email.toLowerCase();

    const result = await authService.loginUser({
      email: emailNormalized,
      password,
    });

    const { token, user } = result.content;

    // El token solo viaja en la cookie HTTP-only, donde JavaScript no puede leerlo
    res.cookie("token", token, cookieOptions);

    return res.json({
      ok: true,
      data: { user },
    });
  } catch (error) {
    return next(error);
  }
};

export const getDemoStatus = (req, res) => {
  return res.json({
    ok: true,
    data: { enabled: env.DEMO_USER_EMAIL !== undefined },
  });
};

export const loginDemo = async (req, res, next) => {
  try {
    const result = await authService.loginDemo();

    const { token, user } = result.content;

    res.cookie("token", token, cookieOptions);

    return res.json({
      ok: true,
      data: { user },
    });
  } catch (error) {
    return next(error);
  }
};

export const logout = (req, res) => {
  res.clearCookie("token");

  return res.json({
    ok: true,
    data: "Sesion cerrada",
  });
};
