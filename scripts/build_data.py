#!/usr/bin/env python3
"""Build static dashboard data for the 124 Chinese city commercial banks."""
from __future__ import annotations

import glob
import hashlib
import json
import os
import re
from collections import Counter, defaultdict
from datetime import date, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.environ.get("CBI_SOURCE", "/Users/mac13/workspace/city-bank-intel")
OUT = os.path.join(ROOT, "frontend", "data")
AS_OF = date.today().isoformat()

REGION = {
    "北京市": "华北", "天津市": "华北", "河北省": "华北", "山西省": "华北", "内蒙古自治区": "华北",
    "辽宁省": "东北", "吉林省": "东北", "黑龙江省": "东北",
    "上海市": "华东", "江苏省": "华东", "浙江省": "华东", "安徽省": "华东",
    "福建省": "华东", "江西省": "华东", "山东省": "华东",
    "河南省": "华中", "湖北省": "华中", "湖南省": "华中",
    "广东省": "华南", "广西壮族自治区": "华南", "海南省": "华南",
    "重庆市": "西南", "四川省": "西南", "贵州省": "西南", "云南省": "西南", "西藏自治区": "西南",
    "陕西省": "西北", "甘肃省": "西北", "青海省": "西北", "宁夏回族自治区": "西北", "新疆维吾尔自治区": "西北",
}
REGION_ORDER = ["华北", "东北", "华东", "华中", "华南", "西南", "西北"]

TECH_SPEND_2025 = {
    "宁波银行": 68.7, "北京银行": 31.25, "上海银行": 26.59, "杭州银行": 15.67,
    "长沙银行": 8.43, "重庆银行": 6.48, "青岛银行": 5.8, "贵阳银行": 3.36, "兰州银行": 3.23,
}
TECH_SPEND_SOURCE = "2025年报/ESG披露（行业统计，联索科技）"
PROVINCE_OVERRIDE = {"莱商银行": ("山东省", "济南市")}

CATEGORY_LABEL = {
    "policy": "政策", "compliance": "合规", "financial": "财报",
    "it": "IT投入", "recruit": "招聘", "tender": "标书", "case": "案例",
}


def load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def year_of(value):
    if not value:
        return None
    text = str(value)
    return text[:4] if text[:4].isdigit() else None


def weighted_avg(rows, key, weight):
    num = sum((r.get(key) or 0) * (r.get(weight) or 0) for r in rows if r.get(key) is not None)
    den = sum((r.get(weight) or 0) for r in rows if r.get(key) is not None)
    return round(num / den, 2) if den else None


def pct_change(new, old):
    if new is None or not old:
        return None
    return round((new - old) / old * 100, 2)


