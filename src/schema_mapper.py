"""
src/schema_mapper.py
--------------------
Two public functions:

map_to_model_schema(df, required_features)
    Generic mapper — works with any model's feature list.
    Matching order: exact → alias → fuzzy → NaN.
    Returns (df_aligned, report) where report has:
        matched_columns   : successfully resolved target names
        missing_columns   : targets defaulted to NaN
        unmatched_columns : input columns not mapped to any target
        coverage_ratio    : float 0.0–1.0

map_to_telco_schema(df)          [legacy — kept for backward compatibility]
    Maps to the fixed 19-column Telco schema.
"""

import re
import difflib
import numpy as np
import pandas as pd

# ── Alias dictionary for the 10-column STANDARD_FEATURES model schema ─────────
# Keys are normalised required-feature names; values are lists of normalised
# synonyms that plausibly appear in foreign CSVs.
_MODEL_ALIASES: dict[str, list[str]] = {
    "gender": [
        "sex", "customer_gender", "gender_code",
    ],
    "senior_citizen": [
        "senior", "is_senior", "elderly", "is_elderly", "age_group",
        "seniorcitizen",                       # Kaggle CamelCase → normalised
    ],
    "partner": [
        "married", "has_partner", "spouse", "partner_yn", "is_married",
        "marital_status",
    ],
    "dependents": [
        "has_dependents", "children", "has_children", "dependents_yn",
        "num_dependents", "kids",
    ],
    "tenure": [
        "months", "tenure_months", "months_active", "months_with_company",
        "customer_age_months", "age_months", "subscription_months",
        "tenure_in_months", "months_enrolled", "duration_months",
        "customer_lifetime_months",
    ],
    "phone_service": [
        "phone", "has_phone", "voice_service", "phone_service_yn",
        "phoneservice",
    ],
    "internet_service": [
        "internet", "internet_type", "broadband", "internet_plan",
        "connectivity", "internetservice",
    ],
    "contract": [
        "contract_type", "plan_type", "subscription_type", "plan",
        "term", "contract_term", "billing_cycle",
    ],
    "monthly_charges": [
        "monthly_charge", "monthly_fee", "monthly_revenue", "mrr",
        "monthly_spend", "monthly", "recurring_revenue", "monthly_amount",
        "monthly_billing", "income", "revenue", "arpu", "monthlycharges",
    ],
    "total_charges": [
        "total_spend", "total_revenue", "lifetime_spend", "total_charge",
        "ltv", "total", "total_amount", "lifetime_value", "total_billing",
        "cumulative_charges", "clv", "totalcharges",
    ],
}

# Numeric dtype targets in the standard schema
_NUMERIC_TARGETS: frozenset[str] = frozenset({
    "senior_citizen", "tenure", "monthly_charges", "total_charges",
    # Telco CamelCase equivalents (used by map_to_telco_schema)
    "SeniorCitizen", "tenure", "MonthlyCharges", "TotalCharges",
})

def _col_norm(name: str) -> str:
    """Comprehensive column-name normalisation.

    Handles BOM prefix, CamelCase splitting, spaces, hyphens and mixed case.
    Examples:
        "MonthlyCharges" → "monthly_charges"
        "‹customerID"   → "customer_id"
        "MRR / month"   → "mrr_month"
    """
    name = re.sub(r"^[^\w]+", "", name)                        # strip leading BOM / non-word
    name = re.sub(r"(?<=[a-z\d])(?=[A-Z])", "_", name)        # CamelCase → snake
    name = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") # collapse rest
    return name


