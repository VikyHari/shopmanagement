#!/usr/bin/env bash
# Sends the backup copies to Google Drive (free 15 GB). One-time: run `rclone config` as user cipl, make a remote called "gdrive".
# Then cron it (as user cipl):  17 * * * * /opt/cipl/deploy/rclone-sync.sh
set -euo pipefail
rclone copy /var/lib/cipl/offsite gdrive:cipl-backups --min-age 1m
