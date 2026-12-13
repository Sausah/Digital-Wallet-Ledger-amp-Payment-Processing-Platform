import crypto from "node:crypto";
import {
  RiskAlertDTO,
  RiskAlertStatus,
  RiskSeverity,
} from "@fincore/shared-types";
import { DbProvider } from "../../core/db";
import { NotFoundError } from "../../core/errors";

export interface RiskRuleTrigger {
  ruleCode: string;
  weight: string;
  detail: string;
}

export interface RiskAlertRecord {
  id: string;
  userId: string;
  walletId: string | null;
  transactionId: string | null;
  alertType: string;
  severity: RiskSeverity;
  riskScore: string;
  ruleTriggers: RiskRuleTrigger[];
  status: RiskAlertStatus;
  assignedAnalystId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RiskRepository {
  createAlert(input: {
    userId: string;
    walletId?: string | null;
    transactionId?: string | null;
    alertType: string;
    severity: RiskSeverity;
    riskScore: string;
    ruleTriggers: RiskRuleTrigger[];
  }): Promise<RiskAlertRecord>;
  findAlertById(id: string): Promise<RiskAlertRecord | null>;
  listAlerts(params: {
    status?: RiskAlertStatus;
    severity?: RiskSeverity;
    page: number;
    limit: number;
  }): Promise<{ items: RiskAlertRecord[]; total: number }>;
  updateAlert(
    id: string,
    patch: { status: RiskAlertStatus; assignedAnalystId?: string | null }
  ): Promise<RiskAlertRecord>;
}

export function toRiskAlertDTO(r: RiskAlertRecord): RiskAlertDTO {
  return {
    id: r.id,
    userId: r.userId,
    walletId: r.walletId,
    transactionId: r.transactionId,
    alertType: r.alertType,
    severity: r.severity,
    riskScore: r.riskScore,
    ruleTriggers: r.ruleTriggers,
    status: r.status,
    assignedAnalystId: r.assignedAnalystId,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

interface RiskAlertRow {
  id: string;
  user_id: string;
  wallet_id: string | null;
  transaction_id: string | null;
  alert_type: string;
  severity: RiskSeverity;
  risk_score: string;
  rule_triggers_json: RiskRuleTrigger[];
  status: RiskAlertStatus;
  assigned_analyst_id: string | null;
  created_at: Date;
  updated_at: Date;
}

function mapAlertRow(r: RiskAlertRow): RiskAlertRecord {
  return {
    id: r.id,
    userId: r.user_id,
    walletId: r.wallet_id,
    transactionId: r.transaction_id,
    alertType: r.alert_type,
    severity: r.severity,
    riskScore: Number(r.risk_score).toFixed(2),
    ruleTriggers: r.rule_triggers_json ?? [],
    status: r.status,
    assignedAnalystId: r.assigned_analyst_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class PgRiskRepository implements RiskRepository {
  constructor(private readonly db: DbProvider) {}

  async createAlert(input: {
    userId: string;
    walletId?: string | null;
    transactionId?: string | null;
    alertType: string;
    severity: RiskSeverity;
    riskScore: string;
    ruleTriggers: RiskRuleTrigger[];
  }): Promise<RiskAlertRecord> {
    const res = await this.db.query<RiskAlertRow>(
      `INSERT INTO risk_alerts (
         user_id, wallet_id, transaction_id, alert_type, severity, risk_score, rule_triggers_json
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING *`,
      [
        input.userId,
        input.walletId ?? null,
        input.transactionId ?? null,
        input.alertType,
        input.severity,
        input.riskScore,
        JSON.stringify(input.ruleTriggers),
      ]
    );
    return mapAlertRow(res.rows[0]!);
  }

  async findAlertById(id: string): Promise<RiskAlertRecord | null> {
    const res = await this.db.query<RiskAlertRow>(
      `SELECT * FROM risk_alerts WHERE id = $1`,
      [id]
    );
    return res.rows[0] ? mapAlertRow(res.rows[0]) : null;
  }

  async listAlerts(params: {
    status?: RiskAlertStatus;
    severity?: RiskSeverity;
    page: number;
    limit: number;
  }): Promise<{ items: RiskAlertRecord[]; total: number }> {
    const conds: string[] = [];
    const values: unknown[] = [];
    if (params.status) {
      values.push(params.status);
      conds.push(`status = $${values.length}`);
    }
    if (params.severity) {
      values.push(params.severity);
      conds.push(`severity = $${values.length}`);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM risk_alerts ${where}`,
      values
    );
    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const rows = await this.db.query<RiskAlertRow>(
      `SELECT * FROM risk_alerts ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return {
      items: rows.rows.map(mapAlertRow),
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }

  async updateAlert(
    id: string,
    patch: { status: RiskAlertStatus; assignedAnalystId?: string | null }
  ): Promise<RiskAlertRecord> {
    const res = await this.db.query<RiskAlertRow>(
      `UPDATE risk_alerts
       SET status = $2,
           assigned_analyst_id = COALESCE($3, assigned_analyst_id),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, patch.status, patch.assignedAnalystId ?? null]
    );
    if (!res.rows[0]) throw new NotFoundError("RiskAlert");
    return mapAlertRow(res.rows[0]);
  }
}

export class InMemoryRiskRepository implements RiskRepository {
  private readonly alerts = new Map<string, RiskAlertRecord>();

  async createAlert(input: {
    userId: string;
    walletId?: string | null;
    transactionId?: string | null;
    alertType: string;
    severity: RiskSeverity;
    riskScore: string;
    ruleTriggers: RiskRuleTrigger[];
  }): Promise<RiskAlertRecord> {
    const now = new Date();
    const record: RiskAlertRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      walletId: input.walletId ?? null,
      transactionId: input.transactionId ?? null,
      alertType: input.alertType,
      severity: input.severity,
      riskScore: input.riskScore,
      ruleTriggers: input.ruleTriggers,
      status: "OPEN",
      assignedAnalystId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.alerts.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findAlertById(id: string): Promise<RiskAlertRecord | null> {
    const a = this.alerts.get(id);
    return a ? structuredClone(a) : null;
  }

  async listAlerts(params: {
    status?: RiskAlertStatus;
    severity?: RiskSeverity;
    page: number;
    limit: number;
  }): Promise<{ items: RiskAlertRecord[]; total: number }> {
    let items = Array.from(this.alerts.values());
    if (params.status) items = items.filter((a) => a.status === params.status);
    if (params.severity) items = items.filter((a) => a.severity === params.severity);
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: items.slice(start, start + params.limit).map((a) => structuredClone(a)),
      total: items.length,
    };
  }

  async updateAlert(
    id: string,
    patch: { status: RiskAlertStatus; assignedAnalystId?: string | null }
  ): Promise<RiskAlertRecord> {
    const a = this.alerts.get(id);
    if (!a) throw new NotFoundError("RiskAlert");
    a.status = patch.status;
    if (patch.assignedAnalystId !== undefined) a.assignedAnalystId = patch.assignedAnalystId;
    a.updatedAt = new Date();
    return structuredClone(a);
  }
}
