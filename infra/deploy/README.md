# Backend deployment (AWS, ap-south-1)

Every push to `main` touching `backend/**`, `infra/deploy/**` or `infra/coturn/**` runs
`.github/workflows/deploy-backend.yml`: lint + tests → build tarball to S3 → SSM tells the
backend instance to run `fidha-release <sha>` → health check → auto-rollback on failure.
GitHub holds no secrets: it assumes an IAM role via OIDC, restricted to this repo's `main`.

## What runs where

```
                 internet
                    │ 80/443, TURN 3478/5349 + udp 49160-49200
         ┌──────────▼───────────┐          ┌───────────────────────┐
         │ backend (ASG, 1 box) │  27017   │ mongo (t4g.small)     │
         │ Elastic IP           ├─────────►│ 10.20.1.10, rs0       │
         │ nginx+certbot → node │          │ data on own gp3 vol,  │
         │ coturn (docker)      │          │ nightly snapshots x7  │
         └──────────────────────┘          └───────────────────────┘
   one VPC 10.20.0.0/16, one public subnet, one AZ. No SSH anywhere — SSM Session Manager.
```

- **Self-healing:** the ASG replaces a dead backend instance. On boot it re-takes the
  Elastic IP, pulls the build named in `s3://<artifacts>/backend/LATEST`, and runs
  `bootstrap-instance.sh` (node 24, nginx, Let's Encrypt, coturn, systemd unit).
  `LATEST` only moves after a healthy deploy, so a replacement never boots a broken build.
- **Hostname:** `https://13-207-173-124.sslip.io` (sslip.io is free wildcard DNS that
  resolves to the embedded IP; Let's Encrypt refuses `*.compute.amazonaws.com` names).
  Stable because the Elastic IP lives outside the stack. With a real domain: point an A
  record at the EIP and change `DOMAIN` in `bootstrap-instance.sh` and `PUBLIC_BASE_URL`.
- **Deploys restart the process** (a few seconds; sockets reconnect, and startup's
  stale-call reconciliation cleans up). Zero-downtime needs >1 instance — see below.
- **DB** runs Amazon Linux 2023 (Ubuntu 24.04's 7.x kernel is one MongoDB 8.0 refuses),
  with its AMI pinned at first deploy. It is only reachable from the backend security group. Mongo is a single-node
  replica set because billing uses transactions. Its instance has a public IP for
  outbound package installs only (cheaper than a NAT gateway); no inbound ports.

## One-time setup

```sh
AWS_PROFILE=puneet bash infra/aws/bootstrap.sh
```

Idempotent. Creates the artifact bucket, Elastic IP, the two secrets (generated Mongo
passwords, `JWT_SECRET`, `TURN_SECRET`, admin password), uploads a first build, deploys
`infra/aws/stack.yml`, and sets the GitHub repo variables (`AWS_REGION`,
`AWS_DEPLOY_ROLE_ARN`, `ARTIFACT_BUCKET`, `DEPLOY_STAGE`). Re-run it after editing the
template to apply the change.

## Secrets and config

All app config lives in one Secrets Manager secret, `fidha/backend/prod`, loaded by
`backend/src/config/secrets.js`. The box itself only sets `NODE_ENV=production`,
`SECRET_NAME`, `AWS_REGION`, `PORT` (`/etc/fidha/backend.env`). AWS credentials come
from the instance role — don't put `AWS_ACCESS_KEY_ID` in the secret.

To add or change a value (msg91, Razorpay, Firebase — see `backend/.env.example`):
edit the secret in the console, then re-run the workflow (Actions → Deploy Backend →
Run workflow). That also re-renders coturn's config from `TURN_SECRET`
(`coturn.sh` runs on every release and restarts coturn only when its config changed).

Mongo passwords are in `fidha/db/prod`. Admin console login is
`admin@fidha.local` / `ADMIN_BOOTSTRAP_PASSWORD` from the backend secret.

## Operating

- Live app logs: `AWS_PROFILE=puneet bash infra/aws/logs.sh` (`shell` for a shell, `mongo`
  for the DB log). Needs the Session Manager plugin (`yay -S aws-session-manager-plugin`).
- Logs: `journalctl -u fidha-backend -f`, boot log `/var/log/fidha-bootstrap.log`,
  DB boot log `/var/log/fidha-db-bootstrap.log`.
- Roll back: re-run the workflow on an older commit, or on the box
  `fidha-release <older-sha>` (last five releases are kept in `/opt/fidha/releases`).
- Restore the DB: create a volume from a `fidha-prod-mongo-data` snapshot and swap it
  onto the mongo instance (stop mongod, detach, attach at `/dev/sdf`, start).

## Files

- `infra/aws/stack.yml` — all AWS resources. `infra/aws/bootstrap.sh` — deploys it.
- `package.sh` — the build tarball (CI and bootstrap share it).
- `bootstrap-instance.sh` — first-boot setup of a backend instance.
- `deploy.sh` — `npm ci`, flip `/opt/fidha/current`, restart, health check, rollback.
- `nginx-fidha-backend.conf` — reverse proxy template; certbot adds the HTTPS block.

## Scaling later (not built — in this order)

1. **Make the backend multi-instance safe.** `presence.js`, `callRegistry.js`,
   `chatRegistry.js` hold live state in process memory, so two instances would split
   callers from creators. Add ElastiCache Redis, `@socket.io/redis-adapter`, move those
   registries into Redis, and take a Redis lock around the hourly subscription sweep.
2. **Put an ALB in front.** Add a second subnet (second AZ), an ALB with an ACM cert on a
   real domain, point the ASG at its target group (`HealthCheckType: ELB`), drop the EIP
   association and certbot from `bootstrap-instance.sh`, raise `MaxSize`, add a CPU
   target-tracking policy. Move coturn to its own instance.
3. **Grow Mongo to a 3-member replica set** (or Atlas) and update `MONGO_URI`.
