import { KycStatus, KycTier, UserRole, UserStatus } from "@fincore/shared-types";
import { DbProvider } from "../../core/db";
import { ConflictError } from "../../core/errors";
import {
  AuditLogInput,
  AuditLogRecord,
  AuthRepository,
  CreateUserInput,
  RefreshTokenRecord,
  SensitiveActionTokenRecord,
  UpdateProfileInput,
  UserRecord,
} from "./auth.repository";

interface JoinedUserRow {
  id: string;
  email: string;
  password_hash: string;
  role: UserRole;
  status: UserStatus;
  mfa_enabled: boolean;
  mfa_secret_sim: string | null;
  failed_login_attempts: number;
  locked_until: Date | null;
  created_at: Date;
  updated_at: Date;
  full_name: string;
  phone_number: string | null;
  kyc_tier: KycTier;
  kyc_status: KycStatus;
  country_code: string;
  address_json: Record<string, string>;
  profile_updated_at: Date;
}

function mapUserRow(row: JoinedUserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    status: row.status,
    mfaEnabled: row.mfa_enabled,
    mfaSecretSim: row.mfa_secret_sim,
    failedLoginAttempts: row.failed_login_attempts,
    lockedUntil: row.locked_until,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    profile: {
      userId: row.id,
      fullName: row.full_name,
      phoneNumber: row.phone_number,
      kycTier: row.kyc_tier,
      kycStatus: row.kyc_status,
      countryCode: row.country_code,
      address: row.address_json ?? {},
      updatedAt: row.profile_updated_at,
    },
  };
}

const USER_SELECT_SQL = `
  SELECT
    u.id, u.email, u.password_hash, u.role, u.status,
    u.mfa_enabled, u.mfa_secret_sim, u.failed_login_attempts, u.locked_until,
    u.created_at, u.updated_at,
    p.full_name, p.phone_number, p.kyc_tier, p.kyc_status, p.country_code,
    p.address_json, p.updated_at AS profile_updated_at
  FROM users u
  JOIN user_profiles p ON p.user_id = u.id
`;

export class PgAuthRepository implements AuthRepository {
  constructor(private readonly db: DbProvider) {}

