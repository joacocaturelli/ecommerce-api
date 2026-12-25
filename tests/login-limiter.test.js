import { afterAll, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import bcrypt from "bcrypt";
import { startDatabase } from "./helpers/database.js";

let database;
let prisma;
let server;
let baseUrl;
let counter = 0;
let ip;

beforeAll(async () => {
  database = await startDatabase();
  prisma = (await import("../src/config/prismaClient.js")).default;
  const app = (await import("../src/app.js")).default;

  const password = await bcrypt.hash("correcta123", 4);
  await prisma.user.createMany({
    data: [
      { email: "ana@test.com", password },
      { email: "luis@test.com", password },
    ],
  });

  server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}, 60_000);

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => {});
  counter += 1;
  ip = `203.0.113.${counter}`; // Una IP por test para no compartir contadores
});

const login = async (email, password, from = ip) => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": from },
    body: JSON.stringify({ email, password }),
  });
  await response.arrayBuffer();
  return response.status;
};

const failLogins = async (times, email) => {
  for (let i = 0; i < times; i++) {
    expect(await login(email, "incorrecta")).toBe(401);
  }
};

test("bloquea el email tras 10 intentos fallidos", async () => {
  await failLogins(10, "ana@test.com");

  expect(await login("ana@test.com", "correcta123")).toBe(429);
});

test("las mayúsculas no sirven para saltarse el límite", async () => {
  await failLogins(10, "ana@test.com");

  expect(await login("ANA@test.com", "incorrecta")).toBe(429);
});

test("otra cuenta de la misma IP puede seguir entrando", async () => {
  await failLogins(10, "ana@test.com");

  expect(await login("luis@test.com", "correcta123")).toBe(200);
});

test("nadie puede bloquear una cuenta desde otra IP", async () => {
  await failLogins(10, "ana@test.com");

  expect(await login("ana@test.com", "correcta123", "198.51.100.1")).toBe(200);
});

test("los inicios de sesión correctos no gastan intentos", async () => {
  for (let i = 0; i < 12; i++) {
    expect(await login("ana@test.com", "correcta123")).toBe(200);
  }
});

test("una misma IP no puede probar contraseñas en cuentas sin límite", async () => {
  for (let i = 0; i < 50; i++) {
    expect(await login(`cuenta${i}@test.com`, "incorrecta")).toBe(401);
  }

  expect(await login("otra@test.com", "incorrecta")).toBe(429);
});
