"""
Merchant Credit Copilot - synthetic data generator (Sprint 1, FT26 Group A04)

Creates synthetic data only. No real merchant, Paytm or lender data is used.
Calibration follows report Section 6.1:
  1. 300 merchants across kirana, pharmacy and wholesale (survey segments)
  2. Average monthly sales drawn from a right-skewed (log-normal) distribution,
     mean near Rs 1.5 lakh (Paytm Q1 FY27 merchant GMV / device merchants),
     so the typical (median) merchant sits below the Rs 1 lakh UPI MDR threshold
  3. Daily sales follow a weekly cycle, an Oct-Nov festival uplift and a small
     share of zero-sales days (closures)
  4. A repayment outcome where falling or unstable sales raise default risk,
     with the overall default rate set close to 7.2% (SIDBI-TransUnion CIBIL
     MSME Pulse, July 2026)

Window: 52 weeks, Monday 1 Dec 2025 to Sunday 29 Nov 2026.
Outputs (in ./output): merchants.csv, weekly_sales.csv, lenders.csv,
calibration_report.txt

Run:  python generate_data.py          (needs numpy and pandas)
Same seed -> same data every run.
"""

from pathlib import Path

import numpy as np
import pandas as pd

SEED = 26
N_MERCHANTS = 300
START = pd.Timestamp("2025-12-01")  # a Monday
N_WEEKS = 52
TARGET_MEAN_MONTHLY = 150_000      # Rs, report Section 2.4 estimate
TARGET_MEDIAN_MONTHLY = 85_000     # below the Rs 1 lakh UPI threshold
TARGET_DEFAULT_RATE = 0.072        # 7.2%
DIWALI_2026 = pd.Timestamp("2026-11-08")

OUT = Path(__file__).parent / "output"
rng = np.random.default_rng(SEED)

SEGMENTS = {
    # share of merchants, sales multiplier, average ticket (Rs), repeat-customer factor
    "kirana":    dict(share=0.50, mult=0.70, ticket=180,   repeat=(0.30, 0.55)),
    "pharmacy":  dict(share=0.30, mult=1.00, ticket=350,   repeat=(0.40, 0.65)),
    "wholesale": dict(share=0.20, mult=2.20, ticket=2_500, repeat=(0.55, 0.80)),
}
# relative sales by weekday, Monday..Sunday
WEEKDAY_SHAPE = {
    "kirana":    [0.90, 0.88, 0.90, 0.95, 1.05, 1.20, 1.12],
    "pharmacy":  [1.05, 1.00, 1.00, 1.00, 1.02, 1.03, 0.90],
    "wholesale": [1.15, 1.10, 1.05, 1.05, 1.10, 1.00, 0.55],
}
AREAS = ["Andheri", "Dadar", "Ghatkopar", "Thane", "Borivali", "Kurla",
         "Navi Mumbai", "Malad", "Chembur", "Bandra"]


def make_merchants() -> pd.DataFrame:
    seg_names = list(SEGMENTS)
    seg = rng.choice(seg_names, size=N_MERCHANTS,
                     p=[SEGMENTS[s]["share"] for s in seg_names])

    # log-normal base: median and mean fixed by the targets
    sigma = np.sqrt(2 * np.log(TARGET_MEAN_MONTHLY / TARGET_MEDIAN_MONTHLY))
    base = rng.lognormal(np.log(TARGET_MEDIAN_MONTHLY), sigma, N_MERCHANTS)
    mult = np.array([SEGMENTS[s]["mult"] for s in seg])
    monthly = base * mult
    # rescale so the overall mean hits the target exactly
    monthly *= TARGET_MEAN_MONTHLY / monthly.mean()

    # thin-file merchants: about 15% joined 3-5 months before the window ends
    months_of_data = np.where(rng.random(N_MERCHANTS) < 0.15,
                              rng.integers(3, 6, N_MERCHANTS), 12)

    df = pd.DataFrame({
        "merchant_id": [f"M{i:04d}" for i in range(1, N_MERCHANTS + 1)],
        "segment": seg,
        "area": rng.choice(AREAS, N_MERCHANTS),
        "years_trading": np.clip(rng.gamma(2.2, 3.0, N_MERCHANTS).round().astype(int), 1, 30),
        "women_led": rng.random(N_MERCHANTS) < 0.22,
        "months_of_data": months_of_data,
        "base_monthly_sales": monthly,
        # merchant-level behaviour that drives sales shape and risk
        "annual_growth": rng.normal(0.08, 0.22, N_MERCHANTS),
        "volatility": rng.uniform(0.08, 0.45, N_MERCHANTS),
        "closure_prob": rng.uniform(0.01, 0.08, N_MERCHANTS),
        "festival_uplift": rng.uniform(0.10, 0.45, N_MERCHANTS),
        "repeat_factor": [rng.uniform(*SEGMENTS[s]["repeat"]) for s in seg],
    })
    # about 8% of merchants had a 1-3 week shutdown (illness, repairs, flood)
    df["shutdown_weeks"] = np.where(rng.random(N_MERCHANTS) < 0.08,
                                    rng.integers(1, 4, N_MERCHANTS), 0)
    return df


