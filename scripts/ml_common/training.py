"""Shared binary classification evaluation and validation threshold calibration helpers."""

import numpy as np
from sklearn.metrics import accuracy_score, f1_score, log_loss, precision_score, recall_score, roc_auc_score


def eval_split(probs, y, threshold=0.5):
    preds = (probs >= threshold).astype(np.uint8)
    tp = int(np.sum((preds == 1) & (y == 1)))
    fp = int(np.sum((preds == 1) & (y == 0)))
    fn = int(np.sum((preds == 0) & (y == 1)))
    tn = int(np.sum((preds == 0) & (y == 0)))
    return {
        "threshold": round(float(threshold), 4),
        "total": int(len(y)),
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "errors": fp + fn,
        "acc": float(accuracy_score(y, preds)),
        "precision": float(precision_score(y, preds, zero_division=0)),
        "recall": float(recall_score(y, preds, zero_division=0)),
        "f1": float(f1_score(y, preds, zero_division=0)),
        "auc": float(roc_auc_score(y, probs)) if len(np.unique(y)) > 1 else 1.0,
        "bce": float(log_loss(y, np.clip(probs, 1e-6, 1.0 - 1e-6), labels=[0, 1])),
    }


def calibrate_threshold_on_val(probs, y, low=0.10, high=0.90, steps=801):
    best_f1 = -1.0
    plateau = []
    for th in np.linspace(low, high, steps):
        preds = (probs >= th).astype(np.uint8)
        f1 = float(f1_score(y, preds, zero_division=0))
        if f1 > best_f1 + 1e-9:
            best_f1 = f1
            plateau = [float(th)]
        elif abs(f1 - best_f1) <= 1e-9:
            plateau.append(float(th))
    mid = round(0.5 * (plateau[0] + plateau[-1]), 3)
    return mid, (round(plateau[0], 3), round(plateau[-1], 3)), best_f1
