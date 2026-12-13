import { PaginationMeta, UserDTO, UserRole, UserStatus } from "@fincore/shared-types";
import { ForbiddenError, NotFoundError } from "../../core/errors";
import { AuthRepository, toUserDTO, UpdateProfileInput } from "../auth/auth.repository";
import { RequestMeta } from "../auth/auth.service";

export class UsersService {
  constructor(private readonly repo: AuthRepository) {}

  async getUserById(userId: string): Promise<UserDTO> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError("User");
    return toUserDTO(user);
  }

  async updateProfile(
    actorUserId: string,
    actorRole: UserRole,
    targetUserId: string,
    input: UpdateProfileInput,
    meta: RequestMeta
  ): Promise<UserDTO> {
    const existing = await this.repo.findUserById(targetUserId);
    if (!existing) throw new NotFoundError("User");

    const updated = await this.repo.updateUserProfile(targetUserId, input);
    await this.repo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "USER_PROFILE_UPDATED",
      resourceType: "USER_PROFILE",
      resourceId: targetUserId,
      beforeState: existing.profile,
      afterState: updated.profile,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toUserDTO(updated);
  }

  async listUsers(params: {
    page: number;
    limit: number;
    role?: UserRole;
    status?: UserStatus;
    search?: string;
  }): Promise<{ data: UserDTO[]; pagination: PaginationMeta }> {
    const { items, total } = await this.repo.listUsers(params);
    return {
      data: items.map(toUserDTO),
      pagination: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  async updateRoleAndStatus(
    actorUserId: string,
    actorRole: UserRole,
    targetUserId: string,
    input: { role: UserRole; status?: UserStatus },
    meta: RequestMeta
  ): Promise<UserDTO> {
    if (actorUserId === targetUserId && input.role !== "PLATFORM_ADMIN") {
      throw new ForbiddenError("Platform administrators cannot demote their own role");
    }

    const existing = await this.repo.findUserById(targetUserId);
    if (!existing) throw new NotFoundError("User");

    const updated = await this.repo.updateUserRoleAndStatus(targetUserId, input.role, input.status);
    await this.repo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "USER_ROLE_STATUS_UPDATED",
      resourceType: "USER",
      resourceId: targetUserId,
      beforeState: { role: existing.role, status: existing.status },
      afterState: { role: updated.role, status: updated.status },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toUserDTO(updated);
  }
}
