# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Recall of a set from its windows (clip_windows.py): a clip wakes when two consecutive windows score >= th by its limit."""
import numpy as np
def recall(scores, z, th):
    c, j, lim = z["c"], z["j"], z["lim"]; n = len(z["neg"])
    ok = scores >= th
    prev = np.concatenate([[False], ok[:-1]]) & np.concatenate([[False], c[1:] == c[:-1]]) & np.concatenate([[False], j[1:] == j[:-1] + 1])
    hit = ok & prev & (j <= lim[c])
    return len(np.unique(c[hit])) / n
