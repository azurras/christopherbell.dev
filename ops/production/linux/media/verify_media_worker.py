"""Run against the built media image on the Linux rehearsal host."""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
import uuid
from unittest.mock import patch

from media_protocol import DIRECTORIES
from media_sandbox import restrict_media_process
from media_worker import FFMPEG, FFPROBE, Worker, verify_release_runtime, verify_tools


class MediaWorkerTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        root = Path(self.temporary.name)
        self.originals = root / "originals"
        self.originals.mkdir()
        self.system = root / "system"
        self.system.mkdir()
        self.directories = {}
        for label, name in DIRECTORIES.items():
            directory = self.system / name
            directory.mkdir()
            fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
            self.addCleanup(os.close, fd)
            self.directories[label] = fd
        source_root = os.open(self.originals, os.O_RDONLY | os.O_DIRECTORY)
        self.addCleanup(os.close, source_root)
        self.worker = Worker(source_root, self.directories, 0)
        verify_tools()

    @staticmethod
    def instant(nanoseconds):
        seconds, fraction = divmod(nanoseconds, 10**9)
        return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(seconds)) + f".{fraction:09}Z"

    def descriptor(self, profile, source, **overrides):
        job_id = uuid.uuid4().hex
        cache_id = uuid.uuid4().hex * 2
        extension = {"AUDIO_M4A": "m4a", "VIDEO_MP4": "mp4"}[profile]
        files = {
            "partialOutputPath": ("partial", f"{job_id}.{extension}.part"),
            "readyOutputPath": ("ready", f"{cache_id}.{extension}"),
            "statusPath": ("status", f"{job_id}.json"),
            "cancellationPath": ("cancel", f"{job_id}.cancel"),
        }
        descriptor = {
            "schemaVersion": 1, "jobId": job_id, "cacheId": cache_id, "profile": profile,
            "sourcePath": str(source), "sourceSize": source.stat().st_size,
            "sourceModifiedAt": self.instant(source.stat().st_mtime_ns),
            "deadline": self.instant(time.time_ns() + 60 * 10**9),
            "maxOutputBytes": 16 * 1024**2, "initialBufferBytes": 1024,
        }
        for key, (location, name) in files.items():
            descriptor[key] = str(self.system / DIRECTORIES[location] / name)
        descriptor.update(overrides)
        queue = self.system / DIRECTORIES["queue"]
        (queue / f"{job_id}.json").write_text(json.dumps(descriptor), encoding="utf-8")
        (queue / f"{job_id}.ready").touch()
        return descriptor

    def fixture(self, name, filter_spec, options=()):
        source = self.originals / name
        subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", filter_spec,
                        "-t", "1", *options, str(source)], check=True)
        return source

    def consume(self, descriptor):
        self.worker.consume(descriptor["jobId"] + ".ready", str(self.originals), str(self.system))
        status = Path(descriptor["statusPath"])
        return json.loads(status.read_text(encoding="utf-8")) if status.exists() else None

    def test_audio_and_video(self):
        for profile, source, codec in (
            ("AUDIO_M4A", self.fixture("audio.wav", "sine"), "aac"),
            ("VIDEO_MP4", self.fixture("video.mkv", "testsrc2=size=160x120:rate=12"), "h264"),
        ):
            with self.subTest(profile=profile):
                descriptor = self.descriptor(profile, source)
                state = self.consume(descriptor)
                self.assertEqual(state["status"], "READY")
                output = Path(descriptor["readyOutputPath"])
                self.assertEqual(state["outputBytes"], output.stat().st_size)
                self.assertIn(b"moof", output.read_bytes())
                info = subprocess.check_output([FFPROBE, "-v", "error", "-show_entries",
                                                "stream=codec_name", "-of", "json", str(output)])
                self.assertEqual(json.loads(info)["streams"][0]["codec_name"], codec)

    def test_cancellation_deadline_source_change_and_space(self):
        source = self.fixture("audio.wav", "sine")
        canceled = self.descriptor("AUDIO_M4A", source)
        Path(canceled["cancellationPath"]).touch()
        expired = self.descriptor("AUDIO_M4A", source, deadline=self.instant(time.time_ns() - 1))
        changed = self.descriptor("AUDIO_M4A", source, sourceSize=1)
        low_space = self.descriptor("AUDIO_M4A", source)
        for job, state in ((canceled, "CANCELED"), (expired, "TIMED_OUT"), (changed, "FAILED")):
            self.assertEqual(self.consume(job)["status"], state)
            self.assertFalse(Path(job["readyOutputPath"]).exists())
        self.worker.reserve = 10**15
        self.assertEqual(self.consume(low_space)["status"], "INSUFFICIENT_SPACE")
        self.assertFalse(Path(low_space["readyOutputPath"]).exists())

    def test_restart_after_rename_preserves_output_identity(self):
        source = self.fixture("audio.wav", "sine")
        descriptor = self.descriptor("AUDIO_M4A", source)
        output = Path(descriptor["readyOutputPath"])
        with patch.object(self.worker, "complete_receipt", side_effect=OSError("interrupted")):
            with self.assertRaisesRegex(OSError, "interrupted"):
                self.consume(descriptor)
        original = output.stat()
        state = self.consume(descriptor)
        self.assertEqual(state["status"], "READY")
        self.assertEqual(output.stat().st_ino, original.st_ino)
        self.assertEqual(output.stat().st_mtime_ns, original.st_mtime_ns)

    def test_duplicate_after_queue_cleanup(self):
        source = self.fixture("audio.wav", "sine")
        descriptor = self.descriptor("AUDIO_M4A", source)
        expected = self.consume(descriptor)
        queue = self.system / DIRECTORIES["queue"]
        job_id = descriptor["jobId"]
        (queue / f"{job_id}.json").write_text(json.dumps(descriptor), encoding="utf-8")
        (queue / f"{job_id}.ready").touch()
        with patch.object(self.worker, "transcode", side_effect=AssertionError("duplicate")):
            self.assertEqual(self.consume(descriptor), expected)

    def test_unavailable_handoff_keeps_queue(self):
        descriptor = self.descriptor("AUDIO_M4A", self.fixture("audio.wav", "sine"))
        with patch("media_worker.read_job", side_effect=PermissionError("unavailable")):
            with self.assertRaises(PermissionError):
                self.consume(descriptor)
        self.assertEqual(self.consume(descriptor)["status"], "READY")

    def test_invalid_entries_do_not_block_following_work(self):
        source = self.fixture("audio.wav", "sine")
        queue = self.system / DIRECTORIES["queue"]
        for extension in ("ready", "json"):
            descriptor = self.descriptor("AUDIO_M4A", source)
            target = queue / (descriptor["jobId"] + "." + extension)
            target.unlink()
            target.symlink_to(source)
            self.assertIsNone(self.consume(descriptor))
            self.assertTrue(source.is_file())
        descriptor = self.descriptor("AUDIO_M4A", source)
        target = queue / (descriptor["jobId"] + ".json")
        for extension in ("ready", "json"):
            malformed = self.descriptor("AUDIO_M4A", source)
            directory = queue / (malformed["jobId"] + "." + extension)
            directory.unlink()
            directory.mkdir()
            self.assertIsNone(self.consume(malformed))
            self.assertTrue(directory.is_dir())
        target.write_text('{"schemaVersion":' + "1" * 5000 + "}", encoding="utf-8")
        self.assertIsNone(self.consume(descriptor))
        self.assertEqual(self.consume(self.descriptor("AUDIO_M4A", source))["status"], "READY")

    def test_release_dependencies(self):
        verify_release_runtime()

    def test_descriptor_cannot_open_external_media(self):
        other = self.fixture("other.wav", "sine")
        playlist = self.originals / "playlist.concat"
        playlist.write_text(f"ffconcat version 1.0\nfile '{other}'\n", encoding="utf-8")
        job = self.descriptor("AUDIO_M4A", playlist)
        self.assertEqual(self.consume(job)["status"], "FAILED")
        self.assertFalse(Path(job["readyOutputPath"]).exists())

    def test_sandbox_denies_direct_reads(self):
        for path in (self.fixture("other.wav", "sine"), self.system / "private"):
            if not path.exists():
                path.write_text("private test fixture", encoding="utf-8")
            arguments = ["/usr/bin/python3", "-c", "import sys; open(sys.argv[1], 'rb')", str(path)]
            result = subprocess.run(arguments, capture_output=True,
                                    preexec_fn=lambda: restrict_media_process(arguments[0]))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"PermissionError", result.stderr)


if __name__ == "__main__":
    unittest.main()
