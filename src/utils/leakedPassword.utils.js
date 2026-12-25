import { createHash } from "node:crypto";

const TIMEOUT_MS = 2000;

// Comprueba si una contraseña aparece en filtraciones conocidas (Have I Been Pwned).
// La contraseña no sale de aquí: solo se envían los 5 primeros caracteres de su
// huella y el servicio devuelve todas las que empiezan igual.
export const isPasswordLeaked = async (password) => {
  try {
    const hash = createHash("sha1").update(password).digest("hex").toUpperCase();

    const response = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      // Rellena la respuesta para que su tamaño no dé pistas
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const suffix = hash.slice(5);
    const lines = (await response.text()).split("\r\n");

    // El relleno son huellas inventadas con 0 apariciones
    return lines.some((line) => {
      const [candidate, times] = line.split(":");
      return candidate === suffix && Number(times) > 0;
    });
  } catch (error) {
    // Si el servicio falla no impedimos registrarse
    console.log("Error checking leaked password:", error.message);
    return false;
  }
};
