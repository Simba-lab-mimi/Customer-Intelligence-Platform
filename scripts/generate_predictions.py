"""
generate_predictions.py
-----------------------
Runs the Python ML pipeline on any input CSV and writes
output/churn_predictions.csv, which churnMLBridge.js fetches
when the HTML/JS dashboard is opened.

Usage
-----
# Score a specific CSV (production use):
    venv/bin/python scripts/generate_predictions.py --input path/to/customers.csv

# Bootstrap from the default training dataset:
    venv/bin/python scripts/generate_predictions.py

# Force regeneration even if output already exists:
    venv/bin/python scripts/generate_predictions.py --force

Output columns (contract with churnMLBridge.js)
-----------------------------------------------
    customerID          — original customer identifier (or row index)
    churn_probability   — float 0–1 from sklearn pipeline
    predicted_churn     — int 0|1  (threshold 0.5)
    estimated_clv       — forward-looking CLV in USD (capped at $5 000)
"""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import numpy as np
import pandas as pd

from src.model_io import model_exists, load_model
from src.inference import predict_from_dataframe
from src.train import train_and_save

OUTPUT_PATH = ROOT / "output" / "churn_predictions.csv"
_CLV_CAP = 5_000

# ── Telco contract lifespan table (used when Contract column is present) ──
_TELCO_LIFESPAN = {
    "Month-to-month": 12,
    "One year":       24,
    "Two year":       36,
}


def estimate_clv(df: pd.DataFrame) -> pd.Series:
    """Estimate forward-looking customer lifetime value from whatever columns are available.

    Detection order (first match wins):
      1. Telco schema  — MonthlyCharges × contract lifespan
      2. Generic monthly revenue — any 'monthly*' or 'recurring*' numeric column × 12
      3. Total revenue  — TotalCharges / total_revenue / revenue / TotalRevenue / Revenue
      4. No revenue data — returns 0 for all rows
    """
    n = len(df)

    # 1. Telco schema
    if "MonthlyCharges" in df.columns and "Contract" in df.columns:
        lifespan = df["Contract"].map(_TELCO_LIFESPAN).fillna(12)
        clv = pd.to_numeric(df["MonthlyCharges"], errors="coerce").fillna(0) * lifespan
        return clv.clip(upper=_CLV_CAP).round(2)

    # 2. Generic monthly recurring revenue column
    monthly_candidates = [
        c for c in df.columns
        if any(kw in c.lower() for kw in ("monthly", "recurring", "mrr"))
    ]
    if monthly_candidates:
        col = monthly_candidates[0]
        clv = pd.to_numeric(df[col], errors="coerce").fillna(0) * 12
        return clv.clip(upper=_CLV_CAP).round(2)

    # 3. Total revenue / spend column
    total_candidates = [
        c for c in df.columns
        if any(kw in c.lower() for kw in ("total", "revenue", "spend", "charges", "value"))
    ]
    if total_candidates:
        col = total_candidates[0]
        clv = pd.to_numeric(df[col], errors="coerce").fillna(0)
        return clv.clip(upper=_CLV_CAP).round(2)

    # 4. No revenue data available
    return pd.Series(np.zeros(n, dtype=float), index=df.index)


def load_input(input_path: str | None) -> pd.DataFrame:
    """Load input CSV. Falls back to the bundled training dataset if no path given."""
    if input_path:
        path = Path(input_path)
        if not path.exists():
            raise FileNotFoundError(f"Input CSV not found: {path}")
        df = pd.read_csv(path)
        print(f"[INFO] Input CSV: {path} ({len(df):,} rows)")
    else:
        from src.data_loader import load_data
        df = load_data()
        print(f"[INFO] Using default training dataset ({len(df):,} rows)")
    return df


def main(input_path: str | None = None, force: bool = False) -> None:
    print("=== Churn Prediction CSV Generator ===")

    # Skip if output already exists and force not requested
    if OUTPUT_PATH.exists() and not force and input_path is None:
        print(f"[SKIP] {OUTPUT_PATH.relative_to(ROOT)} already exists. "
              "Pass --force or --input to regenerate.")
        return

    # Ensure a trained model is available
    if not model_exists():
        print("[INFO] No trained model found — training now (logistic regression)...")
        meta = train_and_save("logistic")
        print(f"[INFO] Model trained. ROC-AUC: {meta['roc_auc']}")
    else:
        print("[INFO] Trained model found — skipping training.")

    pipeline, metadata = load_model()
    print(f"[INFO] Model: {metadata['model_type']} | ROC-AUC: {metadata['roc_auc']}")

    # Load input dataset
    df_raw = load_input(input_path)

    # Run ML inference (generic — works on any compatible CSV)
    result = predict_from_dataframe(df_raw, pipeline, metadata)
    preds = result["predictions"]   # customerID, churn_probability, risk_category

    # Estimate CLV from whatever revenue columns are available
    clv = estimate_clv(df_raw)
    preds = preds.copy()
    preds["estimated_clv"]   = clv.values
    preds["predicted_churn"] = (preds["churn_probability"] >= 0.5).astype(int)

    # Write output
    output = preds[["customerID", "churn_probability", "predicted_churn", "estimated_clv"]]
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    output.to_csv(OUTPUT_PATH, index=False)

    s = result["summary"]
    rar = float((preds["estimated_clv"] * preds["churn_probability"]).sum())

    print(f"\n[DONE] {OUTPUT_PATH.relative_to(ROOT)}")
    print(f"       Customers      : {s['total_customers']:,}")
    print(f"       High-risk      : {s['high_risk_count']:,}  (prob > 0.70)")
    print(f"       Medium-risk    : {s['medium_risk_count']:,}  (prob 0.40–0.70)")
    print(f"       Predicted churn: {int(preds['predicted_churn'].sum()):,}  (prob ≥ 0.50)")
    print(f"       Total CLV      : ${preds['estimated_clv'].sum():,.0f}")
    print(f"       Revenue at risk: ${rar:,.0f}  (CLV × churn_probability)")
    print(f"\n       Sample rows:")
    print(output.head(5).to_string(index=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate churn predictions CSV from any customer dataset.")
    parser.add_argument(
        "--input", "-i",
        metavar="CSV_FILE",
        default=None,
        help="Path to input customer CSV. Defaults to the bundled training dataset.",
    )
    parser.add_argument(
        "--force", "-f",
        action="store_true",
        help="Overwrite existing output/churn_predictions.csv even if it already exists.",
    )
    args = parser.parse_args()
    main(input_path=args.input, force=args.force)