def map_to_model_schema(
    df: pd.DataFrame,
    required_features: list[str],
) -> tuple[pd.DataFrame, dict]:
    """Map any uploaded DataFrame to the given model feature schema.

    Works with any feature list — not hard-coded to Telco or any other schema.
    Matching order per required feature (first match wins):
      1. Exact     — normalised input name == normalised target name
      2. Alias     — normalised input name is in _MODEL_ALIASES[normalised target]
      3. Fuzzy     — difflib similarity >= 0.72 against still-unmatched input cols
      4. NaN       — no match; sklearn imputer resolves at predict time

    Missing features are filled with NaN, never with constants.
    No hard rejection: even 0% coverage returns a valid (all-NaN) DataFrame.

    Parameters
    ----------
    df               : Raw uploaded DataFrame (any column schema).
    required_features: Ordered list of feature names the model was trained on.

    Returns
    -------
    df_out : DataFrame with exactly required_features columns.
    report : {
        matched_columns   : target names successfully mapped
        missing_columns   : target names defaulted to NaN
        unmatched_columns : input columns not consumed by any mapping
        coverage_ratio    : float 0.0–1.0
    }
    """
    # Build normalised lookup: norm_name → original column name
    uploaded_norm: dict[str, str] = {_col_norm(c): c for c in df.columns}
    # Track which uploaded columns have been consumed (prevent double-mapping)
    consumed: set[str] = set()

    matched_columns: list[str] = []
    missing_columns: list[str] = []
    col_map: dict[str, str] = {}  # target → original source column

    req_norms = [_col_norm(f) for f in required_features]

    for target, target_norm in zip(required_features, req_norms):
        src: str | None = None

        # 1. Exact match
        if target_norm in uploaded_norm and target_norm not in consumed:
            src = uploaded_norm[target_norm]

        # 2. Alias match
        if src is None:
            for alias in _MODEL_ALIASES.get(target_norm, []):
                alias_norm = _col_norm(alias)
                if alias_norm in uploaded_norm and alias_norm not in consumed:
                    src = uploaded_norm[alias_norm]
                    break

        # 3. Fuzzy match — only consider unmatched uploaded columns
        if src is None:
            unmatched_norms = [n for n in uploaded_norm if n not in consumed]
            close = difflib.get_close_matches(
                target_norm, unmatched_norms, n=1, cutoff=0.72
            )
            if close:
                src = uploaded_norm[close[0]]
                consumed.add(close[0])

        if src is not None:
            consumed.add(_col_norm(src))
            col_map[target] = src
            matched_columns.append(target)
        else:
            missing_columns.append(target)

    # Build output frame
    df_out = pd.DataFrame(index=df.index)
    for target in required_features:
        if target in col_map:
            df_out[target] = df[col_map[target]].copy()
        else:
            df_out[target] = np.nan

    # Coerce columns that should be numeric
    for target in required_features:
        if _col_norm(target) in _NUMERIC_TARGETS or target in _NUMERIC_TARGETS:
            df_out[target] = pd.to_numeric(df_out[target], errors="coerce")

    # Columns in the upload not consumed by any required feature
    unmatched_columns = [
        c for c in df.columns if _col_norm(c) not in consumed
    ]

    n_total = len(required_features)
    coverage_ratio = round(len(matched_columns) / n_total, 4) if n_total else 0.0

    report: dict = {
        "matched_columns": matched_columns,
        "missing_columns": missing_columns,
        "unmatched_columns": unmatched_columns,
        "coverage_ratio": coverage_ratio,
    }
    return df_out, report


