#!/usr/bin/env bash
# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
# Train the head, detached from the terminal (survives a closed session). Log: $WAKE_DIR/logs_train.txt
#   WAKE_DIR=~/ae-wakeword scripts/wakeword/train.sh [config.yml]
set -euo pipefail
R=${WAKE_DIR:-~/ae-wakeword}
CFG=${1:-$R/aetheris.yml}
cd "$R/work"
export HF_HOME=$R/.hf TMPDIR=$R/.tmp OWW_TRAIN_WORKERS=${OWW_TRAIN_WORKERS:-6}
rm -f "$R/t_train_end"
setsid nohup bash -c "date +%s > $R/t_train_start; $R/venv/bin/python $R/src/openWakeWord/openwakeword/train.py --training_config $CFG --train_model; echo \$? > $R/t_train_rc; date +%s > $R/t_train_end" > "$R/logs_train.txt" 2>&1 < /dev/null &
disown
echo "training started; log: $R/logs_train.txt"
