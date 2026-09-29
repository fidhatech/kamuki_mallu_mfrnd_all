#!/usr/bin/env bash
# One-time (and safely re-runnable) setup of the AWS side, from your machine:
#   AWS_PROFILE=puneet bash infra/aws/bootstrap.sh
# Creates what must exist before the stack (artifact bucket, Elastic IP, secrets with
# generated passwords, a first build), deploys infra/aws/stack.yml, and sets the GitHub
# repo variables the deploy workflow reads. Existing resources are reused, never replaced.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

STAGE="${STAGE:-prod}"
REGION="${REGION:-ap-south-1}"
STACK="fidha-$STAGE"
MEDIA_BUCKET="${MEDIA_BUCKET:-fidhatech-media}"
MEDIA_REGION="${MEDIA_REGION:-ap-south-2}"
DB_IP=10.20.1.10
aws() { command aws --region "$REGION" "$@"; }
rand() { openssl rand -hex 32; }

ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
BUCKET="fidha-artifacts-$ACCOUNT-$REGION"

echo "==> artifact bucket $BUCKET"
if ! aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
  aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
  aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
fi

echo "==> elastic IP"
ALLOC="$(aws ec2 describe-addresses --filters "Name=tag:Name,Values=fidha-$STAGE-backend" \
  --query 'Addresses[0].AllocationId' --output text)"
if [ "$ALLOC" = "None" ]; then
  ALLOC="$(aws ec2 allocate-address --domain vpc --tag-specifications \
    "ResourceType=elastic-ip,Tags=[{Key=Name,Value=fidha-$STAGE-backend}]" --query AllocationId --output text)"
fi
EIP="$(aws ec2 describe-addresses --allocation-ids "$ALLOC" --query 'Addresses[0].PublicIp' --output text)"
DOMAIN="${EIP//./-}.sslip.io"
echo "    $EIP ($DOMAIN)"

echo "==> secrets"
if ! aws secretsmanager describe-secret --secret-id "fidha/db/$STAGE" >/dev/null 2>&1; then
  aws secretsmanager create-secret --name "fidha/db/$STAGE" --secret-string \
    "$(jq -n --arg a "$(rand)" --arg p "$(rand)" '{MONGO_ADMIN_PASSWORD:$a, MONGO_APP_PASSWORD:$p}')" >/dev/null
fi
if ! aws secretsmanager describe-secret --secret-id "fidha/backend/$STAGE" >/dev/null 2>&1; then
  APP_PW="$(aws secretsmanager get-secret-value --secret-id "fidha/db/$STAGE" \
    --query SecretString --output text | jq -r .MONGO_APP_PASSWORD)"
  # Only what can be generated or derived. Add msg91 / Razorpay / Firebase keys in the
  # console afterwards (see backend/.env.example), then re-run the deploy workflow.
  aws secretsmanager create-secret --name "fidha/backend/$STAGE" --secret-string "$(jq -n \
    --arg mongo "mongodb://app:$APP_PW@$DB_IP:27017/fidha?replicaSet=rs0&authSource=fidha" \
    --arg jwt "$(rand)" --arg turn "$(rand)" --arg adminpw "$(rand)" \
    --arg base "https://$DOMAIN" --arg host "$EIP" \
    --arg bucket "$MEDIA_BUCKET" --arg mregion "$MEDIA_REGION" \
    '{MONGO_URI:$mongo, JWT_SECRET:$jwt, TURN_SECRET:$turn, TURN_HOST:$host,
      PUBLIC_BASE_URL:$base, ADMIN_BOOTSTRAP_EMAIL:"admin@fidha.local",
      ADMIN_BOOTSTRAP_PASSWORD:$adminpw, AWS_S3_BUCKET:$bucket, AWS_S3_REGION:$mregion}')" >/dev/null
fi

if ! aws s3api head-object --bucket "$BUCKET" --key backend/LATEST >/dev/null 2>&1; then
  echo "==> first build"
  SHA="$(git rev-parse HEAD)"
  TMP="$(mktemp -d)"
  bash infra/deploy/package.sh "$SHA" "$TMP/$SHA.tgz"
  aws s3 cp "$TMP/$SHA.tgz" "s3://$BUCKET/backend/$SHA.tgz"
  echo "$SHA" | aws s3 cp - "s3://$BUCKET/backend/LATEST"
fi

echo "==> stack $STACK"
# Pin the DB AMI on first create; afterwards keep whatever the stack already runs.
DB_AMI="$(aws cloudformation describe-stacks --stack-name "$STACK" \
  --query "Stacks[0].Parameters[?ParameterKey=='DbAmiId'].ParameterValue" --output text 2>/dev/null || true)"
if [ -z "$DB_AMI" ] || [ "$DB_AMI" = "None" ]; then
  DB_AMI="$(aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-6.12-arm64 \
    --query Parameter.Value --output text)"
fi
aws cloudformation deploy --stack-name "$STACK" --template-file infra/aws/stack.yml \
  --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset \
  --parameter-overrides Stage="$STAGE" ArtifactBucket="$BUCKET" EipAllocationId="$ALLOC" \
    EipPublicIp="$EIP" DbAmiId="$DB_AMI" MediaBucket="$MEDIA_BUCKET" DbPrivateIp="$DB_IP"
ROLE="$(aws cloudformation describe-stacks --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='DeployRoleArn'].OutputValue" --output text)"

if command -v gh >/dev/null; then
  echo "==> GitHub repo variables"
  gh variable set AWS_REGION --body "$REGION"
  gh variable set AWS_DEPLOY_ROLE_ARN --body "$ROLE"
  gh variable set ARTIFACT_BUCKET --body "$BUCKET"
  gh variable set DEPLOY_STAGE --body "$STAGE"
fi

cat <<EOF

==> done. Backend: https://$DOMAIN  (first boot takes ~5 min)
GitHub variables (set above if gh was available):
  AWS_REGION=$REGION  AWS_DEPLOY_ROLE_ARN=$ROLE  ARTIFACT_BUCKET=$BUCKET  DEPLOY_STAGE=$STAGE
Admin login password: aws secretsmanager get-secret-value --region $REGION \\
  --secret-id fidha/backend/$STAGE --query SecretString --output text | jq -r .ADMIN_BOOTSTRAP_PASSWORD
EOF
