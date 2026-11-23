import type { Prisma } from "../src/generated/prisma/client.ts";

// Development fixtures are anchored to Wednesday 28 October, 10:00 in Bahrain.
export const SEED_REFERENCE_ISO = "2026-10-28T07:00:00.000Z";
const at = (iso: string) => new Date(iso);
const day = (iso: string) => at(iso + "T00:00:00.000Z");
const reference = at(SEED_REFERENCE_ISO);
const created = at("2026-07-01T06:00:00.000Z");
const currentCreated = at("2026-10-20T05:00:00.000Z");
const orderDigits =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export const SEED_IDS = {
  departments: {
    management: "seed-department-management",
    technology: "seed-department-technology",
    marketing: "seed-department-marketing",
    businessDevelopment: "seed-department-business-development",
  },
  users: {
    hassan: "seed-user-hassan",
    yousif: "seed-user-yousif",
    mohamed: "seed-user-mohamed",
    ali: "seed-user-ali",
    noor: "seed-user-noor",
    layla: "seed-user-layla",
    sara: "seed-user-sara",
    huda: "seed-user-huda",
    omar: "seed-user-omar",
  },
  projects: {
    gala: "seed-project-gala",
    website: "seed-project-website",
    campaign: "seed-project-campaign",
  },
  template: "seed-template-standard-event",
  tasks: {
    rollover: "seed-task-rollover-three",
    blocked: "seed-task-blocked-registration",
    review: "seed-task-review-artwork",
    executiveRequest: "seed-task-request-chairman",
    privateSara: "seed-task-private-sara",
    privateAli: "seed-task-private-ali",
    dropped: "seed-task-dropped-draft",
    pendingNoor: "seed-task-request-noor",
    declined: "seed-task-declined-request",
  },
} as const;

const department = SEED_IDS.departments;
const user = SEED_IDS.users;
const project = SEED_IDS.projects;

export const SEED_DEPARTMENTS = [
  {
    id: department.management,
    slug: "management",
    nameEn: "Management",
    nameAr: "الإدارة",
  },
  {
    id: department.technology,
    slug: "technology",
    nameEn: "Technology",
    nameAr: "التقنية",
  },
  {
    id: department.marketing,
    slug: "marketing",
    nameEn: "Marketing",
    nameAr: "التسويق",
  },
  {
    id: department.businessDevelopment,
    slug: "business-development",
    nameEn: "Business Development",
    nameAr: "تطوير الأعمال",
  },
] satisfies Prisma.DepartmentCreateManyInput[];

const personas = [
  ["hassan", "Hassan", "حسن", "EXECUTIVE", department.management, "ar"],
  ["yousif", "Yousif", "يوسف", "MANAGER", department.businessDevelopment, "en"],
  ["mohamed", "Mohamed", "محمد", "ADMIN", department.technology, "en"],
  ["ali", "Ali", "علي", "MEMBER", department.technology, "en"],
  ["noor", "Noor", "نور", "MEMBER", department.technology, "en"],
  ["layla", "Layla", "ليلى", "MANAGER", department.marketing, "en"],
  ["sara", "Sara", "سارة", "MEMBER", department.marketing, "ar"],
  ["huda", "Huda", "هدى", "MEMBER", department.marketing, "ar"],
  ["omar", "Omar", "عمر", "MEMBER", department.marketing, "en"],
] as const;

export const SEED_USERS = personas.map(
  ([key, nameEn, nameAr, role, departmentId, locale], index) => ({
    id: user[key],
    microsoftOid:
      "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
    email: key + "@seed.mahamm.invalid",
    nameEn,
    nameAr,
    role,
    departmentId,
    locale,
    avatarUrl: null,
    theme: "SYSTEM" as const,
    projectView: "LIST" as const,
    notificationPrefs: {},
    digestEnabled: true,
    digestTime: "07:30",
    quietStart: "19:00",
    quietEnd: "07:00",
    active: true,
    onboardedAt: created,
    createdAt: created,
    updatedAt: reference,
  }),
) satisfies Prisma.UserCreateManyInput[];

