"""Deploy a qualified immutable image or verify the public deployment."""
import json
import os
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


opener = build_opener(NoRedirect())


def request(url, *, headers=None, data=None):
    if urlsplit(url).scheme != "https":
        raise ValueError("Release URLs must use HTTPS")
    outgoing = Request(url, data=data, headers=headers or {})
    try:
        response = opener.open(outgoing, timeout=75)
    except HTTPError as error:
        response = error
    with response:
        body = response.read(250_000)
        try:
            return response.status, json.loads(body)
        except (ValueError, UnicodeDecodeError):
            return response.status, body


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def poll(name, check):
    for attempt in range(25):
        try:
            if check():
                print(name + " verified")
                return
        except (URLError, TimeoutError):
            pass
        print(f"Waiting for {name} ({attempt + 1}/25)", flush=True)
        time.sleep(12)
    raise SystemExit(name + " verification timed out")


def main(mode):
    report = json.loads(Path(".build/evaluation.json").read_text())
    require(report["method"] == "live" and report["passed"], "Release requires a passing live evaluation")

    def matching_health(origin, headers=None):
        status, health = request(origin + "/api/health", headers=headers)
        return (status == 200 and health["ready"] and health["commit"] == report["commit"]
                and health["version"] == report["version"] and health["retrieval"] == report["selected"])

    if mode == "render":
        origin = os.environ["RENDER_URL"].rstrip("/")
        hook = os.environ["RENDER_DEPLOY_HOOK"]
        require(urlsplit(hook).hostname == "api.render.com", "Invalid Render deploy hook")
        require(os.environ["IMAGE"].startswith("ghcr.io/") and "@sha256:" in os.environ["IMAGE"],
                "Render requires an immutable GHCR digest")
        status, _ = request(hook + "&" + urlencode({"imgURL": os.environ["IMAGE"]}), data=b"")
        require(status in {200, 202}, f"Render deploy hook failed with status {status}")
        headers = {"X-Cytron-Gateway": os.environ["GATEWAY_SECRET"]}
        poll("Render", lambda: matching_health(origin, headers))
        require(request(origin + "/api/documents")[0] == 401, "Render accepted an unauthorized direct API request")
        status, stream = request(
            origin + "/api/chat", headers={**headers, "Content-Type": "application/json"},
            data=b'{"question":"Which GPIO drives the Maker ESP32 passive buzzer?"}',
        )
        require(status == 200 and isinstance(stream, bytes), "Render failed its authenticated chat smoke test")
        events = [json.loads(line) for line in stream.splitlines()]
        citations = [ref for event in events if event["type"] == "sources" for ref in event["citations"]]
        require(events and events[-1]["type"] == "done" and
                any(ref["pdf"] == "Maker-ESP32-Bundle.pdf" and ref["page"] == 5 for ref in citations),
                "Render chat failed to cite the buzzer's source page")
        print("Authenticated Render chat and exact PDF citation verified")
        return

    origin = os.environ["PUBLIC_URL"].rstrip("/")
    poll("Worker gateway", lambda: matching_health(origin))
    status, public_report = request(origin + "/api/evaluation")
    require(status == 200 and public_report["commit"] == report["commit"] and public_report["gates"] == report["gates"],
            "Worker published an unexpected evaluation report")
    require(request(origin + "/")[0] == 200, "Missing frontend")
    require(request(origin + "/data/Maker-ESP32-Bundle.pdf", headers={"Range": "bytes=0-7"})[0] in {200, 206},
            "Missing PDF asset")
    require(request(origin + "/api/config")[1]["sitekey"], "Missing Turnstile site key")
    headers = {"Origin": origin, "Content-Type": "application/json"}
    require(request(origin + "/api/chat", headers=headers, data=b'{"question":"Hello"}')[0] == 403,
            "Worker accepted a request without a Turnstile token")
    print("Public assets, release metadata, and Turnstile enforcement verified")


if __name__ == "__main__":
    main(sys.argv[1])
