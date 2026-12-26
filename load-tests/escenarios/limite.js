// Un mismo visitante envía 300 peticiones seguidas: solo deben pasar las 100 primeras
import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";
import { BASE_URL, saveSummary, visitorHeaders } from "./comun.js";

const LIMIT = 100;

export const options = {
  scenarios: { limite: { executor: "shared-iterations", vus: 1, iterations: 300 } },
  thresholds: { checks: ["rate==1"] },
};

export default function () {
  const expected = exec.scenario.iterationInTest < LIMIT ? 200 : 429;
  const res = http.get(`${BASE_URL}/api/products`, {
    headers: visitorHeaders(1),
    responseCallback: http.expectedStatuses(200, 429),
  });
  check(res, {
    [expected === 200 ? "dentro del límite: 200" : "fuera del límite: 429"]: (r) => r.status === expected,
  });
}

export const handleSummary = saveSummary;
