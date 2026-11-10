import type { PrismaClient } from "../src/generated/prisma/client.ts";
import {
  SEED_ACTIVITIES,
  SEED_DAY_PLANS,
  SEED_DEPARTMENTS,
  SEED_HOLIDAYS,
  SEED_PROJECTS,
  SEED_SETTINGS,
  SEED_TASKS,
  SEED_TEMPLATE,
  SEED_TEMPLATE_ITEMS,
  SEED_USERS,
} from "./seed-data.ts";

export function assertDevelopmentSeed(): void {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.RAILWAY_PROJECT_ID ||
    process.env.RAILWAY_ENVIRONMENT_ID
  ) {
    throw new Error(
      "Development fixtures cannot be seeded in a production or Railway deployment.",
    );
  }
}

// Importing this module never creates a connection or writes data.
export async function seedDatabase(client: PrismaClient) {
  assertDevelopmentSeed();

  return client.$transaction(
    async (tx) => {
      for (const data of SEED_DEPARTMENTS) {
        await tx.department.upsert({
          where: { id: data.id },
          create: data,
          update: data,
        });
      }
      for (const data of SEED_USERS) {
        await tx.user.upsert({
          where: { id: data.id },
          create: data,
          update: data,
        });
      }
      for (const { departmentIds, ...data } of SEED_PROJECTS) {
        const departments = { connect: departmentIds.map((id) => ({ id })) };
        await tx.project.upsert({
          where: { id: data.id },
          create: { ...data, departments },
          update: { ...data, departments },
        });
      }
      for (const data of SEED_SETTINGS) {
        await tx.setting.upsert({
          where: { key: data.key },
          create: data,
          update: data,
        });
      }
      for (const data of SEED_HOLIDAYS) {
        await tx.holiday.upsert({
          where: { date: data.date },
          create: data,
          update: data,
        });
      }
      await tx.template.upsert({
        where: { id: SEED_TEMPLATE.id },
        create: SEED_TEMPLATE,
        update: SEED_TEMPLATE,
      });
      for (const data of SEED_TEMPLATE_ITEMS) {
        await tx.templateItem.upsert({
          where: { id: data.id },
          create: data,
          update: data,
        });
      }
      for (const data of SEED_TASKS) {
        await tx.task.upsert({
          where: { id: data.id },
          create: data,
          update: data,
        });
      }
      for (const data of SEED_DAY_PLANS) {
        await tx.dayPlan.upsert({
          where: { id: data.id },
          create: data,
          update: data,
        });
      }
      // Audit history is append-only, including during deterministic reseeding.
      await tx.activity.createMany({
        data: SEED_ACTIVITIES,
        skipDuplicates: true,
      });

      return {
        departments: SEED_DEPARTMENTS.length,
        users: SEED_USERS.length,
        projects: SEED_PROJECTS.length,
        tasks: SEED_TASKS.length,
        settings: SEED_SETTINGS.length,
        templateItems: SEED_TEMPLATE_ITEMS.length,
        dayPlans: SEED_DAY_PLANS.length,
        activities: SEED_ACTIVITIES.length,
      };
    },
    { maxWait: 10_000, timeout: 30_000 },
  );
}
