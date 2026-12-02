import {
  adminHolidayInputSchema,
  adminHolidaySchema,
  adminHolidaysSchema,
  adminHolidayUpdateSchema,
} from "../../../../../lib/admin-holidays";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../../server/http/task-route";
import {
  createAdminHoliday,
  deleteAdminHoliday,
  getAdminHolidays,
  updateAdminHoliday,
} from "../../../../../server/services/admin-holidays";
import { TaskError } from "../../../../../server/services/task-transaction";
import { adminSettingsActor } from "../_request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await adminSettingsActor(request);
    const { db } = await import("../../../../../server/db");
    return taskJson(
      adminHolidaysSchema.parse(await getAdminHolidays(db, actor)),
    );
  });
}

export async function POST(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await adminSettingsActor(request);
    const input = adminHolidayInputSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../server/db");
    return taskJson(
      adminHolidaysSchema.parse(
        await createAdminHoliday(db, actor, input.data),
      ),
      201,
    );
  });
}

export async function PATCH(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await adminSettingsActor(request);
    const input = adminHolidayUpdateSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../server/db");
    return taskJson(
      adminHolidaysSchema.parse(
        await updateAdminHoliday(db, actor, input.data),
      ),
    );
  });
}

export async function DELETE(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await adminSettingsActor(request);
    const input = adminHolidaySchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../server/db");
    return taskJson(
      adminHolidaysSchema.parse(
        await deleteAdminHoliday(db, actor, input.data),
      ),
    );
  });
}