  async createUserWithProfile(input: CreateUserInput): Promise<UserRecord> {
    try {
      return await this.db.withTransaction(async (client) => {
        const userRes = await client.query<{ id: string }>(
          `INSERT INTO users (email, password_hash, role)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [input.email.toLowerCase(), input.passwordHash, input.role ?? "CUSTOMER"]
        );
        const userId = userRes.rows[0]!.id;

        await client.query(
          `INSERT INTO user_profiles (user_id, full_name, phone_number, country_code)
           VALUES ($1, $2, $3, $4)`,
          [userId, input.fullName, input.phoneNumber ?? null, input.countryCode]
        );

        const joined = await client.query<JoinedUserRow>(
          `${USER_SELECT_SQL} WHERE u.id = $1`,
          [userId]
        );
        return mapUserRow(joined.rows[0]!);
      });
    } catch (err: unknown) {
      if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
        throw new ConflictError("An account with this email already exists", "EMAIL_EXISTS");
      }
      throw err;
    }
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.db.query<JoinedUserRow>(
      `${USER_SELECT_SQL} WHERE LOWER(u.email) = LOWER($1)`,
      [email]
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    const res = await this.db.query<JoinedUserRow>(
      `${USER_SELECT_SQL} WHERE u.id = $1`,
      [userId]
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  async listUsers(params: {
    page: number;
    limit: number;
    role?: UserRole;
    status?: UserStatus;
    search?: string;
  }): Promise<{ items: UserRecord[]; total: number }> {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (params.role) {
      values.push(params.role);
      conditions.push(`u.role = $${values.length}`);
    }
    if (params.status) {
      values.push(params.status);
      conditions.push(`u.status = $${values.length}`);
    }
    if (params.search) {
      values.push(`%${params.search}%`);
      conditions.push(`(u.email ILIKE $${values.length} OR p.full_name ILIKE $${values.length})`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM users u JOIN user_profiles p ON p.user_id = u.id ${where}`,
      values
    );

    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const rowsRes = await this.db.query<JoinedUserRow>(
      `${USER_SELECT_SQL} ${where} ORDER BY u.created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );

    return {
      items: rowsRes.rows.map(mapUserRow),
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }

  async recordFailedLogin(userId: string, attempts: number, lockedUntil: Date | null): Promise<void> {
    await this.db.query(
      `UPDATE users
       SET failed_login_attempts = $2,
           locked_until = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [userId, attempts, lockedUntil]
    );
  }

  async resetLoginFailures(userId: string): Promise<void> {
    await this.db.query(
      `UPDATE users
       SET failed_login_attempts = 0,
           locked_until = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [userId]
    );
  }

  async updateMfa(userId: string, enabled: boolean, secretSim: string | null): Promise<UserRecord> {
    await this.db.query(
      `UPDATE users
       SET mfa_enabled = $2,
           mfa_secret_sim = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [userId, enabled, secretSim]
    );
    const updated = await this.findUserById(userId);
    if (!updated) throw new Error("User not found after MFA update");
    return updated;
  }

  async updateUserProfile(userId: string, input: UpdateProfileInput): Promise<UserRecord> {
    const sets: string[] = ["updated_at = NOW()"];
    const values: unknown[] = [userId];

    if (input.fullName !== undefined) {
      values.push(input.fullName);
      sets.push(`full_name = $${values.length}`);
    }
    if (input.phoneNumber !== undefined) {
      values.push(input.phoneNumber);
      sets.push(`phone_number = $${values.length}`);
    }
    if (input.countryCode !== undefined) {
      values.push(input.countryCode);
      sets.push(`country_code = $${values.length}`);
    }
    if (input.address !== undefined) {
      values.push(JSON.stringify(input.address));
      sets.push(`address_json = $${values.length}::jsonb`);
    }

    await this.db.query(
      `UPDATE user_profiles SET ${sets.join(", ")} WHERE user_id = $1`,
      values
    );
    const updated = await this.findUserById(userId);
    if (!updated) throw new Error("User not found after profile update");
    return updated;
  }

  async updateUserRoleAndStatus(
    userId: string,
    role: UserRole,
    status?: UserStatus
  ): Promise<UserRecord> {
    await this.db.query(
      `UPDATE users
       SET role = $2,
           status = COALESCE($3, status),
           updated_at = NOW()
       WHERE id = $1`,
      [userId, role, status ?? null]
    );
    const updated = await this.findUserById(userId);
    if (!updated) throw new Error("User not found after role update");
    return updated;
  }

  async createRefreshToken(input: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<RefreshTokenRecord> {
    const res = await this.db.query<{
      id: string;
      user_id: string;
      token_hash: string;
      family_id: string;
      expires_at: Date;
      revoked_at: Date | null;
      replaced_by_token_id: string | null;
      ip_address: string | null;
      user_agent: string | null;
      created_at: Date;
    }>(
      `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [input.userId, input.tokenHash, input.familyId, input.expiresAt, input.ipAddress, input.userAgent]
    );
    const r = res.rows[0]!;
    return {
      id: r.id,
      userId: r.user_id,
      tokenHash: r.token_hash,
      familyId: r.family_id,
      expiresAt: r.expires_at,
      revokedAt: r.revoked_at,
      replacedByTokenId: r.replaced_by_token_id,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      createdAt: r.created_at,
    };
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const res = await this.db.query<{
      id: string;
      user_id: string;
      token_hash: string;
      family_id: string;
      expires_at: Date;
      revoked_at: Date | null;
      replaced_by_token_id: string | null;
      ip_address: string | null;
      user_agent: string | null;
      created_at: Date;
    }>(`SELECT * FROM refresh_tokens WHERE token_hash = $1`, [tokenHash]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: r.id,
      userId: r.user_id,
      tokenHash: r.token_hash,
      familyId: r.family_id,
      expiresAt: r.expires_at,
      revokedAt: r.revoked_at,
      replacedByTokenId: r.replaced_by_token_id,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      createdAt: r.created_at,
    };
  }

  async rotateRefreshToken(oldTokenId: string, newTokenId: string): Promise<void> {
    await this.db.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW(),
           replaced_by_token_id = $2
       WHERE id = $1`,
      [oldTokenId, newTokenId]
    );
  }

  async revokeRefreshToken(tokenId: string): Promise<void> {
    await this.db.query(
      `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1`,
      [tokenId]
    );
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.db.query(
      `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, NOW()) WHERE family_id = $1`,
      [familyId]
    );
  }

  async createSensitiveActionToken(input: {
    userId: string;
    actionScope: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<SensitiveActionTokenRecord> {
    const res = await this.db.query<{
      id: string;
      user_id: string;
      action_scope: string;
      token_hash: string;
      expires_at: Date;
      used_at: Date | null;
      created_at: Date;
    }>(
      `INSERT INTO sensitive_action_tokens (user_id, action_scope, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [input.userId, input.actionScope, input.tokenHash, input.expiresAt]
    );
    const r = res.rows[0]!;
    return {
      id: r.id,
      userId: r.user_id,
      actionScope: r.action_scope,
      tokenHash: r.token_hash,
      expiresAt: r.expires_at,
      usedAt: r.used_at,
      createdAt: r.created_at,
    };
  }

  async consumeSensitiveActionToken(
    userId: string,
    actionScope: string,
    tokenHash: string
  ): Promise<SensitiveActionTokenRecord | null> {
    const res = await this.db.query<{
      id: string;
      user_id: string;
      action_scope: string;
      token_hash: string;
      expires_at: Date;
      used_at: Date | null;
      created_at: Date;
    }>(
      `UPDATE sensitive_action_tokens
       SET used_at = NOW()
       WHERE user_id = $1
         AND action_scope = $2
         AND token_hash = $3
         AND used_at IS NULL
         AND expires_at > NOW()
       RETURNING *`,
      [userId, actionScope, tokenHash]
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: r.id,
      userId: r.user_id,
      actionScope: r.action_scope,
      tokenHash: r.token_hash,
      expiresAt: r.expires_at,
      usedAt: r.used_at,
      createdAt: r.created_at,
    };
  }

  async insertAuditLog(input: AuditLogInput): Promise<AuditLogRecord> {
    const res = await this.db.query<{
      id: string;
      correlation_id: string;
      actor_user_id: string | null;
      actor_role: string | null;
      action: string;
      resource_type: string;
      resource_id: string | null;
      before_state_json: unknown;
      after_state_json: unknown;
      ip_address: string | null;
      user_agent: string | null;
      created_at: Date;
    }>(
      `INSERT INTO audit_logs (
         correlation_id, actor_user_id, actor_role, action,
         resource_type, resource_id, before_state_json, after_state_json,
         ip_address, user_agent
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)
       RETURNING *`,
      [
        input.correlationId,
        input.actorUserId,
        input.actorRole,
        input.action,
        input.resourceType,
        input.resourceId,
        input.beforeState !== undefined ? JSON.stringify(input.beforeState) : null,
        input.afterState !== undefined ? JSON.stringify(input.afterState) : null,
        input.ipAddress ?? null,
        input.userAgent ?? null,
      ]
    );
    const r = res.rows[0]!;
    return {
      id: r.id,
      correlationId: r.correlation_id,
      actorUserId: r.actor_user_id,
      actorRole: r.actor_role,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      beforeState: r.before_state_json,
      afterState: r.after_state_json,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      createdAt: r.created_at,
    };
  }

  async listAuditLogs(params: {
    page: number;
    limit: number;
    actorUserId?: string;
    resourceType?: string;
  }): Promise<{ items: AuditLogRecord[]; total: number }> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    if (params.actorUserId) {
      values.push(params.actorUserId);
      conditions.push(`actor_user_id = $${values.length}`);
    }
    if (params.resourceType) {
      values.push(params.resourceType);
      conditions.push(`resource_type = $${values.length}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM audit_logs ${where}`,
      values
    );

    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const rowsRes = await this.db.query<{
      id: string;
      correlation_id: string;
      actor_user_id: string | null;
      actor_role: string | null;
      action: string;
      resource_type: string;
      resource_id: string | null;
      before_state_json: unknown;
      after_state_json: unknown;
      ip_address: string | null;
      user_agent: string | null;
      created_at: Date;
    }>(
      `SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );

    return {
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        correlationId: r.correlation_id,
        actorUserId: r.actor_user_id,
        actorRole: r.actor_role,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        beforeState: r.before_state_json,
        afterState: r.after_state_json,
        ipAddress: r.ip_address,
        userAgent: r.user_agent,
        createdAt: r.created_at,
      })),
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }
}
