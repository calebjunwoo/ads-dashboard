"""Compile every model for BigQuery and parse the result with a BigQuery grammar.

Needs no Google account: a throwaway key stands in, and nothing is sent. This catches syntax
that only Postgres accepts. It does not prove the models run on a real dataset.
"""

import json
import os
import pathlib
import subprocess
import sys
import tempfile

import sqlglot
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

here = pathlib.Path(__file__).parent
key = rsa.generate_private_key(public_exponent=65537, key_size=2048).private_bytes(
    serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
)
account = {
    "type": "service_account",
    "project_id": "project",
    "private_key": key.decode(),
    "client_email": "none@project.iam.gserviceaccount.com",
    "token_uri": "https://oauth2.googleapis.com/token",
}
with tempfile.TemporaryDirectory() as tmp:
    keyfile = pathlib.Path(tmp, "key.json")
    keyfile.write_text(json.dumps(account))
    subprocess.run(
        ["dbt", "compile", "--profiles-dir", ".", "--target", "bigquery", "--target-path", tmp,
         "--no-introspect", "--no-populate-cache"],
        cwd=here, check=True, env={**os.environ, "BIGQUERY_KEY_FILE": str(keyfile)},
    )
    files = sorted(pathlib.Path(tmp, "compiled").rglob("*.sql"))
    for f in files:
        sqlglot.parse_one(f.read_text(), read="bigquery")
if not files:
    sys.exit("nothing was compiled")
print(f"{len(files)} BigQuery queries parse")
