import {
  CurrencyCode,
  FeePreviewDTO,
  PaginationMeta,
  RiskAlertDTO,
  RiskAlertStatus,
  RiskEvaluationDTO,
  RiskSeverity,
  UserRole,
} from "@fincore/shared-types";
import { AppError, NotFoundError } from "../../core/errors";
import { AuthRepository } from "../auth/auth.repository";
import { RequestMeta } from "../auth/auth.service";
import { RiskRepository, toRiskAlertDTO } from "./risk.repository";

export interface RiskEngineClient {
  evaluateRisk(
    input: {
      userId: string;
      walletId: string;
      txType: string;
      amount: string;
      currency: CurrencyCode;
      txCountLastHour: number;
      historicalAmounts: string[];
      isNewCounterparty: boolean;
      isCrossBorder: boolean;
    },
    correlationId: string
  ): Promise<Omit<RiskEvaluationDTO, "alert">>;

  previewFees(
    input: { grossAmount: string; feeBps: number; fixedFee: string },
    correlationId: string
  ): Promise<FeePreviewDTO>;
}

export class HttpRiskEngineClient implements RiskEngineClient {
  constructor(
    private readonly baseUrl: string,
    private readonly internalToken: string
  ) {}

  async evaluateRisk(
    input: {
      userId: string;
      walletId: string;
      txType: string;
      amount: string;
      currency: CurrencyCode;
      txCountLastHour: number;
      historicalAmounts: string[];
      isNewCounterparty: boolean;
      isCrossBorder: boolean;
    },
    correlationId: string
  ): Promise<Omit<RiskEvaluationDTO, "alert">> {
    const res = await fetch(`${this.baseUrl}/api/v1/risk/evaluate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.internalToken}`,
        "X-Correlation-ID": correlationId,
      },
      body: JSON.stringify({
        user_id: input.userId,
        wallet_id: input.walletId,
        tx_type: input.txType,
        amount: input.amount,
        currency: input.currency,
        tx_count_last_hour: input.txCountLastHour,
        historical_amounts: input.historicalAmounts,
        is_new_counterparty: input.isNewCounterparty,
        is_cross_border: input.isCrossBorder,
      }),
    });

    if (!res.ok) {
      throw new AppError(502, "RISK_SERVICE_UNAVAILABLE", "FastAPI risk service request failed");
    }

    const body = (await res.json()) as {
      risk_score: string;
      severity: RiskSeverity;
      recommended_action: string;
      should_create_alert: boolean;
      alert_type: string;
      triggers: Array<{ rule_code: string; weight: string; detail: string }>;
    };

    return {
      riskScore: body.risk_score,
      severity: body.severity,
      recommendedAction: body.recommended_action,
      shouldCreateAlert: body.should_create_alert,
      alertType: body.alert_type,
      triggers: body.triggers.map((t) => ({
        ruleCode: t.rule_code,
        weight: t.weight,
        detail: t.detail,
      })),
    };
  }

  async previewFees(
    input: { grossAmount: string; feeBps: number; fixedFee: string },
    correlationId: string
  ): Promise<FeePreviewDTO> {
    const res = await fetch(`${this.baseUrl}/api/v1/finance/fees`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.internalToken}`,
        "X-Correlation-ID": correlationId,
      },
      body: JSON.stringify({
        gross_amount: input.grossAmount,
        fee_bps: input.feeBps,
        fixed_fee: input.fixedFee,
      }),
    });

    if (!res.ok) {
      throw new AppError(502, "RISK_SERVICE_UNAVAILABLE", "FastAPI finance service request failed");
    }

    const body = (await res.json()) as {
      gross_amount: string;
      fee_amount: string;
      net_amount: string;
    };

    return {
      grossAmount: body.gross_amount,
      feeAmount: body.fee_amount,
      netAmount: body.net_amount,
    };
  }
}

export class RiskService {
  constructor(
    private readonly riskRepo: RiskRepository,
    private readonly authRepo: AuthRepository,
    private readonly riskClient: RiskEngineClient
  ) {}

  async previewFees(
    input: { grossAmount: string; feeBps: number; fixedFee: string },
    correlationId: string
  ): Promise<FeePreviewDTO> {
    return this.riskClient.previewFees(input, correlationId);
  }

  async evaluateAndPersistAlert(
    actorUserId: string,
    actorRole: UserRole,
    input: {
      userId: string;
      walletId: string;
      transactionId?: string;
      txType: string;
      amount: string;
      currency: CurrencyCode;
      txCountLastHour: number;
      historicalAmounts: string[];
      isNewCounterparty: boolean;
      isCrossBorder: boolean;
    },
    meta: RequestMeta
  ): Promise<RiskEvaluationDTO> {
    const evaluation = await this.riskClient.evaluateRisk(input, meta.correlationId);

    let createdAlert: RiskAlertDTO | undefined;
    if (evaluation.shouldCreateAlert) {
      const record = await this.riskRepo.createAlert({
        userId: input.userId,
        walletId: input.walletId,
        transactionId: input.transactionId ?? null,
        alertType: evaluation.alertType,
        severity: evaluation.severity,
        riskScore: evaluation.riskScore,
        ruleTriggers: evaluation.triggers,
      });
      createdAlert = toRiskAlertDTO(record);

      await this.authRepo.insertAuditLog({
        correlationId: meta.correlationId,
        actorUserId,
        actorRole,
        action: "RISK_ALERT_CREATED",
        resourceType: "RISK_ALERT",
        resourceId: record.id,
        afterState: {
          severity: record.severity,
          riskScore: record.riskScore,
          alertType: record.alertType,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    }

    return {
      ...evaluation,
      ...(createdAlert ? { alert: createdAlert } : {}),
    };
  }

  async listAlerts(params: {
    status?: RiskAlertStatus;
    severity?: RiskSeverity;
    page: number;
    limit: number;
  }): Promise<{ data: RiskAlertDTO[]; pagination: PaginationMeta }> {
    const { items, total } = await this.riskRepo.listAlerts(params);
    return {
      data: items.map(toRiskAlertDTO),
      pagination: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  async updateAlert(
    actorUserId: string,
    actorRole: UserRole,
    alertId: string,
    patch: { status: RiskAlertStatus; assignedAnalystId?: string },
    meta: RequestMeta
  ): Promise<RiskAlertDTO> {
    const existing = await this.riskRepo.findAlertById(alertId);
    if (!existing) throw new NotFoundError("RiskAlert");

    const updated = await this.riskRepo.updateAlert(alertId, patch);
    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "RISK_ALERT_UPDATED",
      resourceType: "RISK_ALERT",
      resourceId: alertId,
      beforeState: { status: existing.status },
      afterState: { status: updated.status, assignedAnalystId: updated.assignedAnalystId },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toRiskAlertDTO(updated);
  }
}
