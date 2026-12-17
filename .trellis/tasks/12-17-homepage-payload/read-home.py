"""Two anonymous GETs, aggregate sizes only. Usage: python3 read-home.py http://127.0.0.1:3000"""
import argparse
import gzip
import io
import json
import re
import time
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

LIMIT = 64 * 1024 * 1024


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def bounded(stream):
    data = stream.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise SystemExit("Response too large to measure safely (>64 MiB).")
    return data


def measure(origin, flight):
    headers = {"Accept-Encoding": "gzip"}
    if flight:
        headers["RSC"] = "1"
    request = Request(origin + "/", headers=headers)
    start = time.monotonic()
    with build_opener(NoRedirects()).open(request, timeout=45) as response:
        received_headers = time.monotonic()
        content_type = response.headers.get_content_type()
        if content_type != ("text/x-component" if flight else "text/html"):
            raise SystemExit("Unexpected response type: " + content_type)
        encoding = response.headers.get("Content-Encoding", "identity").lower()
        body = bounded(response)
        finished = time.monotonic()
    if encoding == "gzip":
        with gzip.GzipFile(fileobj=io.BytesIO(body)) as stream:
            data = bounded(stream)
    elif encoding == "identity":
        data = body
    else:
        raise SystemExit("Unexpected encoding: " + encoding)
    return {
        "type": content_type,
        "encoding": encoding,
        "rawBytes": len(data),
        "wireBodyBytes": len(body),
        "largeBase64Runs": sum(1 for _ in re.finditer(rb"[A-Za-z0-9+/=]{4096,}", data)),
        "inlineImages": data.lower().count(b"data:image/"),
        "headersMs": round(1000 * (received_headers - start)),
        "downloadCompleteMs": round(1000 * (finished - start)),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin")
    args = parser.parse_args()
    target = urlsplit(args.origin)
    local = target.hostname in ("127.0.0.1", "::1", "localhost")
    if (target.scheme != "https" and not (local and target.scheme == "http")) or not target.hostname:
        parser.error("Use an HTTPS origin, or HTTP on loopback.")
    if target.username is not None or target.path not in ("", "/") or target.query or target.fragment:
        parser.error("Pass an origin only, no credentials, path, query or fragment.")
    for rsc in (False, True):
        print(json.dumps(measure(target.scheme + "://" + target.netloc, rsc)))
