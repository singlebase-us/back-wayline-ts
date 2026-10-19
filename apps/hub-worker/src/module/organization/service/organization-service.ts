import type { AuditEvent } from "../../audit/domain/audit-event";
import { decodeCursor, encodeCursor } from "../../shared/app/pagination";
import type { HubTransaction } from "../../shared/app/transaction";
import type { ActorContext } from "../../shared/domain/actor";
import { isUuid } from "../../shared/domain/validation";
import type {
  CreateOrganizationRequest,
  DeletedOrganizationResult,
  ListOrganizationsRequest,
  OrganizationPage,
  OrganizationResult,
  UpdateOrganizationRequest,
} from "../app/dto";
import { organizationErrors } from "../domain/error";
import type {
  Organization,
  OrganizationMembership,
  OrganizationStatus,
} from "../domain/organization";

export class OrganizationService {
  constructor(
    private readonly transaction: HubTransaction,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(
    actor: ActorContext | null,
    request: CreateOrganizationRequest,
    requestId: string,
  ): Promise<OrganizationResult> {
    const user = requireActor(actor, "user");
    const name = normalizeName(request.name);
    const now = this.now();
    const organization: Organization = {
      id: crypto.randomUUID(),
      ownerHubUserId: user.id,
      name,
      status: "active",
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };
    const membership: OrganizationMembership = {
      id: crypto.randomUUID(),
      organizationId: organization.id,
      hubUserId: user.id,
      role: "owner",
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };
    await this.transaction.run(async ({ organizations, audits }) => {
      await organizations.createOrganization(organization);
      await organizations.createMembership(membership);
      await audits.append(
        auditEvent(
          user,
          "organization.created",
          organization.id,
          organization.id,
          requestId,
          {
            name: { to: name },
            status: { to: "active" },
          },
          now,
        ),
      );
    });
    return { organization, currentUserRole: "owner" };
  }

  async list(
    actor: ActorContext | null,
    request: ListOrganizationsRequest,
  ): Promise<OrganizationPage> {
    const authenticated = requireAuthenticatedActor(actor);
    validateListRequest(request);
    const cursor = decodeCursor(request.cursor);
    if (cursor === null) throw organizationErrors.invalidInput;
    const query = {
      limit: request.limit + 1,
      ...(cursor ? { cursor } : {}),
      ...(request.status ? { status: request.status } : {}),
      ...(request.ownerHubUserId ? { ownerHubUserId: request.ownerHubUserId } : {}),
    };
    return await this.transaction.run(async ({ organizations }) => {
      const results: OrganizationResult[] =
        authenticated.type === "user"
          ? (await organizations.listForUser(authenticated.id, query)).map((item) => ({
              organization: item.organization,
              currentUserRole: item.role,
            }))
          : (await organizations.listAll(query)).map((organization) => ({ organization }));
      return organizationPage(results, request.limit);
    });
  }

  async get(actor: ActorContext | null, id: string): Promise<OrganizationResult> {
    const authenticated = requireAuthenticatedActor(actor);
    if (!isUuid(id)) throw organizationErrors.invalidInput;
    return await this.transaction.run(async ({ organizations }) => {
      const organization = await organizations.findById(id);
      if (!organization) throw organizationErrors.notFound;
      if (authenticated.type === "admin") return { organization };
      const membership = await organizations.findMembership(id, authenticated.id);
      if (!membership) throw organizationErrors.notFound;
      return { organization, currentUserRole: membership.role };
    });
  }

  async update(
    actor: ActorContext | null,
    id: string,
    request: UpdateOrganizationRequest,
    requestId: string,
  ): Promise<OrganizationResult> {
    const user = requireActor(actor, "user");
    if (!isUuid(id) || (request.name === undefined && request.status === undefined)) {
      throw organizationErrors.invalidInput;
    }
    const normalizedName = request.name === undefined ? undefined : normalizeName(request.name);
    return await this.transaction.run(async ({ organizations, audits }) => {
      const organization = await organizations.findById(id);
      if (!organization) throw organizationErrors.notFound;
      const membership = await organizations.findMembership(id, user.id);
      if (!membership) throw organizationErrors.notFound;
      if (membership.role !== "owner") throw organizationErrors.ownerRequired;
      if (organization.status === "archived") throw organizationErrors.stateConflict;
      if (request.status && !allowedTransition(organization.status, request.status)) {
        throw organizationErrors.stateConflict;
      }
      const patch: Partial<Pick<Organization, "name" | "status">> = {};
      const changes: Record<string, unknown> = {};
      if (normalizedName !== undefined && normalizedName !== organization.name) {
        patch.name = normalizedName;
        changes.name = { from: organization.name, to: normalizedName };
      }
      if (request.status !== undefined && request.status !== organization.status) {
        patch.status = request.status;
        changes.status = { from: organization.status, to: request.status };
      }
      if (Object.keys(patch).length === 0) {
        return { organization, currentUserRole: membership.role };
      }
      const now = this.now();
      const updated = await organizations.update(id, patch, now);
      if (!updated) throw organizationErrors.notFound;
      await audits.append(
        auditEvent(user, "organization.updated", id, id, requestId, changes, now),
      );
      return { organization: updated, currentUserRole: membership.role };
    });
  }

  async softDelete(
    actor: ActorContext | null,
    id: string,
    requestId: string,
  ): Promise<DeletedOrganizationResult> {
    const admin = requireActor(actor, "admin");
    if (!isUuid(id)) throw organizationErrors.invalidInput;
    return await this.transaction.run(async ({ organizations, audits }) => {
      const now = this.now();
      const result = await organizations.softDelete(id, now);
      if (!result) throw organizationErrors.notFound;
      if (result.changed) {
        await audits.append(
          auditEvent(
            admin,
            "organization.deleted",
            id,
            id,
            requestId,
            {
              is_deleted: { from: false, to: true },
            },
            now,
          ),
        );
      }
      return { id };
    });
  }
}

function requireAuthenticatedActor(actor: ActorContext | null): ActorContext {
  if (!actor || !isUuid(actor.id)) throw organizationErrors.authenticationRequired;
  return actor;
}

function requireActor(actor: ActorContext | null, type: ActorContext["type"]): ActorContext {
  const authenticated = requireAuthenticatedActor(actor);
  if (authenticated.type !== type) throw organizationErrors.actorForbidden;
  return authenticated;
}

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name || name.length > 255) throw organizationErrors.invalidInput;
  return name;
}

