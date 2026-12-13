import { BeneficiaryDTO, CurrencyCode, PaginationMeta, UserRole } from "@fincore/shared-types";
import { ForbiddenError, NotFoundError } from "../../core/errors";
import { AuthRepository } from "../auth/auth.repository";
import { RequestMeta } from "../auth/auth.service";
import { LedgerRepository, toBeneficiaryDTO } from "../ledger/ledger.repository";

export class BeneficiariesService {
  constructor(
    private readonly ledgerRepo: LedgerRepository,
    private readonly authRepo: AuthRepository
  ) {}

  async createBeneficiary(
    actorUserId: string,
    actorRole: UserRole,
    input: {
      nickname: string;
      recipientName: string;
      accountIdentifier: string;
      routingCodeSim?: string;
      currency: CurrencyCode;
    },
    meta: RequestMeta
  ): Promise<BeneficiaryDTO> {
    const created = await this.ledgerRepo.createBeneficiary({
      ownerUserId: actorUserId,
      ...input,
    });

    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "BENEFICIARY_CREATED",
      resourceType: "BENEFICIARY",
      resourceId: created.id,
      afterState: { nickname: created.nickname, currency: created.currency },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toBeneficiaryDTO(created);
  }

  async listBeneficiaries(
    ownerUserId: string,
    params: { currency?: CurrencyCode; page: number; limit: number }
  ): Promise<{ data: BeneficiaryDTO[]; pagination: PaginationMeta }> {
    const { items, total } = await this.ledgerRepo.listBeneficiaries({
      ownerUserId,
      currency: params.currency,
      page: params.page,
      limit: params.limit,
    });
    return {
      data: items.map(toBeneficiaryDTO),
      pagination: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  async removeBeneficiary(
    actorUserId: string,
    actorRole: UserRole,
    beneficiaryId: string,
    meta: RequestMeta
  ): Promise<void> {
    const existing = await this.ledgerRepo.findBeneficiaryById(beneficiaryId);
    if (!existing || existing.status === "REMOVED") {
      throw new NotFoundError("Beneficiary");
    }
    if (existing.ownerUserId !== actorUserId && actorRole !== "PLATFORM_ADMIN") {
      throw new ForbiddenError("You are not authorized to remove this beneficiary");
    }

    await this.ledgerRepo.removeBeneficiary(beneficiaryId);
    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "BENEFICIARY_REMOVED",
      resourceType: "BENEFICIARY",
      resourceId: beneficiaryId,
      beforeState: { status: existing.status },
      afterState: { status: "REMOVED" },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }
}
