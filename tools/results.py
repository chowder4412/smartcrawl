"""Summarize JUnit output without reclassifying missing providers as passes."""
import argparse
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree
from sources import LOCAL


def summarize(path):
    counts = Counter()
    failed = []
    for case in ElementTree.parse(path).iter("testcase"):
        failure = case.find("failure")
        if failure is None:
            failure = case.find("error")
        if failure is not None:
            counts["failed"] += 1
            message = failure.get("message") or failure.text or ""
            if "LLM provider" in message:
                reason = "AI provider unavailable"
            elif "Extraction jobs have been retired" in message:
                reason = "Retired extraction options"
            else:
                reason = "Review JUnit failure"
            failed.append((case.get("name", ""), reason))
        elif case.find("skipped") is not None:
            counts["skipped"] += 1
        elif case.get("time") == "0" and len(case) == 0:
            # Vitest emits this for some disabled parent suites. Verify with the console.
            counts["unconfirmed"] += 1
        else:
            counts["passed"] += 1
    return counts, failed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("junit", nargs="+", type=Path)
    args = parser.parse_args()
    lines = ["# Smartcrawl test results", "",
             "| Suite | Passed | Failed | Skipped | Zero runtime without status |",
             "| --- | ---: | ---: | ---: | ---: |"]
    details = []
    for path in args.junit:
        counts, failed = summarize(path)
        row = [counts[name] for name in ["passed", "failed", "skipped", "unconfirmed"]]
        lines.append("| " + path.stem + " | " + " | ".join(map(str, row)) + " |")
        if failed:
            details.extend(["", "## " + path.stem, ""])
            details.extend(f"- {reason} — {name}" for name, reason in failed)
    LOCAL.mkdir(exist_ok=True, parents=True)
    (LOCAL / "results.md").write_text("\n".join(lines + details) + "\n", encoding="utf8")
    print("\n".join(lines))
    return int(bool(details))


if __name__ == "__main__":
    raise SystemExit(main())
