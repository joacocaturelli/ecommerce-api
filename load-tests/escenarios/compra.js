// Visitas completas: entrar, ver el catálogo, abrir un producto, usar el carrito y
// consultar los pedidos. No llega al pago porque eso mediría a Stripe.
import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import { BASE_URL, login, saveSummary, visitorHeaders } from "./comun.js";

const USERS = Number(__ENV.USERS);
const steps = ["login", "catalogo", "producto", "resenas", "anadir", "carrito", "quitar", "pedidos"];

export const options = {
  scenarios: {
    compra: {
      executor: "ramping-vus",
      stages: [
        { duration: "10s", target: USERS },
        { duration: "45s", target: USERS },
        { duration: "5s", target: 0 },
      ],
    },
  },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
    "http_req_duration": ["p(95)<500"],
    // Sin un umbral por paso, k6 no los muestra por separado
    ...Object.fromEntries(
      steps.map((step) => [`http_req_duration{name:${step}}`, ["p(95)<500"]]),
    ),
  },
};

const think = () => sleep(1 + Math.random() * 2);

export default function () {
  const n = exec.scenario.iterationInTest;
  const headers = login(n, visitorHeaders(n));
  const send = (name, method, path, body) => {
    const res = http.request(method, `${BASE_URL}/api${path}`, body && JSON.stringify(body), {
      headers,
      tags: { name },
    });
    check(res, { [`${name} correcto`]: (r) => r.status === 200 || r.status === 201 });
    return res;
  };

  const products = send("catalogo", "GET", "/products").json("data");
  think();

  const productId = products[Math.floor(Math.random() * products.length)].id;
  send("producto", "GET", `/products/${productId}`);
  send("resenas", "GET", `/products/${productId}/reviews`);
  think();

  send("anadir", "POST", "/cart/items", { productId, quantity: 1 });
  send("carrito", "GET", "/cart");
  think();

  send("quitar", "DELETE", "/cart/items", { productId });
  send("pedidos", "GET", "/orders");
  think();
}

export const handleSummary = saveSummary;
