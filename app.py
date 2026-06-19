import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import streamlit as st
import pandas as pd
import numpy as np

from src.model_io import model_exists, load_model
from src.inference import predict_from_dataframe, SchemaValidationError

# ---------------------------------------------------------------------------
# Cached model loader — defined at module top, before any layout code.
# ---------------------------------------------------------------------------

@st.cache_resource(show_spinner=False)
def _load_cached_model():
    """Load model from disk once per session. Returns (pipeline, metadata) or (None, None)."""
    # ── DEBUG ──────────────────────────────────────────────────────────────
    from src.model_io import MODEL_PATH
    print(f"🔥 _load_cached_model() CALLED  model_path={MODEL_PATH}")
    # ──────────────────────────────────────────────────────────────────────
    try:
        result = load_model()
        print(f"🔥 model loaded OK  roc_auc={result[1].get('roc_auc')}  "
              f"features={len(result[1].get('feature_columns', []))}")
        return result
    except Exception as exc:
        print(f"⚠️  model load FAILED: {exc}")
        return None, {"_load_error": str(exc)}


# ---------------------------------------------------------------------------
# Mock data fallback — only shown when the model itself cannot be loaded.
# ---------------------------------------------------------------------------

def _make_mock_predictions(n: int = 100) -> pd.DataFrame:
    rng = np.random.default_rng(0)
    proba = rng.uniform(0, 1, n).round(4)
    labels = np.where(proba > 0.7, "High", np.where(proba >= 0.4, "Medium", "Low"))
    return pd.DataFrame({
        "customerID": [f"DEMO-{i:04d}" for i in range(n)],
        "churn_probability": proba,
        "risk_category": labels,
    })


# ---------------------------------------------------------------------------
# Shared prediction renderer
# ---------------------------------------------------------------------------

def _render_predictions(predictions: pd.DataFrame, summary: dict, note: str = "") -> None:
    if note:
        st.info(note, icon="ℹ️")

    c1, c2, c3, c4 = st.columns(4)
    c1.metric("Total Customers",     f"{summary['total_customers']:,}")
    c2.metric("Avg Churn Probability", f"{summary['avg_churn_probability_pct']}%")
    c3.metric("High-Risk Customers", f"{summary['high_risk_count']:,}")
    c4.metric("Medium-Risk Customers", f"{summary['medium_risk_count']:,}")

    st.subheader("Risk Category Distribution")
    risk_counts = (
        predictions["risk_category"]
        .value_counts()
        .reindex(["High", "Medium", "Low"], fill_value=0)
    )
    st.bar_chart(risk_counts)

    st.subheader("Customer Churn Predictions")
    risk_filter = st.multiselect(
        "Filter by risk category",
        options=["High", "Medium", "Low"],
        default=["High", "Medium", "Low"],
        key="risk_filter",
    )

    display_df = (
        predictions[predictions["risk_category"].isin(risk_filter)]
        .sort_values("churn_probability", ascending=False)
        .reset_index(drop=True)
        .copy()
    )
    display_df["churn_probability"] = (
        (display_df["churn_probability"] * 100).round(2).astype(str) + "%"
    )
    st.dataframe(
        display_df.rename(columns={
            "customerID":        "Customer ID",
            "churn_probability": "Churn Probability",
            "risk_category":     "Risk Category",
        }),
        use_container_width=True,
    )


# ---------------------------------------------------------------------------
# Page layout
# ---------------------------------------------------------------------------

st.title("Customer Intelligence Platform 2.0")
st.header("Churn Prediction")

# ── DEBUG: version + file identity ────────────────────────────────────────
import os as _os
st.write("🔥 APP VERSION ACTIVE: 2.0")
st.write(f"🔥 Running file: `{_os.path.abspath(__file__)}`")
# ──────────────────────────────────────────────────────────────────────────

# --- Model management ---
st.subheader("Model")

model_col, info_col = st.columns([1, 3])

with model_col:
    model_type = st.selectbox(
        "Algorithm",
        options=["logistic", "random_forest"],
        format_func=lambda x: "Logistic Regression" if x == "logistic" else "Random Forest",
    )
    train_clicked = st.button("Train / Retrain Model", use_container_width=True)

if train_clicked:
    with st.spinner("Training churn model — please wait..."):
        try:
            from src.train import train_and_save
            meta = train_and_save(model_type)
            _load_cached_model.clear()
            st.success(
                f"Model trained successfully — ROC-AUC: **{meta['roc_auc']}**."
            )
            st.rerun()
        except Exception as exc:
            st.error(f"Training failed: {exc}")

pipeline, metadata = _load_cached_model()
_model_ok = pipeline is not None

# ── DEBUG: cache result ────────────────────────────────────────────────────
st.write(f"🔥 pipeline={type(pipeline).__name__}  _model_ok={_model_ok}")
if _model_ok:
    st.write(f"🔥 pipeline object: `{pipeline}`")
# ──────────────────────────────────────────────────────────────────────────

with info_col:
    if not _model_ok:
        load_error = (metadata or {}).get("_load_error", "")
        if load_error:
            st.error(f"Model failed to load: {load_error}")
        else:
            st.warning(
                "No trained model found. "
                "Select an algorithm and click **Train / Retrain Model**."
            )
    else:
        st.info(
            f"**Active model:** {metadata['model_type'].replace('_', ' ').title()}  |  "
            f"ROC-AUC: **{metadata['roc_auc']}**"
        )

