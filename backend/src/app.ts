import type {} from "./types/express.js";
import express from "express";
import cors from "cors";
import { logger } from "./lib/logger.js";
import { eventsRouter } from "./routes/events.js";
import { callsRouter } from "./routes/calls.js";
import { authRouter } from "./routes/auth.js";
import { departmentsRouter } from "./routes/departments.js";
import { integrationsRouter } from "./routes/integrations.js";
import { apiKeysRouter } from "./routes/apiKeys.js";
import { agentDefinitionsRouter } from "./routes/agentDefinitions.js";
import { simulationsRouter } from "./routes/simulations.js";
import { reviewsRouter } from "./routes/reviews.js";
import { insightsRouter } from "./routes/insights.js";
import { usersRouter } from "./routes/users.js";
import { auditRouter } from "./routes/audit.js";
import { platformRouter } from "./routes/platform.js";
import { commitmentsRouter } from "./routes/commitments.js";

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: allowedOrigins.length ? allowedOrigins : false,
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );
  app.use(express.json());

  app.use((req, _res, next) => {
    logger.info({ method: req.method, path: req.path }, "request");
    next();
  });

  app.get("/health", (_req, res) => res.json({ ok: true }));

  app.use("/api", eventsRouter);
  app.use("/api", callsRouter);
  app.use("/api", authRouter);
  app.use("/api", departmentsRouter);
  app.use("/api", integrationsRouter);
  app.use("/api", apiKeysRouter);
  app.use("/api", agentDefinitionsRouter);
  app.use("/api", simulationsRouter);
  app.use("/api", reviewsRouter);
  app.use("/api", insightsRouter);
  app.use("/api", usersRouter);
  app.use("/api", auditRouter);
  app.use("/api", platformRouter);
  app.use("/api", commitmentsRouter);

  app.use(
    (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      logger.error({ err }, "unhandled error");
      res.status(500).json({ error: "internal server error" });
    },
  );

  return app;
}

// Vercel uses this file as the function entry point and needs a default export.
export default createApp();
