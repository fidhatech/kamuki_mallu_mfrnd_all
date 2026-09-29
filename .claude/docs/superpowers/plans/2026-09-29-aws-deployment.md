# AWS deployment + CI/CD — implementation plan

Design agreed in chat 2026-09-29 (no separate spec, by request). Single AZ, low cost,
built so horizontal scaling is additive later.

## Shape
- `ap-south-1`, one VPC, one public subnet (one AZ), S3 gateway endpoint. No ALB/NAT/Redis.
- Backend: ASG min=max=1, `t4g.small` Ubuntu 24.04 arm64, Elastic IP re-associated on boot.
  systemd runs node (no pm2), nginx + certbot (EC2 public DNS of the EIP), coturn in docker
  (host network) on the same box. No SSH — SSM Session Manager only.
- DB: separate `t4g.small`, fixed private IP `10.20.1.10`, MongoDB 8 single-node replica set
  `rs0` with auth + keyFile, data on its own gp3 volume (DeletionPolicy Snapshot). SG allows
  27017 only from the backend SG. DLM nightly snapshots, 7 kept.
- Secrets: one Secrets Manager JSON `fidha/backend/prod`, loaded by existing `secrets.js`.
  Box env only has `NODE_ENV`, `SECRET_NAME`, `AWS_REGION`, `PORT`. Instance role = AWS creds.
- CI: GitHub OIDC role (repo `BeyonderSS/fidha_dating_app`, ref `main`). Test → tar → S3 →
  SSM send-command → `deploy.sh` (releases/<sha>, symlink `current`, restart, health check,
  auto-rollback).

## Tasks
1. `infra/aws/stack.yml` — CloudFormation: network, SGs, IAM (instance role, OIDC provider +
   deploy role), artifact bucket, EIP, launch template + ASG, DB instance + volume, DLM.
2. `infra/deploy/bootstrap-instance.sh` — runs on backend boot from the artifact: node, nginx,
   certbot, docker/coturn, systemd unit, first deploy.
3. `infra/deploy/deploy.sh` — release switch + health check + rollback.
4. `infra/aws/bootstrap.sh` — one-time: create secret with generated values, upload first
   artifact, deploy stack, fill `PUBLIC_BASE_URL`/`TURN_HOST`, print GitHub variables.
5. `.github/workflows/deploy-backend.yml` — rewrite for OIDC + SSM.
6. Remove superseded SSH/pm2 files (`bootstrap-ec2.sh`, `write-env.sh`, `ecosystem.config.cjs`),
   rewrite `infra/deploy/README.md` incl. the scaling-later path.
7. Run bootstrap against the real account, verify `/` over HTTPS, push, verify a CI deploy.

## Scaling later (not built)
Redis adapter + move presence/call/chat registries to Redis and lock the hourly sweep → ALB +
ACM, ASG max>1 with CPU target tracking → 3-member Mongo replica set.