# ── Canonical Telco feature schema ────────────────────────────────────────────
# target_column → (dtype, [lowercase aliases])
#
# dtype    "num" | "cat"
# aliases  normalised names that plausibly map to this feature in foreign CSVs
_SCHEMA: dict[str, tuple[str, list[str]]] = {
    "gender": ("cat", [
        "sex", "customer_gender", "gender_code",
    ]),
    "SeniorCitizen": ("num", [
        "senior", "is_senior", "senior_citizen", "elderly", "is_elderly",
    ]),
    "Partner": ("cat", [
        "married", "has_partner", "spouse", "partner_yn", "is_married",
    ]),
    "Dependents": ("cat", [
        "has_dependents", "children", "has_children", "dependents_yn",
        "num_dependents",
    ]),
    "tenure": ("num", [
        "months", "tenure_months", "months_active", "months_with_company",
        "customer_age_months", "age_months", "subscription_months",
        "tenure_in_months", "months_enrolled",
    ]),
    "PhoneService": ("cat", [
        "phone", "has_phone", "voice_service", "phone_service_yn",
    ]),
    "MultipleLines": ("cat", [
        "multiple_lines", "num_lines", "extra_lines", "additional_lines",
    ]),
    "InternetService": ("cat", [
        "internet", "internet_type", "broadband", "internet_plan",
        "connectivity",
    ]),
    "OnlineSecurity": ("cat", [
        "security", "online_security", "cyber_security", "web_security",
    ]),
    "OnlineBackup": ("cat", [
        "backup", "online_backup", "data_backup", "cloud_backup",
    ]),
    "DeviceProtection": ("cat", [
        "device_protection", "protection", "device_cover",
        "hardware_protection",
    ]),
    "TechSupport": ("cat", [
        "tech_support", "support", "technical_support", "helpdesk",
    ]),
    "StreamingTV": ("cat", [
        "streaming_tv", "tv", "cable_tv", "live_tv",
    ]),
    "StreamingMovies": ("cat", [
        "streaming_movies", "movies", "video_streaming", "vod",
    ]),
    "Contract": ("cat", [
        "contract_type", "plan_type", "subscription_type", "plan",
        "term", "contract_term", "billing_cycle",
    ]),
    "PaperlessBilling": ("cat", [
        "paperless", "paperless_billing", "e_billing", "ebilling",
        "digital_billing", "electronic_billing",
    ]),
    "PaymentMethod": ("cat", [
        "payment", "payment_type", "pay_method", "billing_method",
        "payment_mode",
    ]),
    "MonthlyCharges": ("num", [
        "monthly_charge", "monthly_fee", "monthly_revenue", "mrr",
        "monthly_spend", "monthly", "recurring_revenue", "monthly_amount",
        "monthly_billing",
    ]),
    "TotalCharges": ("num", [
        "total_spend", "total_revenue", "lifetime_spend", "total_charge",
        "ltv", "total", "total_amount", "lifetime_value", "total_billing",
        "cumulative_charges",
    ]),
}

# Ordered list of target column names (preserves training order for clarity)
TELCO_COLUMNS: list[str] = list(_SCHEMA.keys())

assert TELCO_COLUMNS == [
    "gender", "SeniorCitizen", "Partner", "Dependents", "tenure",
    "PhoneService", "MultipleLines", "InternetService", "OnlineSecurity",
    "OnlineBackup", "DeviceProtection", "TechSupport", "StreamingTV",
    "StreamingMovies", "Contract", "PaperlessBilling", "PaymentMethod",
    "MonthlyCharges", "TotalCharges",
], "TELCO_COLUMNS must match the trained model's feature_columns — check _SCHEMA key order."

# Predictions become statistically meaningless below this threshold because
# the sklearn imputers fill every missing column with the same training constant,
# collapsing ~(1 - coverage) of the 45-dim transformed feature space to zero variance.
# At 40 % coverage (8/19 features), empirical std of transformed features stays above
# a useful signal level. Below it, all rows look nearly identical to the model.
MIN_COVERAGE_PCT: float = 40.0


def normalize_column_name(col: str) -> str:
    """Public column-name normaliser used for matching input columns to schema targets.

    Converts any naming convention to a stable snake_case key:
      - Strips leading BOM / non-word characters
      - Splits CamelCase on lowercase→uppercase transitions
      - Lowercases and collapses runs of non-alphanumeric chars to ``_``

    Examples
    --------
    >>> normalize_column_name("SeniorCitizen")
    'senior_citizen'
    >>> normalize_column_name("Senior_Citizen")
    'senior_citizen'
    >>> normalize_column_name("senior citizen")
    'senior_citizen'
    >>> normalize_column_name("MonthlyCharges")
    'monthly_charges'
    >>> normalize_column_name("totalcharges")
    'totalcharges'
    """
    return _col_norm(col)