export const SEED_PROJECTS = [
  {
    id: project.gala,
    name: "Gala 2026",
    description: "Annual gala planning.",
    searchText: "gala 2026 annual gala planning.",
    type: "EVENT" as const,
    eventDate: day("2026-12-15"),
    ownerId: user.yousif,
    departmentIds: [department.businessDevelopment, department.marketing],
  },
  {
    id: project.website,
    name: "Website Revamp",
    description: "Refresh the company website.",
    searchText: "website revamp refresh the company website.",
    type: "STANDARD" as const,
    eventDate: null,
    ownerId: user.mohamed,
    departmentIds: [department.technology],
  },
  {
    id: project.campaign,
    name: "Q4 Campaign",
    description: "Fourth-quarter marketing work.",
    searchText: "q4 campaign fourth-quarter marketing work.",
    type: "STANDARD" as const,
    eventDate: null,
    ownerId: user.layla,
    departmentIds: [department.marketing],
  },
].map((record) => ({
  ...record,
  status: "ACTIVE" as const,
  createdAt: created,
  updatedAt: reference,
})) satisfies (Prisma.ProjectCreateManyInput & { departmentIds: string[] })[];

export const SEED_SETTINGS = [
  { key: "digest.time", value: "07:30" },
  { key: "quiet.start", value: "19:00" },
  { key: "quiet.end", value: "07:00" },
  { key: "inbox.remindReceiverAfterWD", value: 1 },
  { key: "inbox.notifyRequesterAfterWD", value: 2 },
  { key: "overdue.notifyRequesterAfterWD", value: 2 },
  { key: "overdue.escalateAfterWD", value: 5 },
  { key: "stale.nudgeOwnerAfterWD", value: 3 },
  { key: "stale.notifyRequesterAfterWD", value: 5 },
  { key: "review.remindReviewerAfterWD", value: 1 },
  { key: "wip.softLimit", value: 3 },
  { key: "workload.softLimit", value: 6 },
  { key: "rollover.decisionThreshold", value: 3 },
  { key: "plan.cardHideAt", value: "12:00" },
  { key: "summary.autoSendAt", value: { day: "SUNDAY", time: "12:00" } },
  { key: "undo.windowSeconds", value: 5 },
  { key: "delete.creatorWindowMinutes", value: 10 },
] satisfies Prisma.SettingCreateManyInput[];

// These are deliberately a small DEVELOPMENT sample, not an official holiday calendar.
export const SEED_HOLIDAYS = [
  {
    date: day("2026-01-01"),
    nameEn: "Development sample: New Year's Day",
    nameAr: "عينة تطوير: رأس السنة الميلادية",
  },
  {
    date: day("2026-12-16"),
    nameEn: "Development sample: National Day",
    nameAr: "عينة تطوير: اليوم الوطني",
  },
] satisfies Prisma.HolidayCreateManyInput[];

export const SEED_TEMPLATE = {
  id: SEED_IDS.template,
  nameEn: "Standard event",
  nameAr: "فعالية قياسية",
  description: "The standard event checklist from docs/05 section 11.",
  createdById: user.layla,
  createdAt: created,
} satisfies Prisma.TemplateCreateManyInput;

// Explicit fixture dates obey this sample calendar; no production time rules live here.
// +3 days is Friday 18 December, so its fixed due date is Thursday 17 December.
const eventRows = [
  [-56, "Confirm event date, budget and goals", "2026-10-20", "yousif"],
  [-56, "Shortlist and book venue", "2026-10-20", "layla"],
  [-49, "Guest list draft", "2026-10-27", "huda"],
  [-42, "Sponsor outreach list", "2026-11-03", "yousif"],
  [-42, "Event branding and key visual", "2026-11-03", "sara"],
  [-35, "Invitations designed", "2026-11-10", "sara"],
  [-28, "Invitations sent", "2026-11-17", "omar"],
  [-28, "Catering and AV booked", "2026-11-17", "layla"],
  [-21, "Social media plan", "2026-11-24", "huda"],
  [-14, "RSVP follow-up", "2026-12-01", "omar"],
  [-14, "Run-of-show draft", "2026-12-01", "layla"],
  [-7, "Final headcount to venue and caterer", "2026-12-08", "yousif"],
  [-7, "Printed materials and signage ready", "2026-12-08", "sara"],
  [-2, "Full rehearsal / venue walkthrough", "2026-12-13", "mohamed"],
  [0, "Event day checklist", "2026-12-15", "layla"],
  [3, "Thank-you messages and photo sharing", "2026-12-17", "huda"],
  [7, "Event wrap-up: results and lessons", "2026-12-22", "yousif"],
] as const;

