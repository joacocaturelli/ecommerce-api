// Cada usuario, que todavía no tiene carrito, envía 20 peticiones a la vez. Todas deben
// acabar en el mismo carrito y sin perder unidades.
import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";
import { BASE_URL, login, saveSummary, visitorHeaders } from "./comun.js";

const ADDS = 10;

export const options = {
  scenarios: {
    carrito: { executor: "shared-iterations", vus: 10, iterations: Number(__ENV.USERS) },
  },
  batch: 20,
  batchPerHost: 20,
  thresholds: { checks: ["rate==1"] },
};

export const setup = () =>
  http.get(`${BASE_URL}/api/products`, { headers: visitorHeaders(1_000_000) }).json("data.0.id");

export default function (productId) {
  const n = exec.scenario.iterationInTest;
  const headers = login(n, visitorHeaders(n));
  const read = ["GET", `${BASE_URL}/api/cart`, null, { headers }];
  const add = [
    "POST",
    `${BASE_URL}/api/cart/items`,
    JSON.stringify({ productId, quantity: 1 }),
    { headers },
  ];

  const responses = http.batch(Array.from({ length: ADDS }, () => [read, add]).flat());
  const cart = http.get(`${BASE_URL}/api/cart`, { headers }).json("data");
  const cartIds = new Set(
    responses.map((res) => (res.request.method === "GET" ? res.json("data.id") : res.json("data.cartId"))),
  );

  check(responses, { "todas correctas": (all) => all.every((r) => r.status === 200 || r.status === 201) });
  check(cartIds, { "un solo carrito": (ids) => ids.size === 1 && ids.has(cart.id) });
  check(cart, { "sin unidades perdidas": ({ items }) => items.length === 1 && items[0].quantity === ADDS });
}

export const handleSummary = saveSummary;
