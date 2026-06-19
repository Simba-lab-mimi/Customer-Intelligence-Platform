import pandas as pd
from pathlib import Path

DATA_PATH = Path(__file__).parent.parent / "customerdata" / "Telco-Customer-Churn.csv"


def load_data() -> pd.DataFrame:
    df = pd.read_csv(DATA_PATH)
    # Strip leading non-word characters (e.g. U+2039 '‹') that some CSV exports prepend
    df.columns = df.columns.str.replace(r"^[^\w]+", "", regex=True)
    return df