export const SEED_TEMPLATE_ITEMS = eventRows.map(
  ([offsetDays, title], index) => ({
    id: "seed-template-item-" + String(index + 1).padStart(2, "0"),
    templateId: SEED_IDS.template,
    title,
    offsetDays,
    checklist: [],
    sortKey: "a" + orderDigits.charAt(index),
  }),
) satisfies Prisma.TemplateItemCreateManyInput[];

export type SeedTask = Prisma.TaskCreateManyInput & {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  lastActivityAt: Date;
  dueDate: Date | null;
  plannedDate: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  droppedAt: Date | null;
  blockedSince: Date | null;
};

type TaskInput = Pick<
  SeedTask,
  "id" | "title" | "ownerId" | "creatorId" | "requesterId"
> &
  Partial<SeedTask>;

function task(input: TaskInput): SeedTask {
  return {
    description: null,
    projectId: null,
    reviewerId: null,
    status: "TODO",
    acceptance: "ACCEPTED",
    declineReason: null,
    declineNote: null,
    priority: "NORMAL",
    dueDate: day("2026-10-29"),
    dueTime: null,
    plannedDate: null,
    isPrivate: false,
    isBlocked: false,
    blockedReason: null,
    blockedSince: null,
    rolloverCount: 0,
    startedAt: null,
    completedAt: null,
    droppedAt: null,
    dropReason: null,
    duplicateOfId: null,
    templateItemId: null,
    recurrenceId: null,
    lastActivityAt: reference,
    createdAt: currentCreated,
    updatedAt: reference,
    ...input,
    // Fixture-only lowercasing; the app's Arabic search normalization is a later task.
    searchText: (input.title + " " + (input.description ?? ""))
      .trim()
      .toLowerCase(),
  };
}

const eventTasks = eventRows.map(([, title, dueDate, owner], index) =>
  task({
    id: "seed-task-event-" + String(index + 1).padStart(2, "0"),
    title,
    projectId: project.gala,
    ownerId: user[owner],
    creatorId: user.yousif,
    requesterId: user.yousif,
    dueDate: day(dueDate),
    templateItemId: SEED_TEMPLATE_ITEMS[index].id,
    createdAt: at("2026-10-01T06:00:00.000Z"),
    rolloverCount: index < 2 ? 1 : 0,
    lastActivityAt:
      index < 2
        ? at("2026-10-22T21:05:00.000Z")
        : at("2026-10-01T06:15:00.000Z"),
  }),
);

// Two completions in each of the twelve completed work weeks before 25 October.
const historicalWeeks = [
  ["2026-08-04", "2026-08-06"],
  ["2026-08-11", "2026-08-13"],
  ["2026-08-18", "2026-08-20"],
  ["2026-08-25", "2026-08-27"],
  ["2026-09-01", "2026-09-03"],
  ["2026-09-08", "2026-09-10"],
  ["2026-09-15", "2026-09-17"],
  ["2026-09-22", "2026-09-24"],
  ["2026-09-29", "2026-10-01"],
  ["2026-10-06", "2026-10-08"],
  ["2026-10-13", "2026-10-15"],
  ["2026-10-20", "2026-10-22"],
] as const;
const historicalTitles = [
  "Audit website navigation",
  "Prepare campaign image set",
  "Update contact page",
  "Review event supplier list",
  "Improve registration labels",
  "Prepare social calendar",
  "Check website redirects",
  "Review campaign copy",
  "Document release checklist",
  "Prepare sponsor email draft",
  "Test contact form",
  "Update campaign visuals",
  "Publish website content",
  "Review audience segments",
  "Fix mobile navigation",
  "Prepare venue brief",
  "Review API error messages",
  "Prepare event checklist",
  "Update website footer",
  "Review campaign results",
  "Test registration emails",
  "Prepare partner shortlist",
  "Confirm release notes",
  "Review October campaign plan",
] as const;
const historicalOwners = [
  "ali",
  "noor",
  "sara",
  "huda",
  "omar",
  "layla",
  "yousif",
  "mohamed",
] as const;

