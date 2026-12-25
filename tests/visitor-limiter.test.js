import { afterAll, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { startDatabase } from "./helpers/database.js";

// Cadenas de proxies como las que recibe Render en producción
const RENDER = "10.197.165.177";
const CLOUDFLARE = "104.23.126.83";

const viaNetlify = (visitor, netlify = "3.126.42.106") => ({
  "X-Forwarded-For": `${visitor}, 100.64.0.128,${netlify}, ${CLOUDFLARE}, ${RENDER}`,
  "X-Nf-Client-Connection-Ip": visitor,
});

const direct = (visitor, forged = {}) => ({
  "X-Forwarded-For": `${visitor}, ${CLOUDFLARE}, ${RENDER}`,
  ...forged,
});

let database;
let prisma;
let server;
let baseUrl;

beforeAll(async () => {
  database = await startDatabase();
  prisma = (await import("../src/config/prismaClient.js")).default;
  const app = (await import("../src/app.js")).default;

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
});

const remaining = async (headers) => {
  const response = await fetch(`${baseUrl}/health`, { headers });
  await response.arrayBuffer();
  return Number(response.headers.get("x-ratelimit-remaining"));
};

const login = async (email, headers) => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ email, password: "incorrecta" }),
  });
  await response.arrayBuffer();
  return response.status;
};

test("un visitante tiene un solo contador aunque cambien los proxies", async () => {
  expect(await remaining(viaNetlify("203.0.113.1", "3.126.42.106"))).toBe(99);
  expect(await remaining(viaNetlify("203.0.113.1", "63.189.198.23"))).toBe(98);
});

test("dos visitantes que llegan por el mismo proxy no comparten contador", async () => {
  expect(await remaining(viaNetlify("203.0.113.2"))).toBe(99);
  expect(await remaining(viaNetlify("203.0.113.3"))).toBe(99);
});

test("quien llama directo a Render se cuenta por su IP", async () => {
  expect(await remaining(direct("203.0.113.4"))).toBe(99);
  expect(await remaining(direct("203.0.113.4"))).toBe(98);
  expect(await remaining(direct("203.0.113.5"))).toBe(99);
});

test("una IP de visitante no válida se ignora", async () => {
  const headers = direct("203.0.113.6", { "X-Nf-Client-Connection-Ip": "no-es-una-ip" });

  expect(await remaining(headers)).toBe(99);
  expect(await remaining(direct("203.0.113.6"))).toBe(98);
});

test("inventarse la IP no permite probar contraseñas sin límite", async () => {
  const attempt = (i) =>
    login("victima@test.com", direct("203.0.113.7", {
      "X-Forwarded-For": `198.51.100.${i}, 203.0.113.7, ${CLOUDFLARE}, ${RENDER}`,
      "X-Nf-Client-Connection-Ip": `198.51.100.${i}`,
    }));

  for (let i = 0; i < 150; i++) {
    expect(await attempt(i)).toBe(401);
  }

  expect(await attempt(200)).toBe(429);
});
