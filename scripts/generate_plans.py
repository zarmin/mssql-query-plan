#!/usr/bin/env python3
import argparse
import glob
import json
import os
import re
import sys
from xml.dom import minidom

import pymssql

PLAN_COLUMN = "Microsoft SQL Server 2005 XML Showplan"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def split_batches(sql):
    batches = re.split(r"(?im)^\s*GO\s*;?\s*$", sql)
    return [b.strip() for b in batches if b.strip()]


def connect(args, database):
    password = os.environ.get("MSSQL_SA_PASSWORD")
    if not password:
        sys.exit("MSSQL_SA_PASSWORD is not set")
    return pymssql.connect(
        server=args.server,
        port=args.port,
        user=args.user,
        password=password,
        database=database,
        autocommit=True,
        timeout=600,
        login_timeout=30,
    )


def run_setup(args):
    with open(os.path.join(HERE, "setup.sql"), encoding="utf-8") as f:
        batches = split_batches(f.read())
    conn = connect(args, "master")
    cur = conn.cursor()
    for i, batch in enumerate(batches, 1):
        first = batch.strip().splitlines()[0][:70]
        print(f"setup batch {i}/{len(batches)}: {first}", flush=True)
        cur.execute(batch)
        while cur.nextset():
            pass
    conn.close()


def read_header(sql):
    meta = {}
    for line in sql.splitlines():
        m = re.match(r"^--\s*(title|description|plan)\s*:\s*(.+?)\s*$", line)
        if m:
            meta[m.group(1)] = m.group(2)
        elif line.strip() and not line.startswith("--"):
            break
    return meta


def collect_plans(cur):
    plans = []
    while True:
        if cur.description:
            rows = cur.fetchall()
            if len(cur.description) == 1 and cur.description[0][0] == PLAN_COLUMN:
                plans.extend(r[0] for r in rows)
        if not cur.nextset():
            break
    return plans


def merge_plans(plans):
    if len(plans) == 1:
        return plans[0]
    head = re.match(r"(?s)^(.*?<BatchSequence>)", plans[0]).group(1)
    inner = []
    for plan in plans:
        inner.append(re.search(r"(?s)<BatchSequence>(.*)</BatchSequence>", plan).group(1))
    return head + "".join(inner) + "</BatchSequence></ShowPlanXML>"


def pretty(xml):
    doc = minidom.parseString(xml.encode("utf-8"))
    text = doc.documentElement.toprettyxml(indent=" ")
    return '<?xml version="1.0" encoding="utf-8"?>\n' + text


def generate(args, path):
    with open(path, encoding="utf-8") as f:
        sql = f.read()
    meta = read_header(sql)
    estimated = meta.get("plan", "actual").lower() == "estimated"
    conn = connect(args, "QpDemo")
    cur = conn.cursor()
    cur.execute("SET SHOWPLAN_XML ON" if estimated else "SET STATISTICS XML ON")
    plans = []
    for batch in split_batches(sql):
        cur.execute(batch)
        plans.extend(collect_plans(cur))
    conn.close()
    if not plans:
        sys.exit(f"{path}: no plan returned")
    out = os.path.splitext(path)[0] + ".sqlplan"
    text = pretty(merge_plans(plans))
    with open(out, "w", encoding="utf-8") as f:
        f.write(text)
    name = os.path.basename(out)
    print(f"{name}: {len(plans)} statement plan(s), {text.count('<RelOp ')} operators", flush=True)
    return {
        "file": name,
        "sql": os.path.basename(path),
        "title": meta.get("title", name),
        "description": meta.get("description", ""),
        "kind": "estimated" if estimated else "actual",
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--server", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=14333)
    parser.add_argument("--user", default="sa")
    parser.add_argument("--examples", default=os.path.join(ROOT, "examples"))
    parser.add_argument("--setup", action="store_true")
    parser.add_argument("only", nargs="*")
    args = parser.parse_args()

    if args.setup:
        run_setup(args)

    files = sorted(glob.glob(os.path.join(args.examples, "*.sql")))
    index_path = os.path.join(args.examples, "index.json")
    index = {}
    if os.path.exists(index_path):
        with open(index_path, encoding="utf-8") as f:
            index = {e["file"]: e for e in json.load(f)}
    for path in files:
        base = os.path.basename(path)
        if args.only and not any(o in base for o in args.only):
            continue
        entry = generate(args, path)
        index[entry["file"]] = entry
    existing = {os.path.splitext(os.path.basename(p))[0] + ".sqlplan" for p in files}
    entries = [index[k] for k in sorted(index) if k in existing]
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump(entries, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
