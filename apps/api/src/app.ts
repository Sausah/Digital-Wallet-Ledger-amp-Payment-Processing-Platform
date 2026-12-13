import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express, { Express, NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import YAML from "yaml";
import { ApiEnv } from "./config/env";
import { DbProvider } from "./core/db";
import { AppLogger } from "./core/logger";
import { MetricsTracker } from "./core/metrics";
import { correlationIdMiddleware } from "./middleware/correlationId";
import { errorHandlerMiddleware, notFoundMiddleware } from "./middleware/errorHandler";
import { AiRepository, InMemoryAiRepository } from "./modules/ai/ai.repository";
import { createAiRouter } from "./modules/ai/ai.routes";
import { AiEngineClient, AiService, HttpAiEngineClient } from "./modules/ai/ai.service";
import { createAuditRouter } from "./modules/audit/audit.routes";
import { createAuthRouter } from "./modules/auth/auth.routes";
import { AuthRepository } from "./modules/auth/auth.repository";
import { AuthService } from "./modules/auth/auth.service";
import { TokenService } from "./modules/auth/token.service";
import { createBeneficiariesRouter } from "./modules/beneficiaries/beneficiaries.routes";
import { BeneficiariesService } from "./modules/beneficiaries/beneficiaries.service";
import { LedgerRepository } from "./modules/ledger/ledger.repository";
import { createLedgerRouter } from "./modules/ledger/ledger.routes";
import { DisputesAndReconService } from "./modules/operations/disputes-recon.service";
import { OperationsRepository } from "./modules/operations/operations.repository";
import { createDisputesRouter, createPaymentIntentsRouter, createReconciliationRouter, createRefundsRouter, createStatementsRouter, createTransfersRouter } from "./modules/operations/operations.routes";
import { TransfersAndPaymentsService } from "./modules/operations/transfers-payments.service";
import { InProcessJobDispatcher, JobDispatcher } from "./modules/jobs/queue";
import { InMemoryRiskRepository, RiskRepository } from "./modules/risk/risk.repository";
import { createRiskRouter } from "./modules/risk/risk.routes";
import { HttpRiskEngineClient, RiskEngineClient, RiskService } from "./modules/risk/risk.service";
import { createUsersRouter } from "./modules/users/users.routes";
import { UsersService } from "./modules/users/users.service";
import { createWalletsRouter } from "./modules/wallets/wallets.routes";
import { WalletsService } from "./modules/wallets/wallets.service";
import {
  InMemoryNotificationsRepository,
  InMemoryWebhooksRepository,
  NotificationsRepository,
  WebhooksRepository,
} from "./modules/webhooks/webhooks-notifications.repository";
import {
  createNotificationsRouter,
  createWebhooksRouter,
} from "./modules/webhooks/webhooks-notifications.routes";
import { WebhooksAndSandboxService } from "./modules/webhooks/webhooks.service";

export interface AppDependencies {
  env: ApiEnv;
  logger: AppLogger;
  authRepo: AuthRepository;
  ledgerRepo: LedgerRepository;
  opsRepo: OperationsRepository;
  riskRepo?: RiskRepository;
  riskClient?: RiskEngineClient;
  aiRepo?: AiRepository;
  aiClient?: AiEngineClient;
  webhooksRepo?: WebhooksRepository;
  notificationsRepo?: NotificationsRepository;
  jobDispatcher?: JobDispatcher;
  checkDatabaseReady: () => Promise<boolean>;
  checkRedisReady: () => Promise<boolean>;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  const { env, logger, authRepo, ledgerRepo, opsRepo } = deps;
  const riskRepo = deps.riskRepo ?? new InMemoryRiskRepository();
  const riskClient =
    deps.riskClient ?? new HttpRiskEngineClient(env.RISK_AI_SERVICE_URL, env.INTERNAL_SERVICE_TOKEN);
  const aiRepo = deps.aiRepo ?? new InMemoryAiRepository();
  const aiClient =
    deps.aiClient ?? new HttpAiEngineClient(env.RISK_AI_SERVICE_URL, env.INTERNAL_SERVICE_TOKEN);
  const webhooksRepo = deps.webhooksRepo ?? new InMemoryWebhooksRepository();
  const notificationsRepo = deps.notificationsRepo ?? new InMemoryNotificationsRepository();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(",").map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(
    express.json({
      limit: "1mb",
      verify: (req: Request & { rawBody?: string }, _res, buf) => {
        req.rawBody = buf.toString("utf8");
      },
    })
  );
  const metrics = new MetricsTracker();
  app.use(metrics.middleware());
  app.use(correlationIdMiddleware(logger));

  const globalLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.NODE_ENV === "test" ? 1000 : env.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      res.status(429).json({
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests, please retry later",
          correlationId: req.correlationId ?? "unknown",
          timestamp: new Date().toISOString(),
        },
      });
    },
  });

  const authLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.NODE_ENV === "test" ? 500 : env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      res.status(429).json({
        error: {
          code: "AUTH_RATE_LIMIT_EXCEEDED",
          message: "Too many authentication attempts, please wait",
          correlationId: req.correlationId ?? "unknown",
          timestamp: new Date().toISOString(),
        },
      });
    },
  });

  app.use(globalLimiter);

  const tokenService = new TokenService(env);
  const authService = new AuthService(authRepo, tokenService, env);
  const usersService = new UsersService(authRepo);
  const walletsService = new WalletsService(ledgerRepo, authRepo);
  const beneficiariesService = new BeneficiariesService(ledgerRepo, authRepo);
  const transfersPaymentsService = new TransfersAndPaymentsService(ledgerRepo, opsRepo, authRepo);
  const disputesReconService = new DisputesAndReconService(ledgerRepo, opsRepo, authRepo);
  const riskService = new RiskService(riskRepo, authRepo, riskClient);
  const aiService = new AiService(aiRepo, ledgerRepo, opsRepo, riskRepo, authRepo, aiClient);

  let webhooksService: WebhooksAndSandboxService;
  const dispatcher: JobDispatcher =
    deps.jobDispatcher ??
    new InProcessJobDispatcher(
      async (payload) => webhooksService.processQueuedWebhook(payload.webhookEventId, payload.correlationId),
      async (payload) => {
        await notificationsRepo.createNotification(payload);
      }
    );
  webhooksService = new WebhooksAndSandboxService(
    env,
    webhooksRepo,
    notificationsRepo,
    opsRepo,
    ledgerRepo,
    transfersPaymentsService,
    authRepo,
    dispatcher
  );

  const v1 = express.Router();

  v1.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({
      status: "ok",
      service: "fincore-api",
      version: env.API_VERSION,
      timestamp: new Date().toISOString(),
    });
  });

  v1.get("/metrics", (_req: Request, res: Response) => {
    res.status(200).json(metrics.snapshot());
  });

  v1.get("/ready", async (_req: Request, res: Response) => {
    const [dbReady, redisReady] = await Promise.all([
      deps.checkDatabaseReady(),
      deps.checkRedisReady(),
    ]);
    const ready = dbReady && redisReady;
    res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "degraded",
      checks: {
        postgres: dbReady ? "up" : "down",
        redis: redisReady ? "up" : "down",
      },
      timestamp: new Date().toISOString(),
    });
  });

  // Swagger / OpenAPI UI
  const openApiPath = path.resolve(__dirname, "../../../docs/api/openapi.yaml");
  if (fs.existsSync(openApiPath)) {
    const spec = YAML.parse(fs.readFileSync(openApiPath, "utf8"));
    v1.use("/docs", swaggerUi.serve, swaggerUi.setup(spec));
  }

  v1.use(
    "/auth",
    createAuthRouter(authService, tokenService, (req: Request, res: Response, next: NextFunction) =>
      authLimiter(req, res, next)
    )
  );
  v1.use("/users", createUsersRouter(usersService, authService, tokenService));
  v1.use("/wallets", createWalletsRouter(walletsService, tokenService));
  v1.use("/beneficiaries", createBeneficiariesRouter(beneficiariesService, tokenService));
  v1.use("/ledger", createLedgerRouter(ledgerRepo, tokenService));
  v1.use("/transfers", createTransfersRouter(transfersPaymentsService, tokenService));
  v1.use("/payment-intents", createPaymentIntentsRouter(transfersPaymentsService, tokenService));
  v1.use("/refunds-reversals", createRefundsRouter(transfersPaymentsService, tokenService));
  v1.use("/statements", createStatementsRouter(transfersPaymentsService, tokenService));
  v1.use("/disputes", createDisputesRouter(disputesReconService, tokenService));
  v1.use("/reconciliation", createReconciliationRouter(disputesReconService, tokenService));
  v1.use("/risk", createRiskRouter(riskService, tokenService));
  v1.use("/ai", createAiRouter(aiService, authService, tokenService));
  v1.use("/webhooks", createWebhooksRouter(webhooksService, tokenService));
  v1.use("/notifications", createNotificationsRouter(webhooksService, tokenService));
  v1.use("/audit-logs", createAuditRouter(authRepo, tokenService));

  app.use(`/api/${env.API_VERSION}`, v1);

  app.use(notFoundMiddleware);
  app.use(errorHandlerMiddleware(logger));

  return app;
}

export function createPgHealthCheck(db: DbProvider) {
  return () => db.ping();
}
