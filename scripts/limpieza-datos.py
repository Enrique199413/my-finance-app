#!/usr/bin/env python3
"""Limpieza de datos financieros heredados (un solo uso).

Uso: limpieza-datos.py counts   -> cuenta documentos por colección
     limpieza-datos.py cleanup  -> quita transactionId de listas y lista
                                   subcolecciones desconocidas de families
Requiere: gcloud autenticado (token vía `gcloud auth print-access-token`).
"""
import json
import subprocess
import sys
import urllib.request

PROJECT = "my-finance-app-dev-5512d"
BASE = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents"
COLLECTIONS = ["accounts", "budgets", "categories", "categorization_rules",
               "debts", "scheduled_incomes", "transactions",
               "families", "familyMembers", "users"]

token = subprocess.check_output(["gcloud", "auth", "print-access-token"], text=True).strip()


def call(method, url, body=None):
    req = urllib.request.Request(url, method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": f"Bearer {token}",
                                          "Content-Type": "application/json"})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read() or b"{}")


def count(collection):
    body = {"structuredAggregationQuery": {
        "structuredQuery": {"from": [{"collectionId": collection}]},
        "aggregations": [{"alias": "n", "count": {}}]}}
    res = call("POST", f"{BASE}:runAggregationQuery", body)
    return int(res[0]["result"]["aggregateFields"]["n"]["integerValue"])


def list_docs(path):
    docs, page = [], None
    while True:
        url = f"{BASE}/{path}?pageSize=300" + (f"&pageToken={page}" if page else "")
        res = call("GET", url)
        docs += res.get("documents", [])
        page = res.get("nextPageToken")
        if not page:
            return docs


if sys.argv[1] == "dump":
    import os
    os.makedirs("respaldo", exist_ok=True)
    for c in COLLECTIONS[:7]:
        docs = list_docs(c)
        with open(f"respaldo/{c}.json", "w") as f:
            json.dump(docs, f)
        print(f"{c}: {len(docs)} documentos respaldados")
    todos = {}
    for fam in list_docs("families"):
        fam_path = fam["name"].split("/documents/")[1]
        docs = list_docs(f"{fam_path}/todoLists")
        if docs:
            todos[fam_path] = docs
    with open("respaldo/todoLists.json", "w") as f:
        json.dump(todos, f)
    print(f"todoLists: {sum(len(v) for v in todos.values())} documentos respaldados")
elif sys.argv[1] == "delete":
    def delete_collection(path):
        total = 0
        while True:
            docs = list_docs(path)
            if not docs:
                return total
            for d in docs:
                doc_path = d["name"].split("/documents/")[1]
                subs = call("POST", f"{BASE}/{doc_path}:listCollectionIds", {})
                for sub in subs.get("collectionIds", []):
                    total += delete_collection(f"{doc_path}/{sub}")
            for i in range(0, len(docs), 400):
                writes = [{"delete": d["name"]} for d in docs[i:i + 400]]
                call("POST", f"{BASE}:commit", {"writes": writes})
            total += len(docs)
    for c in COLLECTIONS[:7]:
        print(f"{c}: {delete_collection(c)} documentos borrados")
    for fam in list_docs("families"):
        fam_path = fam["name"].split("/documents/")[1]
        n = delete_collection(f"{fam_path}/todoLists")
        if n:
            print(f"{fam_path}/todoLists: {n} documentos borrados")
elif sys.argv[1] == "counts":
    for c in COLLECTIONS:
        print(f"{c}: {count(c)}")
elif sys.argv[1] == "cleanup":
    removed = 0
    for fam in list_docs("families"):
        fam_path = fam["name"].split("/documents/")[1]
        subs = call("POST", f"{BASE}/{fam_path}:listCollectionIds", {})
        unknown = [s for s in subs.get("collectionIds", [])
                   if s not in ("escrow", "shoppingLists")]
        if unknown:
            print(f"AVISO subcolecciones no esperadas en {fam_path}: {unknown}")
        for lst in list_docs(f"{fam_path}/shoppingLists"):
            if "transactionId" in lst.get("fields", {}):
                url = (f"https://firestore.googleapis.com/v1/{lst['name']}"
                       "?updateMask.fieldPaths=transactionId")
                call("PATCH", url, {"name": lst["name"], "fields": {}})
                removed += 1
    print(f"transactionId eliminado de {removed} listas")
