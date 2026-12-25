// Imita las reglas de Stripe que importan aquí: solo se puede cerrar una sesión
// abierta, y un mismo pago no se puede reembolsar dos veces.
export const createFakeStripe = () => {
  const sessions = new Map();
  const refunds = [];
  let failure = null;

  const fail = (code, message) => Object.assign(new Error(message), { code });

  const maybeFail = (operation) => {
    if (failure === operation) {
      failure = null;
      throw fail("api_error", `Stripe no responde (${operation})`);
    }
  };

  const find = (id) => {
    const session = sessions.get(id);
    if (!session) throw fail("resource_missing", `No such session: ${id}`);
    return session;
  };

  return {
    checkout: {
      sessions: {
        create: async (params) => {
          maybeFail("create");
          const id = `cs_test_${sessions.size + 1}`;
          const session = {
            id,
            status: "open",
            payment_intent: null,
            metadata: params.metadata,
            url: `https://stripe.test/${id}`,
          };
          sessions.set(id, session);
          return { ...session };
        },
        expire: async (id) => {
          maybeFail("expire");
          const session = find(id);
          if (session.status !== "open") {
            throw fail(undefined, `Session is ${session.status}`);
          }
          session.status = "expired";
          return { ...session };
        },
        retrieve: async (id) => ({ ...find(id) }),
      },
    },
    refunds: {
      create: async ({ payment_intent }) => {
        maybeFail("refund");
        if (refunds.includes(payment_intent)) {
          throw fail("charge_already_refunded", "Charge has already been refunded");
        }
        refunds.push(payment_intent);
        return { id: `re_${refunds.length}` };
      },
    },

    // Utilidades solo para los tests
    pay: (id) => {
      const session = find(id);
      session.status = "complete";
      session.payment_intent = `pi_${id}`;
      return { ...session };
    },
    get: (id) => ({ ...find(id) }),
    forget: (id) => sessions.delete(id),
    openSessions: () => [...sessions.values()].filter(({ status }) => status === "open"),
    failNext: (operation) => {
      failure = operation;
    },
    refunded: refunds,
    reset: () => {
      sessions.clear();
      refunds.length = 0;
      failure = null;
    },
  };
};