def _normalise(name: str) -> str:
    """Lowercase + collapse non-alphanumeric runs to underscores."""
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def map_to_telco_schema(df: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Map *any* uploaded DataFrame to the 19-column Telco feature schema.

    Strategy (applied per target column, first match wins):
      1. Exact match    — normalised name equals normalised target name
      2. Alias match    — normalised name matches a known synonym
      3. NaN default    — column absent; sklearn imputer handles at predict time

    Parameters
    ----------
    df : DataFrame after clean_features() has already run (BOM stripped,
         customerID dropped, TotalCharges coerced to numeric).

    Returns
    -------
    df_mapped : DataFrame indexed identically to df, with exactly TELCO_COLUMNS.
    report    : mapping diagnostic dict.
    """
    # Build normalised-name → original-name lookup from uploaded columns
    uploaded_norm: dict[str, str] = {_normalise(c): c for c in df.columns}

    exact_matches: list[str] = []
    alias_matches: list[tuple[str, str]] = []
    defaulted: list[str] = []

    out = pd.DataFrame(index=df.index)

    for target, (dtype, aliases) in _SCHEMA.items():
        target_norm = _normalise(target)

        # 1. Exact match (case-insensitive)
        if target_norm in uploaded_norm:
            out[target] = df[uploaded_norm[target_norm]].copy()
            exact_matches.append(target)
            continue

        # 2. Alias match
        matched_src: str | None = None
        for alias in aliases:
            alias_norm = _normalise(alias)
            if alias_norm in uploaded_norm:
                matched_src = uploaded_norm[alias_norm]
                break

        if matched_src is not None:
            out[target] = df[matched_src].copy()
            alias_matches.append((target, matched_src))
            continue

        # 3. No match — fill with NaN; imputers resolve at predict time.
        # Use np.nan for both dtypes — pd.NA breaks sklearn's X != X check.
        out[target] = np.nan

        defaulted.append(target)

    # Ensure numeric columns are actually numeric (guards against string bleed)
    for target, (dtype, _) in _SCHEMA.items():
        if dtype == "num":
            out[target] = pd.to_numeric(out[target], errors="coerce")

    total = len(_SCHEMA)
    matched = len(exact_matches) + len(alias_matches)
    coverage = round(100.0 * matched / total, 1)

    report: dict = {
        "exact_matches": exact_matches,
        "alias_matches": alias_matches,
        "defaulted": defaulted,
        "coverage_pct": coverage,
    }
    return out, report


def align_schema(df: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Align any uploaded DataFrame to the 19-column Telco model schema.

    Wraps ``map_to_telco_schema`` with a low-coverage warning when fewer than
    50 % of columns could be matched.  The model still runs — low coverage
    means many features will be imputed from training statistics, which is
    valid but produces less personalised predictions.

    Call this AFTER ``clean_features()`` has already run (BOM stripped,
    customerID dropped, TotalCharges coerced to numeric).

    Parameters
    ----------
    df : Cleaned uploaded DataFrame (output of ``clean_features()``).

    Returns
    -------
    df_aligned : DataFrame with exactly ``TELCO_COLUMNS`` in training order.
    report     : Mapping diagnostic dict:
        exact_matches        list[str]          — target names matched by exact norm
        alias_matches        list[tuple[str,str]]— (target, source) alias hits
        defaulted            list[str]           — targets filled with NaN
        coverage_pct         float               — 0–100 matched fraction
        was_auto_corrected   bool                — True when any alias/default used
        low_coverage_warning str | None          — warning message when < 50 %
    """
    df_aligned, report = map_to_telco_schema(df)

    was_auto_corrected = bool(report["alias_matches"] or report["defaulted"])
    report["was_auto_corrected"] = was_auto_corrected

    if report["coverage_pct"] < MIN_COVERAGE_PCT:
        report["low_coverage_warning"] = (
            f"Only {report['coverage_pct']}% of model features were matched from "
            f"the uploaded file ({len(report['defaulted'])} column(s) will be imputed "
            "from training-set statistics). Predictions may be less personalised."
        )
    else:
        report["low_coverage_warning"] = None

    return df_aligned, report
