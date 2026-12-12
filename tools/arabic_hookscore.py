#!/usr/bin/env python3
"""Lightweight heuristic scorer for Arabic short-video hooks.

Usage:
  python tools/arabic_hookscore.py --hook "لن تصدق ماذا حدث..."
  python tools/arabic_hookscore.py hooks.txt
  python tools/arabic_hookscore.py --json hooks.txt

This is a writing checklist, not a predictor of views or retention.
No network access and no third-party dependencies.
"""
import argparse
import json
import re
import sys
from pathlib import Path

ARABIC = re.compile(r"[\u0600-\u06FF]+")
NUMBER = re.compile(r"\d+|[٠-٩]+")
DIRECT = ("أنت", "أنتِ", "أنتَ", "لك", "لكِ", "حياتك", "وقتك", "مالك", "قناتك")
STAKE = ("تخسر", "خسرت", "تضيّع", "تضيع", "خطر", "مشكلة", "خطأ", "فشل", "فاتك", "قبل", "توقف")
CURIOSITY = ("لماذا", "كيف", "ماذا", "ما الذي", "السر", "السبب", "لكن", "حتى", "مستحيل", "اكتشف")
VAGUE = ("رهيب", "مذهل", "أسطوري", "خرافي", "الأفضل", "ساحر", "عبقري")
FILLER = ("مرحبا", "أهلا", "اليوم", "في هذا الفيديو", "لا تنسوا الاشتراك", "كيف الحال")

def words(text):
    return ARABIC.findall(text)

def score_hook(text):
    clean = text.strip()
    tokens = words(clean)
    count = len(tokens)
    specificity = min(100, 35 + 25 * len(NUMBER.findall(clean)))
    specificity -= min(35, sum(clean.count(x) for x in VAGUE) * 12)
    specificity = max(0, specificity)

    address = 28 + min(3, sum(clean.count(x) for x in DIRECT)) * 20
    if any(clean.startswith(x) for x in DIRECT):
        address += 12
    address = min(100, address)

    stakes = min(100, 25 + min(3, sum(clean.count(x) for x in STAKE)) * 24)
    curiosity = min(100, 25 + min(3, sum(clean.count(x) for x in CURIOSITY)) * 18
                    + (15 if clean.endswith("؟") or clean.endswith("?") else 0))

    brevity = 100 if 7 <= count <= 20 else (
        max(25, 100 - (7-count)*10) if count < 7 else max(10, 100-(count-20)*6)
    )
    filler_penalty = min(25, sum(clean.count(x) for x in FILLER) * 8)
    brevity = max(0, brevity - filler_penalty)

    parts = {
        "التحديد": round(specificity),
        "مخاطبة المشاهد": round(address),
        "المخاطر أو الفائدة": round(stakes),
        "الفضول": round(curiosity),
        "الإيجاز": round(brevity),
    }
    values = list(parts.values())
    total = round(0.6 * (sum(values) / len(values)) + 0.4 * min(values))
    weakest = min(parts, key=parts.get)
    fixes = {
        "التحديد": "أضف رقمًا أو اسمًا أو نتيجة ملموسة إذا كانت صحيحة.",
        "مخاطبة المشاهد": "وضّح ما علاقة الموضوع بالمشاهد.",
        "المخاطر أو الفائدة": "بيّن ما الذي سيكسبه المشاهد أو ما المشكلة التي سيتجنبها.",
        "الفضول": "اترك سؤالًا أو فجوة معلوماتية من دون خداع أو مبالغة.",
        "الإيجاز": "احذف الترحيب والحشو وابدأ مباشرة.",
    }
    return {
        "hook": clean,
        "score": total,
        "label": "قوي مبدئيًا" if total >= 72 else "يحتاج تحسينًا" if total >= 55 else "ضعيف مبدئيًا",
        "dimensions": parts,
        "weakest_dimension": weakest,
        "suggestion": fixes[weakest],
        "note": "تقييم تحريري تقريبي، وليس تنبؤًا بالمشاهدات أو الاحتفاظ.",
    }

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hook", help="جملة افتتاحية واحدة")
    parser.add_argument("--json", action="store_true", help="إخراج JSON")
    parser.add_argument("file", nargs="?", help="ملف نصي: كل سطر خطاف مستقل")
    args = parser.parse_args()

    if args.hook is not None:
        hooks = [args.hook]
    elif args.file:
        hooks = [line.strip() for line in Path(args.file).read_text(encoding="utf-8-sig").splitlines() if line.strip()]
    else:
        parser.error("أدخل --hook أو مسار ملف نصي")

    results = sorted((score_hook(h) for h in hooks), key=lambda item: item["score"], reverse=True)
    if args.json:
        print(json.dumps(results, ensure_ascii=False, indent=2))
        return
    for item in results:
        print(f"\n{item['score']}/100 — {item['label']}")
        print(item["hook"])
        for name, value in item["dimensions"].items():
            print(f"  {name}: {value}")
        print(f"أضعف جانب: {item['weakest_dimension']}")
        print(f"اقتراح: {item['suggestion']}")
        print(item["note"])

if __name__ == "__main__":
    main()
