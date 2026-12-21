"""Exercise one workflow against a disposable Start-Candidate instance."""
import argparse
import http.client
import json
import re
import subprocess
import tempfile
from pathlib import Path
from secrets import token_hex

import psutil
from playwright.sync_api import sync_playwright

import workflows

SITE = Path(__file__).resolve().parents[3]


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def check_state(state, temp):
    port, mongo = state["candidatePort"], state["mongoPort"]
    for number in (port, mongo):
        require(type(number) is int and 1024 < number < 65536 and
                number not in (8080, 8081, 27017), "unsafe port")
    require(port != mongo and state["baseUrl"] == f"http://127.0.0.1:{port}", "unsafe origin")
    require(state["ready"] is True and state["databaseName"] == "test", "unsafe database")
    root = Path(state["testMongoRoot"]).resolve()
    require(root.parent == temp and re.fullmatch("christopherbell-test-mongo-[0-9a-f]{32}",
                                                 root.name), "unsafe test root")
    for key, filename in (("candidateLog", "candidate.out.log"),
                          ("testAdministratorFile", "test-administrator.json")):
        require(Path(state[key]).resolve() == root / filename, "foreign candidate file")
    log = Path(state["candidateLog"]).read_text(encoding="utf-8", errors="replace")
    require('The following 1 profile is active: "test"' in log and
            f"Tomcat started on port {port} (http)" in log and
            re.search(rf"127\.0\.0\.1:{mongo}\b", log), "missing test startup evidence")


def check_owners(state):
    """Start-Candidate records the cmd wrapper PID and the mongod PID."""
    connections = psutil.net_connections(kind="tcp4")

    def owner(port):
        listeners = [connection for connection in connections
                     if connection.status == psutil.CONN_LISTEN and connection.laddr.port == port]
        require(len(listeners) == 1 and listeners[0].laddr.ip == "127.0.0.1"
                and listeners[0].pid, "missing isolated listener")
        return listeners[0].pid

    mongo = owner(state["mongoPort"])
    require(mongo == state["mongoPid"] and psutil.Process(mongo).name().lower() == "mongod.exe",
            "foreign database listener")
    java = psutil.Process(owner(state["candidatePort"]))
    parent = java.parent()
    require(parent and parent.pid == state["candidatePid"] and parent.name().lower() == "cmd.exe"
            and java.name().lower() == "java.exe", "foreign site listener")
    require(any(connection.pid == java.pid and connection.status == psutil.CONN_ESTABLISHED
                and connection.raddr == ("127.0.0.1", state["mongoPort"]) for connection in connections),
            "site is not connected to the test database")


def check_revision(port, head):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("GET", "/actuator/info")
        response = connection.getresponse()
        require(response.status == 200, "candidate unavailable")
        require(json.load(response)["build"]["version"] == f"0.0.0-dev.{head}", "stale candidate")
    finally:
        connection.close()


class Session:
    def __init__(self, browser, state, artifacts, case):
        self.browser = browser
        self.origin = state["baseUrl"]
        self.admin = Path(state["testAdministratorFile"])
        self.folder = artifacts / f"{case}-{token_hex(6)}"
        self.folder.mkdir(parents=True)
        self.step = "opening browser"

    def page(self):
        context = self.browser.new_context(base_url=self.origin, service_workers="block",
                                           viewport={"width": 1440, "height": 960})
        context.route("**/*", lambda route: route.continue_()
                      if route.request.url.startswith(self.origin + "/") else route.abort())
        context.route_web_socket("**/*", lambda socket: socket.close())
        context.set_default_timeout(7000)
        page = context.new_page()
        page.on("pageerror", lambda error: print("Browser script error"))
        return page

    def capture(self, page, label):
        page.screenshot(path=self.folder / f"{label}.png",
                        mask=[page.locator('input, textarea, [autocomplete]')])
        print("Checked", label, self.folder.name + "/" + label + ".png", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--state", required=True, type=Path)
    parser.add_argument("--artifacts", required=True, type=Path)
    parser.add_argument("case", choices=workflows.CASES)
    args = parser.parse_args()
    try:
        require(not args.artifacts.resolve().is_relative_to(SITE), "artifacts inside checkout")
        state = json.loads(args.state.read_text(encoding="utf-8-sig"))
        check_state(state, Path(tempfile.gettempdir()).resolve())
        head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=SITE, text=True).strip()
        check_owners(state)
        check_revision(state["candidatePort"], head)
    except Exception as error:
        print("Rejected target:", str(error) if type(error) is ValueError else type(error).__name__)
        return 2

    session = None
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(channel="chrome", args=[
                "--enable-unsafe-swiftshader", "--proxy-server=127.0.0.1:1",
                "--proxy-bypass-list=<-loopback>;127.0.0.1:" + str(state["candidatePort"])
            ])
            session = Session(browser, state, args.artifacts, args.case)
            workflows.CASES[args.case](session, session.page())
            browser.close()
    except Exception as error:
        # Browser call logs can include input values. Only emit a step and source location.
        trace = error.__traceback__
        while trace.tb_next and Path(trace.tb_next.tb_frame.f_code.co_filename).parent == Path(__file__).parent:
            trace = trace.tb_next
        print("FAIL", args.case, session.step if session else "launch", type(error).__name__,
              Path(trace.tb_frame.f_code.co_filename).name, trace.tb_lineno)
        return 1
    print("PASS", args.case, head)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
