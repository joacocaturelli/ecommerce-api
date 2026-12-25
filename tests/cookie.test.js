import { expect, test } from "@jest/globals";

process.env.NODE_ENV = "production";

const { cookieOptions } = await import("../src/utils/common.utils.js");

test("en producción la cookie de sesión no viaja en peticiones de otras webs", () => {
  expect(cookieOptions).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });
});
