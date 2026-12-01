import { attachmentActorHeader } from "../../lib/attachments";
import { getActor } from "../auth/auth";
import { TaskError } from "../services/task-transaction";
import { taskRoute } from "./task-route";

export async function attachmentActor(request: Request) {
  const actor = await getActor();
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  const expectedActor = request.headers.get(attachmentActorHeader);
  if (expectedActor !== null && expectedActor !== actor.id)
    throw new TaskError("FORBIDDEN");
  return actor;
}

export async function attachmentRoute(
  request: Request,
  handler: Parameters<typeof taskRoute>[0],
) {
  const response = await taskRoute(handler);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'",
  );
  if (
    process.env.NODE_ENV === "production" &&
    (new URL(request.url).protocol === "https:" ||
      request.headers.get("x-forwarded-proto")?.split(",")[0].trim() ===
        "https")
  ) {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
  }
  return response;
}
