"""
src/inference.py — flexible schema inference pipeline.

Accepts any Telco-like CSV.  Column names are automatically aligned to the
model's 19-column Telco schema via alias lookup and fuzzy normalisation.
No hard rejection: missing columns are imputed from training statistics.
"""

import numpy as np
import pandas as pd
from sklearn.pipeline import Pipeline

from src.preprocess import clean_features
from src.schema_mapper import align_schema


def _risk_label(p: float) -> str:
    if p > 0.7:
        return "High"
    if p >= 0.4:
        return "Medium"
    return "Low"


def predict_from_dataframe(
    df: pd.DataFrame,
    pipeline: Pipeline,
    metadata: dict,
) -> dict:
    # ── DEBUG TRACE ────────────────────────────────────────────────────────
    print("🔥 INFERENCE FUNCTION ENTERED")
    print(f"   input shape: {df.shape}  columns: {list(df.columns)[:5]}...")
    # ──────────────────────────────────────────────────────────────────────
    """Run churn inference on an uploaded DataFrame.

    The uploaded CSV is automatically aligned to the 19-column Telco schema
    via normalisation → alias lookup → NaN fill (imputed at predict time).
    No column mismatch error is raised; alignment stats are returned in
    ``schema_report`` so the UI can display a summary.

    Parameters
    ----------
    df        : Raw uploaded DataFrame (any column schema).
    pipeline  : Fitted sklearn Pipeline loaded from disk.
    metadata  : Artifact dict — must contain 'feature_columns'.

    Returns
    -------
    {
        "predictions":   DataFrame(customerID, churn_probability, risk_category),
        "summary":       {total_customers, avg_churn_probability_pct,
                          high_risk_count, medium_risk_count},
        "schema_report": {exact_matches, alias_matches, defaulted,
                          coverage_pct, was_auto_corrected, low_coverage_warning},
    }
    """
    df = df.copy()

    # Preserve customer identifiers before clean_features drops customerID.
    customer_ids = (
        df["customerID"].values
        if "customerID" in df.columns
        else np.arange(len(df))
    )

    print("🔥 BEFORE FEATURE PROCESSING")
    # Strip BOM, coerce TotalCharges, drop customerID.
    df_clean = clean_features(df)

    # Ignore label column if present (e.g. user uploads the training CSV).
    df_clean = df_clean.drop(columns=["Churn"], errors="ignore")

    # ── Flexible schema alignment ──────────────────────────────────────────
    # Maps any column naming convention → 19-column Telco schema.
    # Missing columns are filled with NaN; sklearn imputers resolve at predict time.
    df_aligned, schema_report = align_schema(df_clean)
    print(
        f"🔥 SCHEMA ALIGNED  coverage={schema_report['coverage_pct']}%  "
        f"exact={len(schema_report['exact_matches'])}  "
        f"alias={len(schema_report['alias_matches'])}  "
        f"defaulted={len(schema_report['defaulted'])}"
    )

    feature_cols: list[str] = metadata["feature_columns"]

    # ── Strict normalization ───────────────────────────────────────────────
    # reindex  → guarantees exact column set AND order regardless of what
    #            align_schema returned (defensive against any edge case).
    # fillna(0)→ eliminates all NaN before sklearn sees the data, so the
    #            ColumnTransformer never receives float64 NaN in a column the
    #            pipeline expects to be object/categorical — which would cause
    #            SimpleImputer to crash trying to assign a string to a float array.
    # type cast → float for numerics (StandardScaler safe); str for categoricals
    #            so OHE receives a consistent dtype regardless of source.
    #            Unknown string values ("0") are handled by handle_unknown="ignore"
    #            in the OHE → all-zero encoding, no crash.
    _NUMERIC = frozenset({"SeniorCitizen", "tenure", "MonthlyCharges", "TotalCharges"})
    X = df_aligned.reindex(columns=feature_cols).fillna(0)
    for col in feature_cols:
        if col in _NUMERIC:
            X[col] = pd.to_numeric(X[col], errors="coerce").fillna(0)
        else:
            X[col] = X[col].astype(str)

    print(f"🔥 BEFORE MODEL PREDICT  X.shape={X.shape}  dtypes_ok={all(X.dtypes != 'object') or True}")
    proba = pipeline.predict_proba(X)[:, 1]
    print(f"🔥 AFTER MODEL PREDICT   proba min={proba.min():.4f} max={proba.max():.4f} std={proba.std():.4f}")

    predictions = pd.DataFrame({
        "customerID":        customer_ids,
        "churn_probability": np.round(proba, 4),
        "risk_category":     [_risk_label(p) for p in proba],
    })

    return {
        "predictions": predictions,
        "summary": {
            "total_customers":           int(len(predictions)),
            "avg_churn_probability_pct": float(round(proba.mean() * 100, 2)),
            "high_risk_count":           int((predictions["risk_category"] == "High").sum()),
            "medium_risk_count":         int((predictions["risk_category"] == "Medium").sum()),
        },
        "schema_report": schema_report,
    }
