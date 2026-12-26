// Consulta del historial de pedidos a un ritmo fijo, para comparar dos versiones de la
// base de datos con la misma carga
import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";
import { BASE_URL, login, saveSummary, visitorHeaders } from "./comun.js";

export const options = {
  scenarios: {
    pedidos: {
      executor: "constant-arrival-rate",
      rate: 50,
      duration: "10s",
      preAllocatedVUs: Number(__ENV.USERS),
    },
  },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
  thresholds: {
    checks: ["rate==1"],
    "http_req_duration{name:pedidos}": ["p(95)>=0"],
  },
};

export const setup = () =>
  Array.from({ length: Number(__ENV.USERS) }, (_, n) => login(n, visitorHeaders(n)).Cookie);

export default function (cookies) {
  const n = exec.scenario.iterationInTest;
  const res = http.get(`${BASE_URL}/api/orders`, {
    headers: { ...visitorHeaders(1000 + n), Cookie: cookies[n % cookies.length] },
    tags: { name: "pedidos" },
  });
  check(res, { "pedidos correcto": (r) => r.status === 200 && r.json("data").length > 0 });
}

export const handleSummary = saveSummary;