def make_daily(m: pd.Series) -> pd.DataFrame:
    days = pd.date_range(START, periods=N_WEEKS * 7, freq="D")
    t = np.arange(len(days)) / 365
    daily_base = m.base_monthly_sales * 12 / 365

    weekday = np.array(WEEKDAY_SHAPE[m.segment])[days.dayofweek]
    trend = (1 + m.annual_growth) ** t
    # festival: smooth bump peaking at Diwali, about +/- 3 weeks wide
    dist = (days - DIWALI_2026).days.values
    festival = 1 + m.festival_uplift * np.exp(-(dist / 14.0) ** 2)
    noise = rng.lognormal(-0.5 * m.volatility ** 2, m.volatility, len(days))
    sales = daily_base * weekday * trend * festival * noise

    open_day = rng.random(len(days)) > m.closure_prob
    if m.shutdown_weeks:
        s = rng.integers(0, len(days) - 7 * m.shutdown_weeks)
        open_day[s:s + 7 * m.shutdown_weeks] = False
    # thin-file: no data before the merchant joined
    first_day = len(days) - int(m.months_of_data * 30.4)
    active = np.arange(len(days)) >= max(first_day, 0)

    sales = np.where(open_day & active, sales, 0.0)
    txns = np.where(sales > 0, rng.poisson(np.maximum(sales / SEGMENTS[m.segment]["ticket"], 1)), 0)
    return pd.DataFrame({"date": days, "sales": sales, "txns": txns,
                         "open": open_day, "active": active})


def to_weekly(m: pd.Series, d: pd.DataFrame) -> pd.DataFrame:
    d = d[d.active].copy()
    d["week_start"] = d.date - pd.to_timedelta(d.date.dt.dayofweek, unit="D")
    w = d.groupby("week_start").agg(sales_inr=("sales", "sum"),
                                    txn_count=("txns", "sum"),
                                    zero_sale_days=("open", lambda x: int((~x).sum())))
    w = w.reset_index()
    w["unique_payers"] = np.round(w.txn_count * m.repeat_factor).astype(int)
    w["sales_inr"] = w.sales_inr.round().astype(int)
    w.insert(0, "merchant_id", m.merchant_id)
    return w


