// Variables falsas para los tests. Se definen antes de importar la app y dotenv
// no las sobrescribe, así que los tests nunca usan las bases de datos ni las claves reales.
const testEnv = {
  NODE_ENV: "test",
  JWT_SECRET: "test-secret",
  DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:1/postgres",
  DIRECT_URL: "postgresql://postgres:postgres@127.0.0.1:1/postgres",
  MONGO_URI: "mongodb://127.0.0.1:1/test",
  CLOUDINARY_CLOUD_NAME: "test",
  CLOUDINARY_API_KEY: "test",
  CLOUDINARY_API_SECRET: "test",
  STRIPE_SECRET_KEY: "sk_test_fake",
  STRIPE_PUBLIC_KEY: "pk_test_fake",
  STRIPE_WEBHOOK_SECRET: "whsec_fake",
  FRONTEND_URL: "http://localhost:5173",
  CORS_ORIGINS: "http://localhost:5173",
};

Object.assign(process.env, testEnv);
