import pandas as pd
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import RandomForestClassifier
from sklearn.pipeline import Pipeline
from sklearn.model_selection import train_test_split
from sklearn.metrics import classification_report, roc_auc_score

from src.preprocess import build_preprocessor, clean_features, extract_target


def train_model(df: pd.DataFrame, model_type: str = "logistic") -> tuple:
    """Train churn model. Returns (pipeline, metrics_dict, X_test, y_test)."""
    df_clean = clean_features(df)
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

    metrics = {
        "roc_auc": round(roc_auc_score(y_test, y_proba), 4),
        "classification_report": classification_report(y_test, y_pred, output_dict=True),
    }

    return pipeline, metrics, X_test, y_test


def predict_churn(pipeline, df: pd.DataFrame) -> pd.DataFrame:
    """Generate churn probabilities and risk categories for every customer."""
    df_clean = clean_features(df)
    X, _ = extract_target(df_clean)

    # Preserve customerID from original df if present
    customer_ids = df["customerID"].values if "customerID" in df.columns else np.arange(len(df))

    proba = pipeline.predict_proba(X)[:, 1]

    def risk_label(p):
        if p > 0.7:
            return "High"
        elif p >= 0.4:
            return "Medium"
        return "Low"

    result = pd.DataFrame({
        "customerID": customer_ids,
        "churn_probability": np.round(proba, 4),
        "risk_category": [risk_label(p) for p in proba],
        "actual_churn": df_clean["Churn"].values,
    })

    return result
