#!/usr/bin/env python3
import argparse
import json
import os
import sys
import hashlib
from collections import Counter

def main():
    parser = argparse.ArgumentParser(description="Analyze Quant-OS fine-tuning training dataset quality.")
    parser.add_argument(
        "--file",
        required=True,
        help="Path to the JSONL training file (e.g. training_data.jsonl)"
    )
    args = parser.parse_args()

    if not os.path.exists(args.file):
        print(f"Error: File '{args.file}' does not exist.")
        sys.exit(1)

    print("=" * 60)
    print(f"QUANT-OS FINE-TUNING DATASET ANALYSIS: {os.path.basename(args.file)}")
    print("=" * 60)

    total_samples = 0
    recommendation_counts = Counter()
    confidences = []
    contexts = []
    parsing_errors = 0
    duplicate_count = 0
    seen_context_hashes = set()

    with open(args.file, "r", encoding="utf-8") as f:
        for line_num, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            
            try:
                data = json.loads(line)
                messages = data.get("messages", [])
                
                # Verify standard fine-tuning shape
                if len(messages) < 3:
                    parsing_errors += 1
                    continue

                user_content = json.loads(messages[1]["content"])
                assistant_content = json.loads(messages[2]["content"])
                
                total_samples += 1
                
                # Recommendation distribution
                rec = assistant_content.get("recommendation", "unknown")
                recommendation_counts[rec] += 1
                
                # Confidence tracking
                conf = assistant_content.get("confidence", 0)
                confidences.append(conf)
                
                # Context duplicate check
                # Serialize the signal input to detect exact duplicates
                sig = user_content.get("signal", {})
                context_str = json.dumps(sig, sort_keys=True)
                ctx_hash = hashlib.sha256(context_str.encode("utf-8")).hexdigest()
                
                if ctx_hash in seen_context_hashes:
                    duplicate_count += 1
                else:
                    seen_context_hashes.add(ctx_hash)

            except Exception as e:
                parsing_errors += 1
                continue

    if total_samples == 0:
        print(f"Error: No valid fine-tuning samples found in {args.file} (Errors: {parsing_errors})")
        sys.exit(1)

    # 1. Output basic counts
    print(f"Total Samples Analyzed : {total_samples}")
    if parsing_errors > 0:
        print(f"Parsing Warnings/Errors: {parsing_errors}")
    print("-" * 60)

    # 2. Recommendation distribution
    print("RECOMMENDATION DISTRIBUTION:")
    for rec, count in recommendation_counts.most_common():
        pct = (count / total_samples) * 100
        bar = "█" * int(pct / 5)
        print(f"  - {rec.upper():<8}: {count:>4} samples ({pct:>5.1f}%)  {bar}")
    print("-" * 60)

    # 3. Quality Check: high-confidence labels
    high_conf_count = sum(1 for c in confidences if c >= 90)
    high_conf_pct = (high_conf_count / total_samples) * 100
    avg_conf = sum(confidences) / len(confidences)
    
    print("QUALITY CHECK:")
    print(f"  - Average Label Confidence: {avg_conf:.1f}%")
    print(f"  - High Confidence (>=90%) : {high_conf_count} samples ({high_conf_pct:.1f}%)")
    print("-" * 60)

    # 4. Potential issues check
    print("POTENTIAL DATASET ISSUES:")
    has_issues = False

    # Check for class imbalance
    for rec, count in recommendation_counts.items():
        pct = (count / total_samples) * 100
        if pct > 60.0:
            print(f"  [⚠️ WARNING] Class Imbalance: '{rec}' represents {pct:.1f}% of the dataset.")
            print("               A highly unbalanced dataset might lead to biased model predictions.")
            has_issues = True

    # Check for duplicates
    if duplicate_count > 0:
        dup_pct = (duplicate_count / total_samples) * 100
        print(f"  [⚠️ WARNING] Duplicate Contexts: {duplicate_count} samples ({dup_pct:.1f}%) are exact duplicate setups.")
        print("               Duplicate contexts can cause overfitting during fine-tuning.")
        has_issues = True

    # Check for small dataset size
    if total_samples < 200:
        print(f"  [⚠️ WARNING] Small Dataset Size: You only have {total_samples} samples.")
        print("               We recommend 500+ samples for optimal custom LLM fine-tuning results.")
        has_issues = True

    if not has_issues:
        print("  [✓ PASSED] No major dataset issues found. Excellent quality!")
    
    print("=" * 60)

if __name__ == "__main__":
    main()
