# Aetheris — Copyright (C) 2026 Ari Cummings
# SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"""Write ~/ae-wakeword/aetheris.yml (openWakeWord train.py config)."""
import os, yaml
R = os.path.expanduser(os.environ.get("WAKE_DIR", "~/ae-wakeword"))
D = f"{R}/downloads"

# Spoken as uh-THEER-iss (əˈθɪərɪs). Single tokens only, so openWakeWord's adversarial generator
# works per word and never emits a bare "theeris" as a negative. The aether* tokens are voiced from
# exact IPA via scripts/piper_shim/pronunciations.json; the others are respellings espeak reads right:
#   utheeris -> ʌθˈɪɹɪs, utheerus -> ʌθˈɪɹəs, uh-theeris -> ˈʌθˈɪɹɪs
#   aetheris -> əθˈɪɹɪs, aetheriss -> ɐθˈɪɹɪs, aethiris -> əθˈiəɹɪs
targets = ["utheeris", "utheerus", "uh-theeris", "aetheris", "aetheriss", "aethiris"]

near_miss = [
    "the theory is", "there is", "ether is", "atheist", "the series", "theorist", "Theresa", "a thesis",
    "ethereal", "a theory", "in theory", "the area is", "serious", "atheists", "the thesis", "here is",
    "the iris", "a theorist", "the heiress", "Atherton", "Esther is", "the eerie", "a series", "their sister",
    "the thing is", "the theater is", "the hero is", "dear Iris", "a theatre", "the period is",
]
REPEAT = 150  # ~4500 of the ~50k adversarial clips are these hand-picked near misses

cfg = {
    "model_name": "aetheris",
    "target_phrase": targets,
    "custom_negative_phrases": [p for p in near_miss for _ in range(REPEAT)],
    "n_samples": 50000,
    "n_samples_val": 5000,
    "tts_batch_size": 100,
    "augmentation_batch_size": 16,
    "piper_sample_generator_path": f"{R}/scripts/piper_shim",
    "output_dir": f"{R}/work/output",
    "rir_paths": [f"{D}/mit_rirs"],
    "background_paths": [f"{D}/audioset_16k"],
    "background_paths_duplication_rate": [1],
    "false_positive_validation_data_path": f"{D}/features/validation_set_features.npy",
    "augmentation_rounds": 1,
    "feature_data_files": {"ACAV100M_sample": f"{D}/features/openwakeword_features_ACAV100M_2000_hrs_16bit.npy"},
    "batch_n_per_class": {"ACAV100M_sample": 1024, "adversarial_negative": 50, "positive": 50},
    "model_type": "dnn",
    "layer_size": 32,
    "steps": 50000,
    "max_negative_weight": 1500,
    "target_false_positives_per_hour": 0.2,
}
with open(f"{R}/aetheris.yml", "w") as f:
    yaml.safe_dump(cfg, f, sort_keys=False, allow_unicode=True)
print("wrote", f"{R}/aetheris.yml")
