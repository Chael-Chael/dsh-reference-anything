"""Export selected HotpotQA rows from the Arrow file Concord ships, as JSON.

Usage: python -I -X utf8 read-arrow.py <arrow-file> <pyarrow-dir> <ids.json> <out.json>

The arrow file is data, not code; this script only reads it. Output goes to a
directory outside the repository (it contains Wikipedia text under CC BY-SA).
"""
import json
import sys

arrow_file, pyarrow_dir, ids_file, out_file = sys.argv[1:5]
sys.path.insert(0, pyarrow_dir)
import pyarrow.ipc as ipc  # noqa: E402

wanted = set(json.load(open(ids_file, encoding="utf8")))
try:
    reader = ipc.open_stream(open(arrow_file, "rb"))
except Exception:
    reader = ipc.open_file(arrow_file)
table = reader.read_all()
rows = {}
for row in table.to_pylist():
    if row["id"] not in wanted:
        continue
    rows[row["id"]] = {
        "question": row["question"],
        "answer": row["answer"],
        "titles": row["context"]["title"],
        "sentences": row["context"]["sentences"],
        "supporting": [
            {"title": t, "sent_id": s}
            for t, s in zip(row["supporting_facts"]["title"], row["supporting_facts"]["sent_id"])
        ],
    }
json.dump(rows, open(out_file, "w", encoding="utf8"), ensure_ascii=False)
print(len(rows))