function validateListRequest(request: ListOrganizationsRequest): void {
  if (!Number.isSafeInteger(request.limit) || request.limit < 1 || request.limit > 100) {
    throw organizationErrors.invalidInput;
  }
  if (request.ownerHubUserId && !isUuid(request.ownerHubUserId)) {
    throw organizationErrors.invalidInput;
  }
}

function allowedTransition(current: OrganizationStatus, next: OrganizationStatus): boolean {
  if (current === next) return true;
  if (current === "active") return next === "suspended" || next === "archived";
  if (current === "suspended") return next === "active" || next === "archived";
  return false;
}

function organizationPage(items: OrganizationResult[], limit: number): OrganizationPage {
  const hasNext = items.length > limit;
  const pageItems = hasNext ? items.slice(0, limit) : items;
  const last = pageItems.at(-1)?.organization;
  return {
    items: pageItems,
    nextCursor: hasNext && last ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null,
  };
}

function auditEvent(
  actor: ActorContext,
  action: string,
  resourceId: string,
  organizationId: string | null,
  requestId: string,
  changes: Record<string, unknown>,
  createdAt: Date,
): AuditEvent {
  return {
    id: crypto.randomUUID(),
    actorType: actor.type,
    actorId: actor.id,
    action,
    resourceType: "organization",
    resourceId,
    organizationId,
    requestId,
    changes,
    createdAt,
  };
}
