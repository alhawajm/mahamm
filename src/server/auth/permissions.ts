import type { Prisma, Role } from "../../generated/prisma/client.ts";

export interface Actor {
  readonly id: string;
  readonly role: Role;
  readonly active: boolean;
}

export interface TaskResource {
  readonly id: string;
  readonly ownerId: string;
  readonly creatorId: string;
  readonly requesterId: string;
  readonly isPrivate: boolean;
  readonly reviewerId?: string | null;
}

interface AttachmentResource extends TaskResource {
  readonly uploaderId: string;
}

interface RecurrenceResource extends TaskResource {
  readonly recurrenceOwnerId: string | null;
}

export interface ProjectResource {
  readonly ownerId: string;
}

export interface UserTarget {
  readonly userId: string;
}

interface WorkAccount {
  readonly id: string;
  readonly microsoftOid: string | null;
}

export type Action =
  | "task.read"
  | "task.comment"
  | "task.create"
  | "task.edit"
  | "task.changeOwner"
  | "task.changePrivacy"
  | "task.delete"
  | "task.transition"
  | "task.review"
  | "task.cancel"
  | "task.answerRequest"
  | "task.manageRequest"
  | "task.recurrence.manage"
  | "attachment.add"
  | "attachment.remove"
  | "project.read"
  | "project.create"
  | "project.edit"
  | "project.archive"
  | "project.delete"
  | "project.pin"
  | "team.read"
  | "team.counts.read"
  | "overview.read"
  | "stats.read"
  | "review.decide"
  | "review.finish"
  | "template.edit"
  | "preferences.update"
  | "invitation.issue"
  | "admin.manage";

type Resource =
  | TaskResource
  | AttachmentResource
  | RecurrenceResource
  | ProjectResource
  | UserTarget
  | WorkAccount;
type MaybeActor = Actor | null | undefined;

const roles: ReadonlySet<Role> = new Set([
  "MEMBER",
  "MANAGER",
  "EXECUTIVE",
  "ADMIN",
]);

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function activeActor(actor: MaybeActor): actor is Actor {
  return (
    !!actor &&
    typeof actor === "object" &&
    identifier(actor.id) &&
    actor.active === true &&
    roles.has(actor.role)
  );
}

function elevated(actor: Actor): boolean {
  return (
    actor.role === "MANAGER" ||
    actor.role === "EXECUTIVE" ||
    actor.role === "ADMIN"
  );
}

function taskResource(
  resource: Resource | undefined,
): resource is TaskResource {
  return (
    !!resource &&
    typeof resource === "object" &&
    "id" in resource &&
    identifier(resource.id) &&
    "ownerId" in resource &&
    identifier(resource.ownerId) &&
    "creatorId" in resource &&
    identifier(resource.creatorId) &&
    "requesterId" in resource &&
    identifier(resource.requesterId) &&
    "isPrivate" in resource &&
    typeof resource.isPrivate === "boolean" &&
    (!("reviewerId" in resource) ||
      resource.reviewerId === null ||
      identifier(resource.reviewerId))
  );
}

function visibleTask(
  actor: Actor,
  resource: Resource | undefined,
): resource is TaskResource {
  return (
    taskResource(resource) &&
    (!resource.isPrivate || resource.ownerId === actor.id)
  );
}

function projectResource(
  resource: Resource | undefined,
): resource is ProjectResource {
  return (
    !!resource &&
    typeof resource === "object" &&
    "ownerId" in resource &&
    identifier(resource.ownerId)
  );
}

function userTarget(resource: Resource | undefined): resource is UserTarget {
  return (
    !!resource &&
    typeof resource === "object" &&
    "userId" in resource &&
    identifier(resource.userId)
  );
}

/**
 * Authorize a fresh database actor against a trusted database resource.
 * This base permission does not replace service lifecycle/field validation.
 */
export function can(
  actor: MaybeActor,
  action: Action,
  resource?: Resource,
): boolean {
  if (!activeActor(actor)) return false;

  switch (action) {
    case "task.create":
      // A resource-free check controls entry availability; drafts bind creator/privacy.
      return (
        resource === undefined ||
        (taskResource(resource) &&
          resource.creatorId === actor.id &&
          (!resource.isPrivate || resource.ownerId === actor.id))
      );
    case "project.read":
    case "project.create":
    case "project.pin":
    case "team.read":
      return true;
    case "task.read":
    case "task.comment":
    case "attachment.add":
      return visibleTask(actor, resource);
    case "attachment.remove":
      return (
        visibleTask(actor, resource) &&
        "uploaderId" in resource &&
        identifier(resource.uploaderId) &&
        (resource.uploaderId === actor.id || can(actor, "task.edit", resource))
      );
    case "task.edit":
    case "task.transition":
      return (
        visibleTask(actor, resource) &&
        (elevated(actor) ||
          resource.ownerId === actor.id ||
          resource.creatorId === actor.id ||
          resource.requesterId === actor.id)
      );
    case "task.changeOwner":
      return (
        visibleTask(actor, resource) && !resource.isPrivate && elevated(actor)
      );
    case "task.changePrivacy":
      return (
        visibleTask(actor, resource) &&
        resource.ownerId === actor.id &&
        (resource.isPrivate || resource.creatorId === actor.id)
      );
    case "task.delete":
      // The service additionally enforces the injected-clock creator window.
      return visibleTask(actor, resource) && resource.creatorId === actor.id;
    case "task.review":
      return visibleTask(actor, resource) && resource.reviewerId === actor.id;
    case "task.cancel":
      return (
        visibleTask(actor, resource) &&
        (resource.creatorId === actor.id || resource.requesterId === actor.id)
      );
    case "task.answerRequest":
      return visibleTask(actor, resource) && resource.ownerId === actor.id;
    case "task.manageRequest":
      return visibleTask(actor, resource) && resource.requesterId === actor.id;
    case "task.recurrence.manage":
      return (
        visibleTask(actor, resource) &&
        resource.ownerId === actor.id &&
        "recurrenceOwnerId" in resource &&
        (resource.recurrenceOwnerId === null ||
          resource.recurrenceOwnerId === actor.id)
      );
    case "project.edit":
    case "project.archive":
    case "project.delete":
      return (
        projectResource(resource) &&
        (elevated(actor) || resource.ownerId === actor.id)
      );
    case "team.counts.read":
    case "stats.read":
      return (
        userTarget(resource) &&
        (resource.userId === actor.id || elevated(actor))
      );
    case "overview.read":
    case "review.finish":
      return elevated(actor);
    case "review.decide":
      return (
        visibleTask(actor, resource) &&
        (resource.ownerId === actor.id || elevated(actor))
      );
    case "template.edit":
      return actor.role === "MANAGER" || actor.role === "ADMIN";
    case "preferences.update":
      return userTarget(resource) && resource.userId === actor.id;
    case "invitation.issue":
      return (
        !!resource &&
        typeof resource === "object" &&
        "microsoftOid" in resource &&
        resource.id === actor.id &&
        identifier(resource.microsoftOid)
      );
    case "admin.manage":
      return actor.role === "ADMIN";
    default:
      return false;
  }
}

/** Combine additional query conditions using AND, preserving this privacy filter. */
export function visibleTasksWhere(actor: MaybeActor): Prisma.TaskWhereInput {
  if (!activeActor(actor)) return { id: { in: [] } };

  return {
    OR: [{ isPrivate: false }, { isPrivate: true, ownerId: actor.id }],
  };
}
