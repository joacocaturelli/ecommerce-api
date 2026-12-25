import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { env } from "../config/env.js";

export const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  maxAge: 3_600_000, // 1 hora
  // La web llama a la API desde su mismo dominio (Netlify redirige /api),
  // así que la cookie no necesita viajar en peticiones de otras webs
  sameSite: "lax",
};

// Limitamos las peticiones a 100 por minuto
export const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  message: {
    ok: false,
    error: "Demasiadas peticiones, intentalo de nuevo en 1 minuto",
  },
});

const authWindow = {
  windowMs: 15 * 60 * 1000,
  message: {
    ok: false,
    error: "Demasiadas peticiones, intentalo de nuevo en 15 minutos",
  },
};

// Para el registro el limite es de 10 intentos cada 15min
export const authLimiter = rateLimit({ ...authWindow, max: 10 });

// En el login solo cuentan las credenciales incorrectas (401)
const failedLogins = {
  ...authWindow,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode !== 401,
};

// 10 fallos por email e IP. Combinamos los dos porque solo por IP pagarian
// todos los que la comparten, y solo por email cualquiera podria bloquear
// la cuenta de otra persona.
export const loginLimiter = rateLimit({
  ...failedLogins,
  max: 10,
  keyGenerator: (req) => {
    const email = String(req.body.email).toLowerCase().slice(0, 254);
    return `${ipKeyGenerator(req.ip)}|${email}`;
  },
});

// 50 fallos por IP, para que no se puedan probar contraseñas en muchas cuentas
export const loginIpLimiter = rateLimit({ ...failedLogins, max: 50 });

export const needNumber = (value, { integer = false } = {}) => {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) {
    return { ok: false };
  }

  const number = Number(value);

  if (!Number.isFinite(number)) {
    return { ok: false };
  }

  if (number < 0) {
    return { ok: false };
  }

  if (integer && !Number.isInteger(number)) {
    return { ok: false };
  }

  return {
    ok: true,
    content: number,
  };
};
