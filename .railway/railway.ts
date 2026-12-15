// Railway Infrastructure as Code for AI Slop Livechat: the service, its volume, its domain and its plain settings,
// so the launch is a few commands (OWNER.md, section 6):
//
//   npm i -g @railway/cli && railway login
//   railway init                      # a new project "AI Slop Livechat" (or `railway link` to an existing one)
//   npm --prefix .railway install     # the "railway" package this file imports (once)
//   railway config apply              # makes the service, the /data volume and the domain; shows the plan first
//   (paste the secrets into Railway -> the service -> Variables)
//   railway up                        # builds the Dockerfile at the repo root and deploys it
//
// Why this file and not railway.toml / railway.json: Railway's "config as code" files are deprecated and existing ones
// are read only until 2026-12-01 (docs.railway.com/reference/config-as-code); this is what replaces them. Railway
// doesn't read .railway/ during a deploy: `railway config apply` sends it. Every key below is in the railway
// package's own types (railway@3.16.0, railway/iac).
//
// Secrets are never written here: preserve() keeps whatever is already set in Railway -> the service -> Variables.
// Only DOMAIN changes for another domain; every address the app uses follows APP_URL.
import { defineRailway, preserve, project, service, volume } from "railway/iac";

const DOMAIN = "aisloplivechat.com";
const REGION = "us-west2"; // the USA: what the Privacy page says ("servers in the USA")

export default defineRailway(() => {
  // SQLite database, job files and nightly backups. 5 GB is plenty to start; growing it later is non-destructive.
  const data = volume("slopchat-data", { sizeMB: 5120, region: REGION });

  const web = service("web", {
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/api/health", // 200 only when the database, engine, ffmpeg and worker are all fine
    healthcheckTimeout: 120,
    // one process on purpose: the job queue, rate limits, kill switches and the SQLite writer live in it
    replicas: { [REGION]: 1 },
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 10, sleepApplication: false },
    volumeMounts: { "/data": data },
    domains: [DOMAIN],
    env: {
      // the image sets APP_ENV=production, DATA_DIR=/data and WEB_DIR itself; the sign-in sender
      // (login@DOMAIN) and the support address (support@DOMAIN) follow APP_URL
      APP_URL: `https://${DOMAIN}`,
      TRUST_PROXY_HEADERS: "railway", // client IP = the edge's X-Real-IP (also auto-detected on Railway)
      SIGNUPS: "invite", // soft launch: existing accounts + ADMIN_EMAILS + INVITE_EMAILS (open = public launch)
      WEEKLY_SUMMARY: "on",
      DAILY_SPEND_CAP_USD: "25",
      // the owner's own details, for the legal pages (OWNER.md, section 6)
      LEGAL_NAME: preserve(),
      LEGAL_COUNTRY: preserve(),
      LEGAL_STATE: preserve(),
      LEGAL_BUSINESS_NUMBER: preserve(),
      LEGAL_ADDRESS: preserve(),
      ADMIN_EMAILS: preserve(),
      INVITE_EMAILS: preserve(),
      // the keys
      OPENAI_API_KEY: preserve(),
      RESEND_API_KEY: preserve(),
      STRIPE_SECRET_KEY: preserve(),
      STRIPE_WEBHOOK_SECRET: preserve(),
      // optional: integrations and the off-site backup copy
      DISCORD_APP_ID: preserve(),
      DISCORD_PUBLIC_KEY: preserve(),
      DISCORD_CLIENT_SECRET: preserve(),
      YOUTUBE_API_KEY: preserve(),
      BACKUP_S3_ENDPOINT: preserve(),
      BACKUP_S3_BUCKET: preserve(),
      BACKUP_S3_ACCESS_KEY_ID: preserve(),
      BACKUP_S3_SECRET_ACCESS_KEY: preserve(),
    },
  });

  return project("ai-slop-livechat", { resources: [web, data] });
});
