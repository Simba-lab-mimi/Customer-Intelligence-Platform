"""
server.py — Starlette ASGI server for the Customer Intelligence Platform.

Routes
------
POST /api/predict   Score an uploaded CSV through the ML pipeline. Returns JSON.
GET  /api/predict   Score the default training dataset. Health-check / demo.
GET  /api/features  Return the expected feature list from the trained model.
GET  /*             Serve the HTML/JS frontend as static files.

Accepts
-------
POST /api/predict accepts two content-types:
  • multipart/form-data  — field name "file" (standard browser FormData upload)
  • text/csv             — raw CSV bytes in the request body

Usage
-----
    venv/bin/uvicorn server:app --host 0.0.0.0 --port 3456
"""

import io
import sys
import traceback
from pathlib import Path

import pandas as pd
from starlette.applications import Starlette
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from src.model_io import load_model, model_exists
from src.inference import predict_from_dataframe
from scripts.generate_predictions import estimate_clv

# ── Load model once at startup (not per-request) ──────────────────────────
if not model_exists():
    from src.train import train_and_save
    print("[server] No trained model found — training logistic regression…")
    train_and_save("logistic")
    print("[server] Training complete.")

_pipeline, _metadata = load_model()

# Extract expected features directly from the trained model as the
# authoritative source of truth (falls back to metadata if unavailable).
try:
    _expected_features: list[str] = (
        _pipeline.named_steps["preprocessor"]
        .feature_names_in_.tolist()
    )
except AttributeError:
    _expected_features = _metadata["feature_columns"]

print(
    f"[server] Model ready: {_metadata['model_type']}  "
    f"ROC-AUC={_metadata['roc_auc']}  "
    f"features={len(_expected_features)}"
)
print(f"[server] Expected features: {_expected_features}")

_MAX_UPLOAD_BYTES = 50 * 1024 * 1024   # 50 MB hard limit


# ── Helpers ───────────────────────────────────────────────────────────────

def _parse_csv(raw: bytes) -> pd.DataFrame:
    """Parse raw bytes into a DataFrame. Tries UTF-8 then Latin-1."""
    try:
        return pd.read_csv(io.BytesIO(raw), encoding="utf-8")
    except UnicodeDecodeError:
        return pd.read_csv(io.BytesIO(raw), encoding="latin-1")


def _run_inference(df: pd.DataFrame) -> dict:
    """Run the full ML pipeline and return a JSON-serialisable dict."""
    results = predict_from_dataframe(df, _pipeline, _metadata)
    preds   = results["predictions"].copy()

    clv = estimate_clv(df)
    preds["estimated_clv"]   = clv.values
    preds["predicted_churn"] = (preds["churn_probability"] >= 0.5).astype(int)

    output = preds[["customerID", "churn_probability", "predicted_churn", "estimated_clv"]]
    sr     = results["schema_report"]

    return {
        "predictions": output.to_dict("records"),
        "summary":     results["summary"],
        "schema_report": {
            "coverage_pct":         sr["coverage_pct"],
            "was_auto_corrected":   sr["was_auto_corrected"],
            "exact_matches_count":  len(sr["exact_matches"]),
            "alias_matches_count":  len(sr["alias_matches"]),
            "defaulted_count":      len(sr["defaulted"]),
            "low_coverage_warning": sr["low_coverage_warning"],
        },
        "expected_features": _expected_features,
    }


def _err(msg: str, status: int = 400, detail: str = "") -> JSONResponse:
    body = {"error": msg}
    if detail:
        body["detail"] = detail
    return JSONResponse(body, status_code=status)


# ── Route handlers ────────────────────────────────────────────────────────

async def predict(request: Request) -> Response:
    """POST /api/predict — score an uploaded CSV.
       GET  /api/predict — score the default training dataset.
    """
    try:
        if request.method == "POST":
            content_type = request.headers.get("content-type", "")

            if "multipart/form-data" in content_type:
                # Standard browser FormData upload
                form = await request.form()
                if "file" not in form:
                    return _err(
                        "Missing 'file' field.",
                        detail="Send multipart/form-data with a field named 'file' containing your CSV.",
                    )
                upload = form["file"]
                raw = await upload.read()

            elif "text/csv" in content_type or "application/octet-stream" in content_type:
                # Raw CSV body (curl -d or direct POST)
                raw = await request.body()

            else:
                # Try to read as raw body and parse; lenient for unknown content-types
                raw = await request.body()
                if not raw:
                    return _err(
                        "Empty request body.",
                        detail="POST a CSV file as multipart/form-data with field 'file', "
                               "or set Content-Type: text/csv and send the CSV in the body.",
                    )

            if len(raw) > _MAX_UPLOAD_BYTES:
                return _err(
                    f"File too large ({len(raw) / 1e6:.1f} MB). Maximum is 50 MB.",
                    status=413,
                )
            if len(raw) == 0:
                return _err("Uploaded file is empty.")

            try:
                df = _parse_csv(raw)
            except Exception as exc:
                return _err("Could not parse CSV.", detail=str(exc))

            if df.empty:
                return _err("Uploaded CSV contains no data rows.")

        else:
            # GET: score the default training dataset
            from src.data_loader import load_data
            df = load_data()

        print(
            f"[server] Inference request: {len(df):,} rows, "
            f"{len(df.columns)} columns — {list(df.columns)[:6]}…"
        )

        payload = _run_inference(df)

        print(
            f"[server] Inference complete: coverage={payload['schema_report']['coverage_pct']}%  "
            f"customers={payload['summary']['total_customers']:,}  "
            f"high_risk={payload['summary']['high_risk_count']:,}"
        )

        return JSONResponse(payload)

    except Exception as exc:
        tb = traceback.format_exc()
        print(f"[server] Unhandled error:\n{tb}")
        return JSONResponse(
            {"error": "Internal server error.", "detail": str(exc)},
            status_code=500,
        )


async def features(request: Request) -> Response:
    """GET /api/features — return the model's expected feature list."""
    return JSONResponse({
        "model_type":       _metadata["model_type"],
        "roc_auc":          _metadata["roc_auc"],
        "feature_count":    len(_expected_features),
        "expected_features": _expected_features,
    })


# ── App assembly ──────────────────────────────────────────────────────────

routes = [
    Route("/api/predict",  predict,  methods=["GET", "POST"]),
    Route("/api/features", features, methods=["GET"]),
    Mount("/", StaticFiles(directory=str(ROOT), html=True)),
]

app = Starlette(routes=routes)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)