const historicalTasks = historicalWeeks.flatMap((dates, week) =>
  dates.map((date, slot) => {
    const index = week * 2 + slot;
    const completedAt = at(date + "T10:00:00.000Z");
    return task({
      id: "seed-task-history-" + String(index + 1).padStart(2, "0"),
      title: historicalTitles[index],
      ownerId: user[historicalOwners[index % historicalOwners.length]],
      creatorId: user[historicalOwners[index % historicalOwners.length]],
      requesterId: slot === 0 ? user.mohamed : user.layla,
      projectId: slot === 0 ? project.website : project.campaign,
      status: "DONE",
      completedAt,
      // Arithmetic uses only fixed fixture instants, never the live clock.
      createdAt: new Date(completedAt.getTime() - 2 * 86_400_000),
      startedAt: new Date(completedAt.getTime() - 86_400_000),
      dueDate: new Date(
        day(date).getTime() - (index % 3 === 0 ? 86_400_000 : 0),
      ),
      updatedAt: completedAt,
      lastActivityAt: completedAt,
    });
  }),
);

const scenarioTasks = [
  task({
    id: SEED_IDS.tasks.rollover,
    title: "Confirm sponsor package",
    ownerId: user.yousif,
    creatorId: user.yousif,
    requesterId: user.hassan,
    projectId: project.gala,
    dueDate: day("2026-10-08"),
    rolloverCount: 3,
    createdAt: at("2026-09-28T06:00:00.000Z"),
    lastActivityAt: at("2026-10-22T21:05:00.000Z"),
  }),
  task({
    id: SEED_IDS.tasks.blocked,
    title: "Build gala registration page",
    ownerId: user.ali,
    creatorId: user.ali,
    requesterId: user.yousif,
    projectId: project.gala,
    status: "IN_PROGRESS",
    startedAt: at("2026-10-26T06:00:00.000Z"),
    isBlocked: true,
    blockedReason: "Waiting for venue API key from Yousif.",
    blockedSince: at("2026-10-27T08:00:00.000Z"),
    plannedDate: day("2026-10-28"),
    lastActivityAt: at("2026-10-28T06:45:00.000Z"),
  }),
  task({
    id: SEED_IDS.tasks.review,
    title: "Sponsor logo layout",
    description: "Artwork ready for approval.\n\nمسودة للمراجعة.",
    ownerId: user.sara,
    creatorId: user.sara,
    requesterId: user.layla,
    reviewerId: user.layla,
    projectId: project.campaign,
    status: "IN_REVIEW",
    dueDate: day("2026-10-28"),
    startedAt: at("2026-10-26T06:00:00.000Z"),
    lastActivityAt: at("2026-10-27T09:00:00.000Z"),
  }),
  task({
    id: SEED_IDS.tasks.executiveRequest,
    title: "Chairman sponsor briefing",
    ownerId: user.sara,
    creatorId: user.hassan,
    requesterId: user.hassan,
    projectId: project.gala,
    acceptance: "PENDING",
    priority: "HIGH",
    createdAt: at("2026-10-27T08:00:00.000Z"),
    lastActivityAt: at("2026-10-27T08:00:00.000Z"),
  }),
  task({
    id: SEED_IDS.tasks.privateSara,
    title: "My private notes",
    ownerId: user.sara,
    creatorId: user.sara,
    requesterId: user.sara,
    isPrivate: true,
  }),
  task({
    id: SEED_IDS.tasks.privateAli,
    title: "Private technical follow-up",
    ownerId: user.ali,
    creatorId: user.ali,
    requesterId: user.ali,
    isPrivate: true,
    status: "IN_PROGRESS",
    dueDate: day("2026-10-28"),
    startedAt: at("2026-10-28T06:00:00.000Z"),
  }),
  task({
    id: SEED_IDS.tasks.dropped,
    title: "Alternative campaign draft",
    ownerId: user.omar,
    creatorId: user.omar,
    requesterId: user.layla,
    projectId: project.campaign,
    status: "DROPPED",
    dueDate: day("2026-10-27"),
    droppedAt: at("2026-10-27T09:00:00.000Z"),
    dropReason: "The campaign format changed; this draft is no longer needed.",
    lastActivityAt: at("2026-10-27T09:00:00.000Z"),
  }),
  task({
    id: SEED_IDS.tasks.pendingNoor,
    title: "Website accessibility notes",
    ownerId: user.noor,
    creatorId: user.mohamed,
    requesterId: user.mohamed,
    projectId: project.website,
    acceptance: "PENDING",
    dueDate: null,
    createdAt: at("2026-10-28T06:30:00.000Z"),
    lastActivityAt: at("2026-10-28T06:30:00.000Z"),
  }),
  task({
    id: SEED_IDS.tasks.declined,
    title: "Extra campaign image set",
    ownerId: user.huda,
    creatorId: user.yousif,
    requesterId: user.yousif,
    projectId: project.campaign,
    acceptance: "DECLINED",
    declineReason: "NO_CAPACITY",
    declineNote: "I can take this after the gala materials.",
    lastActivityAt: at("2026-10-27T08:00:00.000Z"),
  }),
  task({
    id: "seed-task-website-hero-copy",
    title: "Refresh website hero copy",
    ownerId: user.huda,
    creatorId: user.huda,
    requesterId: user.layla,
    projectId: project.website,
    dueDate: day("2026-10-28"),
    plannedDate: day("2026-10-28"),
  }),
  task({
    id: "seed-task-landing-page-check",
    title: "Check campaign landing page",
    ownerId: user.noor,
    creatorId: user.noor,
    requesterId: user.mohamed,
    projectId: project.website,
    status: "IN_PROGRESS",
    startedAt: at("2026-10-28T05:30:00.000Z"),
    dueDate: day("2026-10-28"),
    plannedDate: day("2026-10-28"),
    priority: "HIGH",
  }),
  task({
    id: "seed-task-social-launch-post",
    title: "Prepare social launch post",
    ownerId: user.sara,
    creatorId: user.sara,
    requesterId: user.layla,
    projectId: project.campaign,
    dueDate: day("2026-10-28"),
    plannedDate: day("2026-10-28"),
    priority: "HIGH",
  }),
  task({
    id: "seed-task-sponsor-contact-list",
    title: "Confirm sponsor contact list",
    ownerId: user.yousif,
    creatorId: user.yousif,
    requesterId: user.hassan,
    projectId: project.gala,
    dueTime: "10:30",
    priority: "URGENT",
  }),
  task({
    id: "seed-task-campaign-artwork",
    title: "Update campaign artwork",
    ownerId: user.huda,
    creatorId: user.huda,
    requesterId: user.layla,
    projectId: project.campaign,
  }),
  task({
    id: "seed-task-website-copy-review",
    title: "Review website copy",
    ownerId: user.layla,
    creatorId: user.layla,
    requesterId: user.mohamed,
    projectId: project.website,
  }),
  task({
    id: "seed-task-registration-email",
    title: "Test registration confirmation email",
    ownerId: user.ali,
    creatorId: user.ali,
    requesterId: user.yousif,
    projectId: project.gala,
    priority: "HIGH",
  }),
  task({
    id: "seed-task-campaign-handover",
    title: "Prepare campaign handover notes",
    ownerId: user.omar,
    creatorId: user.omar,
    requesterId: user.layla,
    projectId: project.campaign,
    dueDate: day("2026-11-01"),
  }),
  task({
    id: "seed-task-budget-summary",
    title: "Prepare marketing budget summary",
    ownerId: user.layla,
    creatorId: user.layla,
    requesterId: user.hassan,
    reviewerId: user.hassan,
    projectId: project.campaign,
    status: "IN_REVIEW",
    dueDate: day("2026-10-27"),
    startedAt: at("2026-10-25T06:00:00.000Z"),
    lastActivityAt: at("2026-10-26T08:00:00.000Z"),
  }),
  task({
    id: "seed-task-footer-links",
    title: "Resolve website footer links",
    ownerId: user.noor,
    creatorId: user.noor,
    requesterId: user.mohamed,
    projectId: project.website,
    dueDate: day("2026-10-26"),
  }),
];

