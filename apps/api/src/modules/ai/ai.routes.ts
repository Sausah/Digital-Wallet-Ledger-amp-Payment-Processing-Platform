import {
  AgentApprovalDecisionSchema,
  AiFeedbackSchema,
  AiQuerySchema,
  StartAgentWorkflowSchema,
} from "@fincore/shared-types";
import { NextFunction, Request, Response, Router } from "express";
import {
  authenticateJwt,
  requireRoles,
  requireSensitiveReauth,
} from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import { AuthService, RequestMeta } from "../auth/auth.service";
import { TokenService } from "../auth/token.service";
import { AiService } from "./ai.service";

function getMeta(req: Request): RequestMeta {
  return {
    correlationId: req.correlationId,
    ipAddress: req.ip ?? null,
    userAgent: req.header("user-agent") ?? null,
  };
}

export function createAiRouter(
  aiService: AiService,
  authService: AuthService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.post(
    "/assistant/query",
    requireAuth,
    validateBody(AiQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await aiService.queryAssistant(
          req.auth!.userId,
          req.auth!.role,
          req.body,
          getMeta(req)
        );
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get("/conversations", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const conversations = await aiService.listConversations(req.auth!.userId);
      res.status(200).json({ data: conversations });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    "/conversations/:conversationId",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const conversation = await aiService.getConversation(
          req.auth!.userId,
          String(req.params.conversationId)
        );
        res.status(200).json({ conversation });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/messages/:messageId/feedback",
    requireAuth,
    validateBody(AiFeedbackSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await aiService.submitFeedback(
          req.auth!.userId,
          String(req.params.messageId),
          req.body.rating,
          req.body.comment
        );
        res.status(200).json({ status: "recorded" });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/agent/workflows",
    requireAuth,
    validateBody(StartAgentWorkflowSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const workflow = await aiService.startAgentWorkflow(
          req.auth!.userId,
          req.auth!.role,
          req.body,
          getMeta(req)
        );
        res.status(201).json({ workflow });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/agent/workflows",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const workflows = await aiService.listWorkflows(req.auth!.userId, req.auth!.role);
        res.status(200).json({ data: workflows });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/agent/workflows/:workflowId",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const workflow = await aiService.getWorkflow(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.workflowId)
        );
        res.status(200).json({ workflow });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/agent/workflows/:workflowId/retry",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const workflow = await aiService.retryWorkflow(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.workflowId),
          getMeta(req)
        );
        res.status(200).json({ workflow });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/agent/workflows/:workflowId/decision",
    requireAuth,
    requireRoles("OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    requireSensitiveReauth(authService, "AGENT_APPROVAL"),
    validateBody(AgentApprovalDecisionSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const workflow = await aiService.decideAndExecuteWorkflow(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.workflowId),
          req.body,
          getMeta(req)
        );
        res.status(200).json({ workflow });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
