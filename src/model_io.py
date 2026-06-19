import joblib
from pathlib import Path

MODEL_DIR = Path(__file__).parent.parent / "models"
MODEL_PATH = MODEL_DIR / "churn_model.pkl"

# Fields that every saved artifact must carry.
REQUIRED_METADATA_FIELDS = {"model_type", "roc_auc", "training_rows", "feature_columns"}


def model_exists() -> bool:
    return MODEL_PATH.exists()


def save_model(pipeline, metadata: dict) -> None:
    """Persist a trained sklearn Pipeline + metadata dict to disk.

    Artifact schema:
        {
            "model":    <fitted sklearn Pipeline>,
            "metadata": {
                "model_type":       str,
                "roc_auc":          float,
                "training_rows":    int,
                "feature_columns":  list[str],
                ...                 (additional fields allowed)
            }
        }
    """
    missing = REQUIRED_METADATA_FIELDS - set(metadata.keys())
    if missing:
        raise ValueError(f"save_model: metadata is missing required fields: {missing}")

    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": pipeline, "metadata": metadata}, MODEL_PATH)


def load_model() -> tuple:
    """Return (fitted_sklearn_pipeline, metadata_dict).

    Raises:
        FileNotFoundError — model file absent (not yet trained).
        KeyError          — artifact schema is wrong (saved under old key name).
        ValueError        — required metadata fields are missing.
    """
    if not MODEL_PATH.exists():
        raise FileNotFoundError(
            f"No trained model at {MODEL_PATH}. "
            "Click 'Train / Retrain on Kaggle Data' to create one."
        )

    artifact = joblib.load(MODEL_PATH)

    if "model" not in artifact:
        raise KeyError(
            "Artifact is missing the 'model' key — it was likely saved with an "
            "old schema. Delete models/churn_model.pkl and retrain."
        )

    metadata = artifact.get("metadata", {})
    missing = REQUIRED_METADATA_FIELDS - set(metadata.keys())
    if missing:
        raise ValueError(
            f"Loaded artifact metadata is missing required fields: {missing}. "
            "Delete models/churn_model.pkl and retrain."
        )

    return artifact["model"], metadata
