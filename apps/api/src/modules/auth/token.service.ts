import crypto from "node:crypto";
import jwt, { SignOptions } from "jsonwebtoken";
import { UserRole } from "@fincore/shared-types";
import { ApiEnv } from "../../config/env";

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  type: "access";
}

export interface MfaChallengePayload {
  sub: string;
  email: string;
  type: "mfa_challenge";
}

export class TokenService {
  constructor(private readonly env: ApiEnv) {}

  signAccessToken(userId: string, email: string, role: UserRole): string {
    const options: SignOptions = {
      expiresIn: this.env.JWT_ACCESS_TTL as SignOptions["expiresIn"],
      issuer: "fincore-api",
    };
    return jwt.sign({ sub: userId, email, role, type: "access" }, this.env.JWT_ACCESS_SECRET, options);
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    const decoded = jwt.verify(token, this.env.JWT_ACCESS_SECRET, {
      issuer: "fincore-api",
    }) as AccessTokenPayload;
    if (decoded.type !== "access" || !decoded.sub || !decoded.role) {
      throw new Error("Invalid token type");
    }
    return decoded;
  }

  signMfaChallengeToken(userId: string, email: string): string {
    return jwt.sign(
      { sub: userId, email, type: "mfa_challenge" },
      this.env.JWT_ACCESS_SECRET,
      { expiresIn: "5m", issuer: "fincore-api" }
    );
  }

  verifyMfaChallengeToken(token: string): MfaChallengePayload {
    const decoded = jwt.verify(token, this.env.JWT_ACCESS_SECRET, {
      issuer: "fincore-api",
    }) as MfaChallengePayload;
    if (decoded.type !== "mfa_challenge" || !decoded.sub) {
      throw new Error("Invalid MFA challenge token");
    }
    return decoded;
  }

  generateOpaqueToken(): string {
    return crypto.randomBytes(32).toString("hex");
  }

  hashToken(rawToken: string): string {
    return crypto.createHash("sha256").update(rawToken).digest("hex");
  }

  generateMfaSecretSim(): string {
    return crypto.randomBytes(16).toString("hex");
  }

  /**
   * Generates a deterministic 6-digit simulated TOTP code for a 30-second window.
   */
  computeSimulatedTotp(secret: string, windowOffset = 0): string {
    const step = Math.floor(Date.now() / 30_000) + windowOffset;
    const digest = crypto
      .createHmac("sha256", secret)
      .update(String(step))
      .digest();
    const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
    const binary =
      (((digest[offset] ?? 0) & 0x7f) << 24) |
      (((digest[offset + 1] ?? 0) & 0xff) << 16) |
      (((digest[offset + 2] ?? 0) & 0xff) << 8) |
      ((digest[offset + 3] ?? 0) & 0xff);
    return String(binary % 1_000_000).padStart(6, "0");
  }

  verifySimulatedTotp(secret: string, code: string): boolean {
    for (const offset of [-1, 0, 1]) {
      const expected = this.computeSimulatedTotp(secret, offset);
      if (
        expected.length === code.length &&
        crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code))
      ) {
        return true;
      }
    }
    return false;
  }
}
