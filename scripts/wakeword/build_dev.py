# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Dev sets (checkpoint selection only, never reported as results): Piper held-out speakers, another seed."""
import os, sys
os.environ["SRC"] = os.path.join(os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")), "sent/dev"); os.environ["DST"] = os.path.join(os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword")), "sent/devsets")
src = open(os.path.join(os.path.dirname(__file__), "build_tests.py")).read()
src = src[:src.index('hold = [l.strip()')]    # TTS sets only (Ari's held-out clips stay for the test)
exec(compile(src, "build_tests.py", "exec"))