def main():
    os.makedirs(OUT, exist_ok=True)

    banks = []
    for path in glob.glob(os.path.join(SRC, "frontend/data/banks/*/*.json")):
        row = load(path)
        if row.get("group") == "city":
            banks.append(row)
    banks.sort(key=lambda r: -(r.get("asset") or 0))

    penalties = load(os.path.join(SRC, "data/penalties/by_bank.json"))
    news = load(os.path.join(SRC, "data/news/by_bank.json"))
    focus = load(os.path.join(SRC, "data/enrichment/focus.json"))
    tenders = load(os.path.join(SRC, "data/tenders/by_bank.json"))
    intel_seed = load(os.path.join(ROOT, "scripts/intel_seed.json"))

    tender_banks = tenders.get("banks") or {}
    as_of = max(AS_OF, tenders.get("as_of") or "")

    by_name = {}
    by_id = {}
    for bank in banks:
        by_name[bank["short_name"]] = bank
        by_name.setdefault(bank["name"], bank)
        by_id[bank["id"]] = bank

    # Latest public IT tender notices become tender intel items.
    tender_intel = []
    seen_tenders = set()
    for bank_id, payload in tender_banks.items():
        bank = by_id.get(bank_id)
        if not bank:
            continue
        for item in payload.get("items") or []:
            item_date = item.get("date") or ""
            url = item.get("url")
            if item_date < "2026-09-01" or not url or url in seen_tenders:
                continue
            seen_tenders.add(url)
            amount = item.get("amount_wan")
            stage = item.get("stage") or "招投标"
            kind = item.get("category") or "IT"
            amount_text = f"金额约 {amount:g} 万元" if isinstance(amount, (int, float)) else "金额未披露"
            tender_intel.append({
                "id": "tender-" + hashlib.md5(url.encode("utf-8")).hexdigest()[:10],
                "date": item_date,
                "category": "tender",
                "title": item.get("title") or f"{bank['short_name']} {kind} 项目公告",
                "summary": f"{bank['short_name']}公开{stage}记录：{kind}，{amount_text}。",
                "bank": bank["short_name"],
                "source": item.get("source_domain") or "公开招投标公告",
                "url": url,
                "tags": [stage, kind],
                "importance": 3 if isinstance(amount, (int, float)) and amount >= 1000 else 2,
                "tender_amount_wan": amount,
                "tender_stage": stage,
            })

    # Resolve intel items to banks and regions.
    intel = []
    unmatched = set()
    for item in intel_seed["items"] + tender_intel:
        entry = dict(item)
        entry["category_label"] = CATEGORY_LABEL[item["category"]]
        bank = by_name.get(item.get("bank")) if item.get("bank") else None
        if item.get("bank") and not bank:
            # Fallback: allow fuzzy contains matching.
            for candidate in banks:
                if item["bank"] in candidate["name"] or item["bank"] in candidate["short_name"]:
                    bank = candidate
                    break
            if not bank:
                unmatched.add(item["bank"])
        if bank:
            province = PROVINCE_OVERRIDE.get(bank["short_name"], (bank["province"], None))[0]
            entry["bank_id"] = bank["id"]
            entry["bank_name"] = bank["short_name"]
            entry["province"] = province
            entry["region"] = REGION.get(province, "其他")
        else:
            entry["bank_id"] = None
            entry["bank_name"] = None
            entry.setdefault("region", "全国")
            entry.setdefault("province", "全国")
        intel.append(entry)
    intel.sort(key=lambda x: (x["date"], x["importance"]), reverse=True)

    intel_by_bank = defaultdict(list)
    for item in intel:
        if item.get("bank_id"):
            intel_by_bank[item["bank_id"]].append(item)

    enriched = []
    for idx, bank in enumerate(banks, start=1):
        province, city = PROVINCE_OVERRIDE.get(bank["short_name"], (bank["province"], bank.get("city")))
        b = {
            "id": bank["id"],
            "name": bank["name"],
            "short_name": bank["short_name"],
            "province": province,
            "city": city,
            "region": REGION.get(province, "其他"),
            "listed": bank.get("listed"),
            "asset": bank.get("asset"),
            "asset_year": year_of(bank.get("asset_year")),
            "revenue": bank.get("revenue"),
            "profit": bank.get("profit"),
            "deposits": bank.get("deposits"),
            "loans": bank.get("loans"),
            "employees": bank.get("employees"),
            "branches": bank.get("branches"),
            "npl_ratio": bank.get("npl_ratio"),
            "capital_adequacy": bank.get("capital_adequacy"),
            "nim": bank.get("nim"),
            "provision_coverage": bank.get("provision_coverage"),
            "loan_deposit_ratio": bank.get("loan_deposit_ratio"),
            "asset_tier": bank.get("asset_tier"),
            "business_tags": bank.get("business_tags") or [],
            "website": bank.get("website"),
            "digital_tier": bank.get("digital_tier"),
            "tech_spend_2025": TECH_SPEND_2025.get(bank["short_name"]),
            "tech_spend_source": TECH_SPEND_SOURCE if bank["short_name"] in TECH_SPEND_2025 else None,
            "completeness": bank.get("completeness"),
            "rank_asset": idx,
        }
        pens = penalties.get(bank["id"], [])
        pens = sorted(pens, key=lambda p: p.get("date") or "", reverse=True)
        b["penalty_count"] = len(pens)
        b["penalty_2026_count"] = sum(1 for p in pens if str(p.get("date", "")).startswith("2026"))
        amounts = [p.get("amount_wan") for p in pens if isinstance(p.get("amount_wan"), (int, float))]
        b["penalty_amount"] = round(sum(amounts), 2) if amounts else None
        b["recent_penalties"] = [
            {
                "date": p.get("date"), "agency": p.get("agency"), "violation": p.get("violation"),
                "penalty": p.get("penalty"), "amount_wan": p.get("amount_wan"), "url": p.get("url"),
            }
            for p in pens[:4]
        ]
        news_items = sorted(news.get(bank["id"], []), key=lambda x: x.get("published") or "", reverse=True)
        b["news"] = [
            {"title": n.get("title"), "published": n.get("published"), "url": n.get("url"), "summary": n.get("summary")}
            for n in news_items[:3]
        ]
        focus_items = (focus.get(bank["id"]) or {}).get("focus") or []
        b["focus"] = [
            {"tag": f.get("tag"), "quote": f.get("quote"), "url": f.get("url"), "title": f.get("title")}
            for f in focus_items[:3]
        ]
        tender_items = sorted(
            (tender_banks.get(bank["id"]) or {}).get("items") or [],
            key=lambda t: t.get("date") or "", reverse=True,
        )
        tender_amounts = [t.get("amount_wan") for t in tender_items if isinstance(t.get("amount_wan"), (int, float))]
        b["tender_count"] = len(tender_items)
        b["tender_amount_wan"] = round(sum(tender_amounts), 2) if tender_amounts else None
        b["tender_latest_date"] = tender_items[0].get("date") if tender_items else None
        b["recent_tenders"] = [
            {
                "title": t.get("title"), "date": t.get("date"), "category": t.get("category"),
                "stage": t.get("stage"), "amount_wan": t.get("amount_wan"), "url": t.get("url"),
            }
            for t in tender_items[:3]
        ]
        profile = bank.get("site_profile") or {}
        b["recent_moves"] = (profile.get("recent_moves") or [])[:6]
        b["site_summary"] = profile.get("features")
        bank_intel = intel_by_bank.get(bank["id"], [])
        b["intel_count"] = len(bank_intel)
        b["intel_categories"] = sorted({i["category"] for i in bank_intel})
        b["latest_intel_date"] = bank_intel[0]["date"] if bank_intel else None
        b["intel_items"] = [
            {"id": i["id"], "date": i["date"], "category": i["category"], "title": i["title"],
             "summary": i["summary"], "url": i["url"], "source": i["source"], "tags": i["tags"]}
            for i in bank_intel[:4]
        ]
        enriched.append(b)

    def aggregate(rows):
        with_asset = [r for r in rows if r["asset"] is not None]
        return {
            "bank_count": len(rows),
            "asset_total": round(sum(r["asset"] or 0 for r in rows), 2),
            "revenue_total": round(sum(r["revenue"] or 0 for r in rows), 2),
            "profit_total": round(sum(r["profit"] or 0 for r in rows), 2),
            "deposits_total": round(sum(r["deposits"] or 0 for r in rows), 2),
            "loans_total": round(sum(r["loans"] or 0 for r in rows), 2),
            "npl_weighted": weighted_avg(rows, "npl_ratio", "loans"),
            "capital_weighted": weighted_avg(rows, "capital_adequacy", "asset"),
            "tech_spend_total": round(sum(r["tech_spend_2025"] or 0 for r in rows), 2),
            "tech_disclosed": sum(1 for r in rows if r["tech_spend_2025"] is not None),
            "penalty_count": sum(r["penalty_count"] for r in rows),
            "penalty_2026_count": sum(r["penalty_2026_count"] for r in rows),
            "tender_count": sum(r["tender_count"] for r in rows),
            "tender_amount_wan": round(sum(r["tender_amount_wan"] or 0 for r in rows), 2),
            "intel_count": sum(r["intel_count"] for r in rows),
            "listed_count": sum(1 for r in rows if r["listed"]),
            "with_asset": len(with_asset),
            "with_financial": sum(1 for r in rows if r["asset"] is not None and r["revenue"] is not None),
            "with_risk": sum(1 for r in rows if r["npl_ratio"] is not None),
        }

    regions = []
    for name in REGION_ORDER:
        rows = [r for r in enriched if r["region"] == name]
        if not rows:
            continue
        stats = aggregate(rows)
        stats["name"] = name
        stats["top_banks"] = [r["short_name"] for r in sorted(rows, key=lambda x: -(x["asset"] or 0))[:5]]
        regions.append(stats)

    provinces = []
    for province in sorted({r["province"] for r in enriched}):
        rows = [r for r in enriched if r["province"] == province]
        stats = aggregate(rows)
        stats["name"] = province
        stats["short_name"] = province.replace("省", "").replace("市", "").replace("自治区", "").replace("维吾尔", "").replace("壮族", "").replace("回族", "").replace("内蒙古", "内蒙古")
        stats["region"] = REGION.get(province, "其他")
        stats["top_bank"] = max(rows, key=lambda x: x["asset"] or 0)["short_name"] if rows else None
        provinces.append(stats)
    provinces.sort(key=lambda x: -x["asset_total"])

    overall = aggregate(enriched)
    overall.update({
        "as_of": as_of,
        "financial_note": "资产/营收/净利润为各行最近可得年度口径（2023—2025，个别为2021/2026），单位亿元；汇总仅作规模参考。",
        "risk_note": "不良率与资本充足率主要来自2023—2024年公开数据集，部分机构为历史值。",
        "tech_note": "科技投入仅统计9家披露2025年数据的上市城商行，其余未披露，不代表无投入。",
        "penalty_note": "处罚按公开记录匹配至法人，可能未覆盖全部分支机构。",
        "tender_note": "IT 招投标来自公开中标/采购公告检索，仅统计可回溯的公告；金额为披露值，未披露不推算。",
        "intel_note": "情报为公开报道整理，日期与口径以原始来源为准；摘要经编辑，不构成投资建议。",
        "listed_breakdown": dict(Counter(r["listed"] or "未上市" for r in enriched)),
        "asset_tiers": dict(Counter(r["asset_tier"] or "未披露" for r in enriched)),
    })

    category_counts = {c: sum(1 for i in intel if i["category"] == c) for c in CATEGORY_LABEL}
    latest_date = max((i["date"] for i in intel), default=as_of)
    latest_window = (date.fromisoformat(latest_date) - timedelta(days=7)).isoformat()
    recent_items = [i for i in intel if i["date"] >= latest_window]
    overall["intel_total"] = len(intel)
    overall["intel_recent_7d"] = len(recent_items)
    overall["intel_category_counts"] = category_counts
    overall["intel_latest_date"] = latest_date
    overall["intel_regions"] = dict(Counter(i.get("region") or "全国" for i in intel))
    overall["bank_intel_coverage"] = sum(1 for r in enriched if r["intel_count"] > 0)
    overall["tech_signals"] = sum(1 for r in enriched if r["tech_spend_2025"] is not None)
    overall["tender_signals"] = sum(1 for r in enriched if r["tender_count"] > 0)
    overall["tender_items"] = sum(r["tender_count"] for r in enriched)
    overall["tender_with_amount"] = sum(1 for r in enriched if r["tender_amount_wan"] is not None)
    overall["recruit_signals"] = sum(1 for r in enriched if "recruit" in r["intel_categories"])
    overall["case_signals"] = sum(1 for r in enriched if "case" in r["intel_categories"])

    meta = {
        "as_of": as_of,
        "generated_at": date.today().isoformat(),
        "overall": overall,
        "regions": regions,
        "provinces": provinces,
        "categories": [{"key": k, "label": v, "count": category_counts[k]} for k, v in CATEGORY_LABEL.items()],
        "highlights": [
            "17家A股上市城商行三季报营收同比+8.82%、净利+4.48%，资产总额33.41万亿元。",
            "江浙城商行继续扩表，江苏银行成为首家5万亿城商行；京沪机构转向调结构、排风险。",
            "上半年城商行罚单142张、罚没约3.1亿元，数据报送与治理类处罚同比增约130%。",
            "2026H1金融行业大模型中标406个、同比+110%，6月城商行占银行AI项目数量超55%。",
            "监管8号文落地：鼓励大行输出技术与算力，但外包、供应链与高风险场景责任仍由中小银行承担。",
            f"公开 IT 招投标记录 {overall['tender_items']} 条，覆盖 {overall['tender_signals']} 家城商行；{overall['tender_with_amount']} 家披露金额。",
        ],
    }

    with open(os.path.join(OUT, "banks.json"), "w", encoding="utf-8") as fh:
        json.dump(enriched, fh, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(OUT, "intel.json"), "w", encoding="utf-8") as fh:
        json.dump(intel, fh, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, separators=(",", ":"))

    index_path = os.path.join(ROOT, "frontend", "index.html")
    with open(index_path, encoding="utf-8") as fh:
        html = fh.read()
    html = re.sub(r'(<b id="asOfDate">)[^<]*(</b>)', rf'\g<1>{as_of}\g<2>', html)
    with open(index_path, "w", encoding="utf-8") as fh:
        fh.write(html)

    print(f"banks={len(enriched)} regions={len(regions)} provinces={len(provinces)} intel={len(intel)}")
    print("unmatched bank names:", sorted(unmatched) or "none")
    print("intel categories:", category_counts)
    print("top assets:", [(r["short_name"], r["asset"]) for r in enriched[:5]])
    print("intel banks:", sorted({i["bank_name"] for i in intel if i.get("bank_name")}))
    print("coverage:", {k: overall[k] for k in ["with_financial", "with_risk", "tech_signals", "tender_signals", "recruit_signals", "case_signals", "bank_intel_coverage"]})


if __name__ == "__main__":
    main()
