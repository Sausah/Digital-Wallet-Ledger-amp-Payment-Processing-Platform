import { CURRENCIES, CreateBeneficiarySchema } from "@fincore/shared-types";
import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { authenticateJwt } from "../../middleware/auth";
import { validateBody, validateQuery } from "../../middleware/validate";
import { RequestMeta } from "../auth/auth.service";
import { TokenService } from "../auth/token.service";
import { BeneficiariesService } from "./beneficiaries.service";

const ListBeneficiariesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  currency: z.enum(CURRENCIES).optional(),
});

function getMeta(req: Request): RequestMeta {
  return {
    correlationId: req.correlationId,
    ipAddress: req.ip ?? null,
    userAgent: req.header("user-agent") ?? null,
  };
}

export function createBeneficiariesRouter(
  beneficiariesService: BeneficiariesService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.post(
    "/",
    requireAuth,
    validateBody(CreateBeneficiarySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const beneficiary = await beneficiariesService.createBeneficiary(
          req.auth!.userId,
          req.auth!.role,
          req.body,
          getMeta(req)
        );
        res.status(201).json({ beneficiary });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/",
    requireAuth,
    validateQuery(ListBeneficiariesQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const query = ListBeneficiariesQuerySchema.parse(req.query);
        const result = await beneficiariesService.listBeneficiaries(req.auth!.userId, query);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    "/:beneficiaryId",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await beneficiariesService.removeBeneficiary(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.beneficiaryId),
          getMeta(req)
        );
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