export const SEED_TASKS = [
  ...historicalTasks,
  ...eventTasks,
  ...scenarioTasks,
].map((record, index) => ({
  ...record,
  sortKey: "a" + orderDigits.charAt(index),
}));

export const SEED_DAY_PLANS = (["ali", "huda", "noor", "sara"] as const).map(
  (owner) => ({
    id: "seed-day-plan-" + owner,
    userId: user[owner],
    date: day("2026-10-28"),
    plannedAt: at("2026-10-28T06:45:00.000Z"),
  }),
) satisfies Prisma.DayPlanCreateManyInput[];

function activity(
  record: SeedTask,
  suffix: string,
  type: string,
  createdAt: Date,
  actorId: string | null,
  data: Prisma.InputJsonValue = {},
): Prisma.ActivityCreateManyInput {
  return {
    id: record.id + "-activity-" + suffix,
    taskId: record.id,
    projectId: record.projectId ?? null,
    actorId,
    type,
    data,
    createdAt,
  };
}

export const SEED_ACTIVITIES = SEED_TASKS.flatMap((record) => {
  const rows = [
    activity(record, "created", "CREATED", record.createdAt, record.creatorId, {
      ownerId: record.ownerId,
      requesterId: record.requesterId,
    }),
  ];
  if (record.acceptance === "ACCEPTED" && record.ownerId !== record.creatorId) {
    rows.push(
      activity(
        record,
        "accepted",
        "ACCEPTED",
        new Date(record.createdAt.getTime() + 900_000),
        record.ownerId,
      ),
    );
  }
  const plan = SEED_DAY_PLANS.find(
    (entry) =>
      entry.userId === record.ownerId &&
      entry.date.getTime() === record.plannedDate?.getTime(),
  );
  if (plan && record.plannedDate) {
    rows.push(
      activity(record, "planned", "PLANNED", plan.plannedAt, record.ownerId, {
        date: record.plannedDate.toISOString().slice(0, 10),
      }),
    );
  }
  if (record.startedAt) {
    rows.push(
      activity(
        record,
        "started",
        "STATUS_CHANGED",
        record.startedAt,
        record.ownerId,
        { from: "TODO", to: "IN_PROGRESS" },
      ),
    );
  }
  if (record.status === "IN_REVIEW") {
    rows.push(
      activity(
        record,
        "review",
        "STATUS_CHANGED",
        record.lastActivityAt,
        record.ownerId,
        {
          from: "IN_PROGRESS",
          to: "IN_REVIEW",
          reviewerId: record.reviewerId ?? null,
        },
      ),
    );
  }
  if (record.completedAt) {
    rows.push(
      activity(
        record,
        "completed",
        "STATUS_CHANGED",
        record.completedAt,
        record.ownerId,
        { from: "IN_PROGRESS", to: "DONE" },
      ),
    );
  }
  if (record.droppedAt) {
    rows.push(
      activity(record, "dropped", "DROPPED", record.droppedAt, record.ownerId, {
        reason: record.dropReason ?? null,
      }),
    );
  }
  if (record.isBlocked && record.blockedSince) {
    rows.push(
      activity(
        record,
        "blocked",
        "BLOCKED",
        record.blockedSince,
        record.ownerId,
        { reason: record.blockedReason ?? null },
      ),
    );
  }
  if (record.acceptance === "DECLINED") {
    rows.push(
      activity(
        record,
        "declined",
        "DECLINED",
        record.lastActivityAt,
        record.ownerId,
        {
          reason: record.declineReason ?? null,
          note: record.declineNote ?? null,
        },
      ),
    );
  }
  const rolloverInstants =
    record.rolloverCount === 3
      ? [
          "2026-10-08T21:05:00.000Z",
          "2026-10-15T21:05:00.000Z",
          "2026-10-22T21:05:00.000Z",
        ]
      : record.rolloverCount === 1
        ? ["2026-10-22T21:05:00.000Z"]
        : [];
  rolloverInstants.forEach((instant, index) =>
    rows.push(
      activity(
        record,
        "rollover-" + (index + 1),
        "ROLLED_OVER",
        at(instant),
        null,
        { count: index + 1 },
      ),
    ),
  );
  return rows;
});