def risk_signal(w: pd.DataFrame) -> dict:
    """Features that the default rule (and later the scorecard) uses."""
    s = w.sales_inr.values.astype(float)
    n = len(s)
    half = max(n // 2, 1)
    first, last = s[:half].mean(), s[half:].mean()
    growth = (last - first) / first if first > 0 else -1.0
    cv = s.std() / s.mean() if s.mean() > 0 else 3.0
    zero_share = w.zero_sale_days.sum() / (n * 7)
    return dict(growth=growth, cv=cv, zero_share=zero_share)


def assign_default(merchants: pd.DataFrame) -> pd.Series:
    """Logistic rule: falling or unstable sales and many closed days raise risk.
    The intercept is solved so the expected default rate equals the target."""
    def std(x):  # put each signal on the same scale (standard deviations)
        return (x - x.mean()) / x.std()
    z = (-1.1 * std(merchants.growth.clip(-1, 1))
         + 0.9 * std(merchants.cv.clip(0, 2))
         + 0.9 * std(merchants.zero_share)
         - 0.4 * std(merchants.years_trading.clip(0, 20)))
    lo, hi = -20.0, 20.0
    for _ in range(100):                     # bisection on the intercept
        b = (lo + hi) / 2
        p = 1 / (1 + np.exp(-(b + z)))
        lo, hi = (b, hi) if p.mean() < TARGET_DEFAULT_RATE else (lo, b)
    p = 1 / (1 + np.exp(-(b + z)))
    # draw outcomes, then fix the count so the realised rate equals the target
    # (keeps the riskiest merchants most likely to be the defaulters)
    k = round(TARGET_DEFAULT_RATE * len(p))
    keys = rng.random(len(p)) ** (1 / p.values)      # weighted sampling without replacement
    defaulted = np.zeros(len(p), dtype=bool)
    defaulted[np.argsort(-keys)[:k]] = True
    return pd.Series(defaulted, index=merchants.index), p


def make_lenders() -> pd.DataFrame:
    # Fictional lenders. Terms are illustrative, not real offers.
    # Compliance reviewer to check field list against RBI Digital Lending Directions, 2025.
    return pd.DataFrame([
        dict(lender_id="L1", display_name="Lender A (bank)", min_band="A",
             max_amount_inr=1_000_000, apr_pct=17.5, tenure_days=365,
             processing_fee_pct=1.0, penal_charge="2% p.a. on overdue instalment",
             cooling_off_days=3, grievance_contact="grievance@lender-a.example"),
        dict(lender_id="L2", display_name="Lender B (NBFC)", min_band="B",
             max_amount_inr=500_000, apr_pct=22.0, tenure_days=270,
             processing_fee_pct=1.5, penal_charge="Rs 20 per missed daily instalment",
             cooling_off_days=3, grievance_contact="grievance@lender-b.example"),
        dict(lender_id="L3", display_name="Lender C (NBFC)", min_band="B",
             max_amount_inr=300_000, apr_pct=24.5, tenure_days=180,
             processing_fee_pct=2.0, penal_charge="Rs 25 per missed daily instalment",
             cooling_off_days=3, grievance_contact="grievance@lender-c.example"),
        dict(lender_id="L4", display_name="Lender D (NBFC)", min_band="C",
             max_amount_inr=150_000, apr_pct=29.0, tenure_days=120,
             processing_fee_pct=2.5, penal_charge="Rs 30 per missed daily instalment",
             cooling_off_days=3, grievance_contact="grievance@lender-d.example"),
    ])


def main() -> None:
    OUT.mkdir(exist_ok=True)
    merchants = make_merchants()

    weekly_frames, signals = [], []
    for _, m in merchants.iterrows():
        w = to_weekly(m, make_daily(m))
        weekly_frames.append(w)
        signals.append(risk_signal(w))
    weekly = pd.concat(weekly_frames, ignore_index=True)
    merchants = pd.concat([merchants, pd.DataFrame(signals)], axis=1)

    merchants["defaulted"], merchants["default_prob"] = assign_default(merchants)

    # observed average monthly sales (what the app shows), from active weeks
    obs = weekly.groupby("merchant_id").sales_inr.mean() * 52 / 12
    merchants["avg_monthly_sales_inr"] = merchants.merchant_id.map(obs).round().astype(int)

    cols = ["merchant_id", "segment", "area", "years_trading", "women_led",
            "months_of_data", "avg_monthly_sales_inr", "defaulted"]
    merchants[cols].to_csv(OUT / "merchants.csv", index=False)
    weekly["week_start"] = weekly.week_start.dt.date
    weekly[["merchant_id", "week_start", "sales_inr", "txn_count",
            "unique_payers", "zero_sale_days"]].to_csv(OUT / "weekly_sales.csv", index=False)
    make_lenders().to_csv(OUT / "lenders.csv", index=False)

    # calibration report
    s = merchants.avg_monthly_sales_inr
    lines = [
        "Merchant Credit Copilot - calibration report (synthetic data)",
        f"Seed: {SEED}",
        f"Merchants: {len(merchants)}  |  weekly rows: {len(weekly)}",
        "Segments: " + ", ".join(f"{k} {v}" for k, v in merchants.segment.value_counts().items()),
        f"Women-led: {merchants.women_led.mean():.1%}",
        f"Thin-file (<6 months of data): {(merchants.months_of_data < 6).mean():.1%}",
        f"Mean monthly sales:   Rs {s.mean():,.0f}   (target about Rs {TARGET_MEAN_MONTHLY:,})",
        f"Median monthly sales: Rs {s.median():,.0f}   (target below Rs 1,00,000)",
        f"Share below Rs 1 lakh/month: {(s < 100_000).mean():.1%}",
        f"Default rate: {merchants.defaulted.mean():.1%}   (target {TARGET_DEFAULT_RATE:.1%})",
        "",
        "Default rate by sales trend (check: falling > rising)",
        f"  falling sales (growth < 0): {merchants[merchants.growth < 0].defaulted.mean():.1%}",
        f"  rising sales  (growth >= 0): {merchants[merchants.growth >= 0].defaulted.mean():.1%}",
        "Default rate by stability (check: unstable > stable)",
        f"  unstable (CV above median): {merchants[merchants.cv > merchants.cv.median()].defaulted.mean():.1%}",
        f"  stable   (CV at/below median): {merchants[merchants.cv <= merchants.cv.median()].defaulted.mean():.1%}",
        "",
        "Festival check: average weekly sales, Oct-Nov 2026 vs rest of year",
    ]
    wk = weekly.copy()
    wk["week_start"] = pd.to_datetime(wk.week_start)
    fest = wk.week_start.between("2026-10-15", "2026-11-22")
    lines.append(f"  festival weeks: Rs {wk[fest].sales_inr.mean():,.0f}  |  other weeks: Rs {wk[~fest].sales_inr.mean():,.0f}")
    lines.append(f"Zero-sales days share: {weekly.zero_sale_days.sum() / (len(weekly) * 7):.1%}")
    report = "\n".join(lines)
    (OUT / "calibration_report.txt").write_text(report)
    print(report)


if __name__ == "__main__":
    main()
