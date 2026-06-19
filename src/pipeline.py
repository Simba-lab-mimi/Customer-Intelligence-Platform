import pandas as pd
from src.data_loader import load_data
from src.churn_model import train_model, predict_churn


def run_churn_pipeline(model_type: str = "logistic") -> dict:
    """End-to-end workflow: load → train → predict → summarise."""
    df = load_data()

    pipeline, metrics, X_test, y_test = train_model(df, model_type=model_type)

    predictions = predict_churn(pipeline, df)

    total_customers = len(predictions)
    churn_rate = round(predictions["actual_churn"].mean() * 100, 2)
    high_risk_count = int((predictions["risk_category"] == "High").sum())

    return {
        "predictions": predictions,
        "metrics": metrics,
        "summary": {
            "total_customers": total_customers,
            "churn_rate_pct": churn_rate,
            "high_risk_count": high_risk_count,
        },
    }
