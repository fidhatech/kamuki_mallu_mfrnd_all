#!/usr/bin/env bash
# Live backend logs (or a shell) on whichever instance the ASG is running right now.
#   AWS_PROFILE=puneet bash infra/aws/logs.sh            # follow the app log
#   AWS_PROFILE=puneet bash infra/aws/logs.sh shell      # interactive shell
#   AWS_PROFILE=puneet bash infra/aws/logs.sh mongo      # follow the DB log
# Needs the Session Manager plugin (Arch: yay -S aws-session-manager-plugin).
set -euo pipefail
STAGE="${STAGE:-prod}"
REGION="${REGION:-ap-south-1}"
NAME="fidha-$STAGE-backend"
CMD="sudo journalctl -u fidha-backend -f -n 200"
case "${1:-}" in
  shell) CMD="" ;;
  mongo) NAME="fidha-$STAGE-mongo"; CMD="sudo tail -n 200 -f /var/log/mongodb/mongod.log" ;;
esac

ID="$(aws ec2 describe-instances --region "$REGION" \
  --filters "Name=tag:Name,Values=$NAME" Name=instance-state-name,Values=running \
  --query 'Reservations[0].Instances[0].InstanceId' --output text)"
[ "$ID" != "None" ] || { echo "no running $NAME instance" >&2; exit 1; }

if [ -z "$CMD" ]; then
  exec aws ssm start-session --region "$REGION" --target "$ID"
fi
exec aws ssm start-session --region "$REGION" --target "$ID" \
  --document-name AWS-StartInteractiveCommand --parameters "command=[\"$CMD\"]"
