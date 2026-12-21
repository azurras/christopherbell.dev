import ast
import inspect
import io
import json
import re
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import driver
import workflows


def page_routes(source):
    mappings = re.findall(r"@(?:Get|Request)Mapping\(([^)]*)\)", source)
    return {path.rstrip("/") or "/" for mapping in mappings
            for path in re.findall(r'"(/[^"]*)"', mapping)}


def workflow_paths():
    tree = ast.parse(inspect.getsource(workflows))
    functions = {node.name: node for node in tree.body if isinstance(node, ast.FunctionDef)}
    pending = list(workflows.CASES)
    seen = set()
    paths = set()
    while pending:
        name = pending.pop()
        if name in seen:
            continue
        seen.add(name)
        for node in ast.walk(functions[name]):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in functions:
                pending.append(node.func.id)
            if isinstance(node, ast.Constant) and isinstance(node.value, str) and node.value.startswith("/"):
                paths.add(node.value.split("?")[0].rstrip("/") or "/")
    return paths


class CoverageTest(unittest.TestCase):
    def test_map_dispatches_every_workflow_once(self):
        features = json.loads(Path(__file__).with_name("map.json").read_text(encoding="utf-8"))
        cases = [case for group in features.values() for case in group]
        self.assertCountEqual([case["args"][0] for case in cases], workflows.CASES.keys())
        for case in cases:
            self.assertEqual(case["contains"], f"PASS {case['args'][0]} ")
            self.assertEqual(case["exit"], 0)

    def test_view_routes_have_workflows(self):
        views = driver.SITE / "website/src/main/java/dev/christopherbell/view"
        routes = set()
        for controller in views.rglob("*ViewController.java"):
            routes.update(page_routes(controller.read_text(encoding="utf-8")))
        self.assertIn("/survive", routes)
        self.assertEqual(routes - workflow_paths(), set())

    def test_unmapped_alias_is_detected(self):
        routes = page_routes('@GetMapping({"/survive/", "/brand-new"})')
        self.assertEqual(routes - workflow_paths(), {"/brand-new"})


class CandidateTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.temp = Path(folder.name).resolve()
        root = self.temp / ("christopherbell-test-mongo-" + "a" * 32)
        root.mkdir()
        log = root / "candidate.out.log"
        log.write_text('The following 1 profile is active: "test"\nTomcat started on port 50000 (http)\n127.0.0.1:50001', encoding="utf-8")
        self.state = dict(ready=True, baseUrl="http://127.0.0.1:50000", candidatePort=50000,
                          mongoPort=50001, databaseName="test", testMongoRoot=str(root),
                          candidateLog=str(log), testAdministratorFile=str(root / "test-administrator.json"))

    def test_only_disposable_state_is_accepted(self):
        driver.check_state(self.state, self.temp)
        for key, value in (("baseUrl", "https://example.test"), ("ready", False),
                           ("databaseName", "live"), ("mongoPort", 27017), ("mongoPort", 50002),
                           ("testAdministratorFile", "other.json"), ("testMongoRoot", ".")):
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                driver.check_state({**self.state, key: value}, self.temp)

    @patch("driver.psutil.Process")
    @patch("driver.psutil.net_connections")
    def test_reject_replacement_even_before_checking_build(self, connections, process):
        self.state.update(mongoPid=20, candidatePid=30)
        database = SimpleNamespace(name=lambda: "mongod.exe")
        wrapper = SimpleNamespace(pid=30, name=lambda: "cmd.exe")
        site = SimpleNamespace(pid=31, name=lambda: "java.exe", parent=lambda: wrapper)
        process.side_effect = {20: database, 31: site}.__getitem__

        def listener(port, pid):
            return SimpleNamespace(laddr=SimpleNamespace(ip="127.0.0.1", port=port),
                                   pid=pid, status="LISTEN")

        link = SimpleNamespace(pid=31, status="ESTABLISHED", raddr=("127.0.0.1", 50001))
        sockets = [listener(50000, 31), listener(50001, 20), link]
        connections.return_value = sockets
        driver.check_owners(self.state)
        wrapper.pid = 99
        with self.assertRaisesRegex(ValueError, "foreign site"):
            driver.check_owners(self.state)
        wrapper.pid = 30
        sockets[1].pid = 99
        with self.assertRaisesRegex(ValueError, "foreign database"):
            driver.check_owners(self.state)
        sockets[1].pid = 20
        sockets.pop()
        with self.assertRaisesRegex(ValueError, "not connected"):
            driver.check_owners(self.state)

    @patch("driver.http.client.HTTPConnection")
    def test_reject_stale_build_and_redirect(self, connection):
        response = io.BytesIO(b'{"build":{"version":"0.0.0-dev.old"}}')
        connection.return_value.getresponse.return_value = response
        response.status = 302
        with self.assertRaisesRegex(ValueError, "unavailable"):
            driver.check_revision(50000, "new")
        response.status = 200
        with self.assertRaisesRegex(ValueError, "stale"):
            driver.check_revision(50000, "new")
