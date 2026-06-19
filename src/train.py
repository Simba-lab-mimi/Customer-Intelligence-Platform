import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import RandomForestClassifier
from sklearn.pipeline import Pipeline
from sklearn.model_selection import train_test_split
from sklearn.metrics import roc_auc_score, classification_report

from src.data_loader import load_data
from src.preprocess import clean_features, extract_target, build_preprocessor
from src.model_io import save_model

# ── Architectural rule ──────────────────────────────────────────────────────
# TRAINING  → raw Kaggle schema only (clean_features → extract_target)
# INFERENCE → schema_mapper required   (map_to_model_schema in inference.py)
# These two paths must NEVER share schema-adaptation logic.
# ───────────────────────────────────────────────────────────────────────────


def train_and_save(model_type: str = "logistic") -> dict:
    """Train churn model on the Kaggle dataset and persist to models/churn_model.pkl.

    Returns metadata dict (roc_auc, feature_columns, etc.) so callers can
    display training results without reloading the model.
    """
    df_raw = load_data()

    # Strip BOM, coerce TotalCharges, drop customerID.
    # Churn label is intentionally preserved here — extract_target removes it.
    df_clean = clean_features(df_raw)

    assert "Churn" in df_clean.columns, (
        "Training data is missing the 'Churn' label column. "
        "load_data() must return the Kaggle Telco CSV with the Churn column intact."
    )

    # Separate features from label.  schema_mapper is never called during training.
    X, y = extract_target(df_clean)

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    preprocessor = build_preprocessor(X_train)

    if model_type == "random_forest":
        classifier = RandomForestClassifier(n_estimators=100, random_state=42, n_jobs=-1)
    else:
        classifier = LogisticRegression(max_iter=1000, random_state=42)

    pipeline = Pipeline([
        ("preprocessor", preprocessor),
        ("classifier", classifier),
    ])
    pipeline.fit(X_train, y_train)

    y_pred = pipeline.predict(X_test)
    y_proba = pipeline.predict_proba(X_test)[:, 1]

    metadata = {
        "model_type": model_type,
        "roc_auc": round(float(roc_auc_score(y_test, y_proba)), 4),
        "training_rows": int(len(X_train)),
        "test_rows": int(len(X_test)),
        "feature_columns": X_train.columns.tolist(),
        "classification_report": classification_report(y_test, y_pred, output_dict=True),
    }

    save_model(pipeline, metadata)
    return metadata
