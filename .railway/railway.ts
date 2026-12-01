import {
  bucket,
  defineRailway,
  github,
  image,
  preserve,
  project,
  service,
  volume,
} from "railway/iac";

const region = "europe-west4-drams3a";
const repo = "alhawajm/mahamm";
const origin = "https://web-production-ba935f0e.up.railway.app";
const limit = (memoryMB: number) => ({
  containers: { cpu: 1, memoryBytes: memoryMB * 1024 * 1024 },
});

export default defineRailway(() => {
  const data = volume("postgres-volume", {
    region,
    sizeMB: 5000,
    allowOnlineResize: true,
    alerts: { usage: { "80": {}, "95": {}, "100": {} } },
  });
  const storage = bucket("mahamm-backup-storage", { region: "ams" });
  const attachments = bucket("mahamm-attachments-storage", { region: "ams" });
  const attachmentStorage = {
    STORAGE_ENDPOINT: "${{mahamm-attachments-storage.ENDPOINT}}",
    STORAGE_REGION: "${{mahamm-attachments-storage.REGION}}",
    STORAGE_ACCESS_KEY_ID: "${{mahamm-attachments-storage.ACCESS_KEY_ID}}",
    STORAGE_SECRET_ACCESS_KEY:
      "${{mahamm-attachments-storage.SECRET_ACCESS_KEY}}",
    STORAGE_ATTACHMENT_BUCKET: "${{mahamm-attachments-storage.BUCKET}}",
  };
  const database = service("Postgres", {
    source: image("postgres:16-bookworm", {
      autoUpdates: { type: "disabled" },
    }),
    replicas: { [region]: 1 },
    networking: { privateNetworkEndpoint: "postgres" },
    volumeMounts: { "/var/lib/postgresql/data": data },
    deploy: {
      restartPolicyMaxRetries: 3,
      limitOverride: limit(512),
    },
    env: {
      POSTGRES_DB: "mahamm",
      POSTGRES_USER: "mahamm",
      POSTGRES_PASSWORD: preserve(),
      PGDATA: "/var/lib/postgresql/data/pgdata",
      TZ: "UTC",
      DATABASE_URL:
        "postgresql://${{POSTGRES_USER}}:${{POSTGRES_PASSWORD}}@${{RAILWAY_PRIVATE_DOMAIN}}:5432/${{POSTGRES_DB}}",
    },
  });
  const web = service("web", {
    source: github(repo, { branch: "main", checkSuites: true }),
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    replicas: { [region]: 1 },
    start: "pnpm start --hostname 0.0.0.0",
    preDeploy: "pnpm db:migrate:deploy",
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    deploy: {
      restartPolicyMaxRetries: 3,
      limitOverride: limit(1024),
    },
    env: {
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      PORT: "3000",
      DATABASE_URL: database.env.DATABASE_URL,
      DIRECT_URL: database.env.DATABASE_URL,
      AUTH_URL: origin,
      AUTH_SECRET: preserve(),
      PUSH_ACTION_SECRET: preserve(),
      VAPID_PUBLIC_KEY: preserve(),
      VAPID_PRIVATE_KEY: preserve(),
      VAPID_SUBJECT: preserve(),
      AUTH_MICROSOFT_ENTRA_ID_ID: preserve(),
      AUTH_MICROSOFT_ENTRA_ID_SECRET: preserve(),
      AUTH_MICROSOFT_ENTRA_ID_ISSUER: preserve(),
      ADMIN_EMAILS: preserve(),
      ADMIN_MICROSOFT_OIDS: preserve(),
      GRAPH_TENANT_ID: preserve(),
      GRAPH_CLIENT_ID: preserve(),
      GRAPH_CLIENT_SECRET: preserve(),
      MAIL_SENDER: preserve(),
      AUTH_TEST_MODE: "0",
      AUTH_PERSONAL_INVITES: "1",
      AI_PROVIDER: "none",
      ...attachmentStorage,
    },
  });
  const jobs = service("jobs", {
    source: github(repo, { branch: "main", checkSuites: true }),
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    replicas: { [region]: 1 },
    start: "pnpm jobs:tick",
    preDeploy: "pnpm db:migrate:deploy",
    deploy: {
      cronSchedule: "*/5 * * * *",
      restartPolicyType: "NEVER",
      limitOverride: limit(512),
    },
    env: {
      NODE_ENV: "production",
      DATABASE_URL: database.env.DATABASE_URL,
      AUTH_URL: origin,
      PUSH_ACTION_SECRET: web.env.PUSH_ACTION_SECRET,
      VAPID_PUBLIC_KEY: web.env.VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: web.env.VAPID_PRIVATE_KEY,
      VAPID_SUBJECT: web.env.VAPID_SUBJECT,
      ...attachmentStorage,
    },
  });
  const backups = service("backups", {
    source: github(repo, { branch: "main", checkSuites: true }),
    build: { builder: "DOCKERFILE", dockerfilePath: "infra/backup.Dockerfile" },
    replicas: { [region]: 1 },
    start: "node tools/backup-cli.mjs",
    deploy: {
      // 02:00 Bahrain (UTC+3).
      cronSchedule: "0 23 * * *",
      restartPolicyType: "NEVER",
      limitOverride: limit(512),
    },
    env: {
      NODE_ENV: "production",
      BACKUP_DATABASE_URL: database.env.DATABASE_URL,
      BACKUP_ENCRYPTION_KEY: preserve(),
      STORAGE_ENDPOINT: "${{mahamm-backup-storage.ENDPOINT}}",
      STORAGE_REGION: "${{mahamm-backup-storage.REGION}}",
      STORAGE_ACCESS_KEY_ID: "${{mahamm-backup-storage.ACCESS_KEY_ID}}",
      STORAGE_SECRET_ACCESS_KEY: "${{mahamm-backup-storage.SECRET_ACCESS_KEY}}",
      STORAGE_BACKUP_BUCKET: "${{mahamm-backup-storage.BUCKET}}",
    },
  });
  return project("mahamm", {
    variables: { managed: true },
    resources: [database, data, web, jobs, backups, storage, attachments],
  });
});
