"""
src/schema_adapter.py — compatibility shim.

The flexible schema alignment layer now lives in src/schema_mapper.py.
New code should call align_schema() directly.
"""

from src.schema_mapper import align_schema, TELCO_COLUMNS
import pandas as pd


def adapt_to_schema(df: pd.DataFrame) -> pd.DataFrame:
    """Align df to the 19-column Telco model schema.

    Delegates to align_schema().  Returns only the aligned DataFrame;
    call align_schema() directly if you need the mapping report too.
    """
    df_aligned, _ = align_schema(df)
    return df_aligned
