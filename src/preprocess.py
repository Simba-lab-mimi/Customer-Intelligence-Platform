import pandas as pd
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.compose import ColumnTransformer
from sklearn.pipeline import Pipeline
from sklearn.impute import SimpleImputer


def clean_features(df: pd.DataFrame) -> pd.DataFrame:
    """Raw feature cleaning applied identically to training AND inference data.

    Safe to call even when the 'Churn' label column is absent (inference).
    Does NOT touch the Churn column — callers handle that separately.
    """
    df = df.copy()

    # Normalise column names — strip leading non-word chars (e.g. U+2039 from some CSV exports)
    df.columns = df.columns.str.replace(r"^[^\w]+", "", regex=True)

    # TotalCharges arrives as a string with spaces for new customers (tenure=0)
    if "TotalCharges" in df.columns:
        df["TotalCharges"] = pd.to_numeric(df["TotalCharges"], errors="coerce")
        if "MonthlyCharges" in df.columns:
            df["TotalCharges"] = df["TotalCharges"].fillna(df["MonthlyCharges"])

    # customerID is not a predictive feature
    df = df.drop(columns=["customerID"], errors="ignore")

    return df


def extract_target(df: pd.DataFrame):
    """Split a cleaned training DataFrame into (X, y).

    Encodes Churn Yes→1 / No→0. Raises AssertionError if 'Churn' is absent
    so training fails fast with a clear message rather than a silent KeyError.
    """
    assert "Churn" in df.columns, (
        "Training data is missing the 'Churn' label column. "
        "Ensure clean_features() was called on the raw Kaggle CSV before extract_target()."
    )
    y = df["Churn"].map({"Yes": 1, "No": 0})
    X = df.drop(columns=["Churn"])
    return X, y


def build_preprocessor(X: pd.DataFrame) -> ColumnTransformer:
    """Build an unfitted sklearn ColumnTransformer from column dtypes of X."""
    numeric_cols = X.select_dtypes(include=["int64", "float64"]).columns.tolist()
    categorical_cols = X.select_dtypes(
        include=["object", "category", "string"]
    ).columns.tolist()

    numeric_pipeline = Pipeline([
        ("imputer", SimpleImputer(strategy="median")),
        ("scaler", StandardScaler()),
    ])

    categorical_pipeline = Pipeline([
        ("imputer", SimpleImputer(strategy="most_frequent")),
        ("encoder", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
    ])

    return ColumnTransformer([
        ("num", numeric_pipeline, numeric_cols),
        ("cat", categorical_pipeline, categorical_cols),
    ])