# If model is unavailable, show clearly-labelled synthetic demo data.
if not _model_ok:
    print("⚠️ FALLBACK MODE ACTIVATED — pipeline is None")
    mock_preds = _make_mock_predictions()
    _render_predictions(
        mock_preds,
        summary={
            "total_customers": len(mock_preds),
            "avg_churn_probability_pct": round(float(mock_preds["churn_probability"].mean() * 100), 2),
            "high_risk_count": int((mock_preds["risk_category"] == "High").sum()),
            "medium_risk_count": int((mock_preds["risk_category"] == "Medium").sum()),
        },
        note="Model not available — showing synthetic demo data. Train the model to see real predictions.",
    )
    st.stop()

# ---------------------------------------------------------------------------
# Inference — upload any customer CSV
# ---------------------------------------------------------------------------

st.subheader("Score Your Customers")

feature_cols = metadata.get("feature_columns", [])
st.caption(
    f"Upload a CSV that matches the Telco Customer Churn schema exactly. "
    f"All {len(feature_cols)} feature columns must be present. "
    "customerID and Churn columns are optional and ignored during scoring."
)

with st.expander("Required columns"):
    st.code(", ".join(feature_cols), language=None)

uploaded_file = st.file_uploader("Upload customer CSV", type=["csv"])

# ── Empty state: no file uploaded yet ─────────────────────────────────────
# Nothing is pre-loaded from the training dataset.
# All metrics and predictions shown here will come exclusively from the
# file the user uploads — zero hardcoded values from any other dataset.
if uploaded_file is None:
    st.info(
        "Upload a CSV file above. All dashboard metrics will be computed "
        "exclusively from your uploaded data.",
        icon="ℹ️",
    )
    st.stop()

# ── Parse uploaded file ────────────────────────────────────────────────────
try:
    df_upload = pd.read_csv(uploaded_file)
except Exception as exc:
    st.error(f"Could not parse the uploaded file: {exc}")
    st.stop()

st.caption(
    f"**{uploaded_file.name}** — {len(df_upload):,} rows, "
    f"{len(df_upload.columns)} columns"
)
# ── DEBUG ──────────────────────────────────────────────────────────────────
st.write(f"🔥 FILE UPLOAD TRIGGERED — {uploaded_file.name}  shape={df_upload.shape}")
st.write(f"🔥 uploaded columns: `{list(df_upload.columns)}`")
# ──────────────────────────────────────────────────────────────────────────

# ── Run inference ──────────────────────────────────────────────────────────
st.write("🔥 CALLING PREDICTION PIPELINE")
try:
    results = predict_from_dataframe(df_upload, pipeline, metadata)

except SchemaValidationError as exc:
    # ── Schema mismatch — show actionable error UI ─────────────────────────
    st.error("**Invalid Schema** — uploaded file does not match the required Telco format.")

    missing_cols = exc.missing_columns
    present_cols = [c for c in feature_cols if c not in missing_cols]

    col_a, col_b = st.columns(2)
    with col_a:
        st.markdown(f"**Present ({len(present_cols)}/{len(feature_cols)})**")
        for c in feature_cols:
            if c in present_cols:
                st.markdown(f"- ✅ `{c}`")
            else:
                st.markdown(f"- ❌ `{c}`")

    with col_b:
        st.markdown(f"**{len(missing_cols)} missing column(s)**")
        for c in missing_cols:
            st.code(c)

    # Generate a minimal example CSV the user can download and fill in.
    example_df = pd.DataFrame([{
        "customerID":      "EXAMPLE-0001",
        "gender":          "Female",
        "SeniorCitizen":   0,
        "Partner":         "Yes",
        "Dependents":      "No",
        "tenure":          24,
        "PhoneService":    "Yes",
        "MultipleLines":   "No",
        "InternetService": "Fiber optic",
        "OnlineSecurity":  "No",
        "OnlineBackup":    "Yes",
        "DeviceProtection":"No",
        "TechSupport":     "No",
        "StreamingTV":     "Yes",
        "StreamingMovies": "Yes",
        "Contract":        "Month-to-month",
        "PaperlessBilling":"Yes",
        "PaymentMethod":   "Electronic check",
        "MonthlyCharges":  79.85,
        "TotalCharges":    1916.4,
    }, {
        "customerID":      "EXAMPLE-0002",
        "gender":          "Male",
        "SeniorCitizen":   0,
        "Partner":         "No",
        "Dependents":      "No",
        "tenure":          12,
        "PhoneService":    "Yes",
        "MultipleLines":   "Yes",
        "InternetService": "DSL",
        "OnlineSecurity":  "Yes",
        "OnlineBackup":    "No",
        "DeviceProtection":"Yes",
        "TechSupport":     "No",
        "StreamingTV":     "No",
        "StreamingMovies": "No",
        "Contract":        "One year",
        "PaperlessBilling":"No",
        "PaymentMethod":   "Mailed check",
        "MonthlyCharges":  53.45,
        "TotalCharges":    641.4,
    }])
    st.download_button(
        label="Download Example CSV",
        data=example_df.to_csv(index=False).encode(),
        file_name="telco_example.csv",
        mime="text/csv",
    )
    st.stop()

except Exception as exc:
    st.error(f"Prediction failed unexpectedly: {exc}")
    st.stop()

# ── Render results ─────────────────────────────────────────────────────────
_render_predictions(results["predictions"].copy(), results["summary"])

csv_bytes = results["predictions"].to_csv(index=False).encode()
st.download_button(
    label="Download predictions as CSV",
    data=csv_bytes,
    file_name="churn_predictions.csv",
    mime="text/csv",
)
