import http from "k6/http";
import { check } from "k6";

export const BASE_URL = __ENV.BASE_URL;
const ACCOUNTS = Number(__ENV.ACCOUNTS);

// Cada visita simulada llega desde su propia IP, igual que en producción, donde la API
// está detrás de 3 proxies. Así el límite de peticiones sigue activo durante la prueba.
export const visitorHeaders = (n) => {
  const ip = `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  return { "X-Forwarded-For": `${ip}, 192.0.2.1, 192.0.2.2`, "Content-Type": "application/json" };
};

export const login = (n, headers) => {
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email: `carga${(n % ACCOUNTS) + 1}@example.com`, password: __ENV.PASSWORD }),
    { headers, tags: { name: "login" } },
  );
  check(res, { "login 200": (r) => r.status === 200 });

  // La cookie es "secure" y aquí no hay HTTPS, así que la enviamos a mano
  return { ...headers, Cookie: `token=${res.cookies.token?.[0].value}` };
};

const round = (value) => (typeof value === "number" ? Math.round(value * 100) / 100 : value);

// Guarda solo los datos que se citan, y los muestra en la terminal
export const saveSummary = (data) => {
  const result = { fecha: new Date().toISOString(), usuarios: Number(__ENV.USERS), metricas: {} };

  for (const [name, { values }] of Object.entries(data.metrics)) {
    if (/^(http_req_duration|http_req_failed|http_reqs|checks|iterations|vus_max|dropped)/.test(name)) {
      result.metricas[name] = Object.fromEntries(
        Object.entries(values).map(([key, value]) => [key, round(value)]),
      );
    }
  }

  const json = JSON.stringify(result, null, 2);
  return { stdout: `${json}\n`, [__ENV.RESULT_FILE]: `${json}\n` };
};
