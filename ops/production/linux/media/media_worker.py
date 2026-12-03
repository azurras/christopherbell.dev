"""Consumes the Shared Folder file queue as a single, isolated Linux worker."""

from contextlib import ExitStack
from dataclasses import asdict
import ctypes
import fcntl
import hashlib
import json
import os
from pathlib import Path
import resource
import signal
import subprocess
import tempfile
import time
import uuid

from media_protocol import (
    DIRECTORIES, DIRECTORY_FLAGS, GIB, InvalidDescriptor, JOB_ID,
    open_configured_directory, open_regular, read_job,
)

from media_sandbox import restrict_media_process

FFMPEG = "/usr/bin/ffmpeg"
FFPROBE = "/usr/bin/ffprobe"
TOOL_HASHES = {
    FFMPEG: "ed16af623947494a72e284b6eb8ff225f2da22b38b5d5069c2fd4b4ba3384e41",
    FFPROBE: "272f6ebc634a63d9c8b4ca68e964119d980f25154e5aa2c35e5487da48e9a58f",
}
DEMUXERS = "mov,matroska,webm,avi,mpegts,mpeg,mp3,flac,wav,ogg,aac,aiff"
MINIMUM_RESERVE = 100 * GIB
POLL_SECONDS = 0.2
MAX_PROBE_BYTES = 64 * 1024
RENAME_NOREPLACE = 1
STOPPING = False


class JobFailure(Exception):
    def __init__(self, status, category):
        super().__init__(category)
        self.status = status
        self.category = category


class StopRequested(Exception):
    pass


def request_stop(_signal, _frame):
    global STOPPING
    STOPPING = True


def verify_tools():
    for path, expected in TOOL_HASHES.items():
        with open(path, "rb") as executable:
            actual = hashlib.file_digest(executable, "sha256").hexdigest()
        if actual != expected:
            raise RuntimeError(f"Pinned media tool failed identity check: {Path(path).name}")


def verify_release_runtime():
    manifest = Path(__file__).with_name("media-libraries.sha256")
    subprocess.run(["/usr/bin/sha256sum", "--check", "--quiet", manifest], check=True)
    encoders = subprocess.check_output(
        [FFMPEG, "-hide_banner", "-encoders"], timeout=10,
        preexec_fn=lambda: restrict_media_process(FFMPEG),
    ).splitlines()
    names = {fields[1] for line in encoders if len(fields := line.split()) > 1}
    if not {b"aac", b"libx264"} <= names:
        raise RuntimeError("Pinned FFmpeg build is missing an output encoder")
    subprocess.run(
        [FFPROBE, "-version"], check=True, timeout=10, stdout=subprocess.DEVNULL,
        preexec_fn=lambda: restrict_media_process(FFPROBE),
    )


def leaf_exists(directory, name):
    try:
        os.stat(name, dir_fd=directory, follow_symlinks=False)
        return True
    except FileNotFoundError:
        return False


def delete_leaf(directory, name):
    try:
        os.unlink(name, dir_fd=directory)
    except FileNotFoundError:
        pass


def atomic_json(directory, name, payload):
    temporary = f".status-{uuid.uuid4().hex}.tmp"
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC
    fd = os.open(temporary, flags, 0o640, dir_fd=directory)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, name, src_dir_fd=directory, dst_dir_fd=directory)
        os.fsync(directory)
    finally:
        delete_leaf(directory, temporary)


def read_receipt(directory, name):
    try:
        fd = open_regular(directory, name)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as handle:
        raw = handle.read(1025)
    if len(raw) > 1024:
        raise OSError("Publication receipt exceeds its limit")
    try:
        return json.loads(raw)
    except (UnicodeError, json.JSONDecodeError) as failure:
        raise OSError("Publication receipt is invalid") from failure


def file_identity(fd):
    metadata = os.fstat(fd)
    return [metadata.st_dev, metadata.st_ino, metadata.st_size, metadata.st_mtime_ns]


def publication_receipt(job, fd):
    descriptor = json.dumps(asdict(job), sort_keys=True, separators=(",", ":")).encode("utf-8")
    return {
        "jobId": job.job_id,
        "cacheId": job.cache_id,
        "descriptor": hashlib.sha256(descriptor).hexdigest(),
        "file": file_identity(fd),
    }


def rename_without_replace(source_dir, source, target_dir, target):
    libc = ctypes.CDLL(None, use_errno=True)
    rename = libc.renameat2
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    if rename(source_dir, os.fsencode(source), target_dir, os.fsencode(target), RENAME_NOREPLACE):
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


class Worker:
    def __init__(self, original_root, directories, reserve):
        self.original_root = original_root
        self.dirs = directories
        self.reserve = reserve

    def status(self, job, state, count=0, category=None):
        atomic_json(self.dirs["status"], job.filenames["status"], {
            "schemaVersion": 1, "jobId": job.job_id, "status": state,
            "outputBytes": count, "failureCategory": category,
        })

    def check_job(self, job):
        if STOPPING:
            raise StopRequested()
        if leaf_exists(self.dirs["cancel"], job.filenames["cancel"]):
            raise JobFailure("CANCELED", "canceled")
        if time.time_ns() >= job.deadline_ns:
            raise JobFailure("TIMED_OUT", "timed_out")

    def check_space(self, required):
        space = os.fstatvfs(self.dirs["partial"])
        if space.f_bavail * space.f_frsize < self.reserve + required:
            raise JobFailure("INSUFFICIENT_SPACE", "insufficient_space")

    def wait_for_process(self, process, job, partial=None):
        buffering = False
        while True:
            self.check_job(job)
            result = process.poll()
            if partial is not None:
                count = os.fstat(partial).st_size
                if count >= job.maximum_output:
                    raise JobFailure("FAILED", "output_limit")
                self.check_space(0)
                if not buffering and count >= job.initial_buffer:
                    self.status(job, "BUFFERING", count)
                    buffering = True
            if result is not None:
                if result != 0:
                    raise JobFailure("FAILED", "worker_failure")
                return
            time.sleep(POLL_SECONDS)

    def process(self, command, source, output, job, limit, partial=None):
        def isolate_process():
            resource.setrlimit(resource.RLIMIT_FSIZE, (limit, limit))
            restrict_media_process(command[0])
        os.lseek(source, 0, os.SEEK_SET)
        with subprocess.Popen(
            command, stdin=source, stdout=output, stderr=subprocess.DEVNULL,
            close_fds=True, start_new_session=True, preexec_fn=isolate_process,
        ) as child:
            try:
                self.wait_for_process(child, job, partial)
            finally:
                if child.poll() is None:
                    try:
                        os.killpg(child.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    child.wait()

    def inspect(self, job, source):
        self.status(job, "INSPECTING")
        with tempfile.TemporaryFile("w+b") as result:
            self.process(
                [FFPROBE, "-v", "error", "-protocol_whitelist", "fd",
                 "-format_whitelist", DEMUXERS, "-show_entries",
                 "stream=codec_type", "-of", "json", "-i", "fd:"],
                source, result, job, MAX_PROBE_BYTES,
            )
            result.seek(0)
            try:
                streams = json.load(result)["streams"]
                required = "video" if job.profile == "VIDEO_MP4" else "audio"
                if not any(stream.get("codec_type") == required for stream in streams):
                    raise ValueError("Missing media stream")
            except (ValueError, KeyError, TypeError, AttributeError) as failure:
                raise JobFailure("FAILED", "worker_failure") from failure

    def transcode(self, job, source, output):
        self.status(job, "TRANSCODING")
        command = [
            FFMPEG, "-nostdin", "-hide_banner", "-v", "error",
            "-protocol_whitelist", "fd", "-format_whitelist", DEMUXERS, "-i", "fd:",
        ]
        if job.profile == "VIDEO_MP4":
            command.extend(["-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264",
                            "-preset", "veryfast", "-pix_fmt", "yuv420p"])
        else:
            command.extend(["-map", "0:a:0", "-vn"])
        command.extend([
            "-c:a", "aac", "-movflags", "frag_keyframe+empty_moov+default_base_moof",
            "-f", "mp4", "fd:",
        ])
        self.process(command, source, output, job, job.maximum_output, output)

    def require_original(self, job, existing):
        try:
            job.require_unchanged(existing)
            current = job.open_source(self.original_root)
            try:
                if file_identity(current) != file_identity(existing):
                    raise InvalidDescriptor("Source identity changed")
            finally:
                os.close(current)
        except (OSError, InvalidDescriptor) as failure:
            raise JobFailure("FAILED", "source_changed") from failure

    def complete_receipt(self, job, expected):
        partial = self.dirs["partial"]
        ready = self.dirs["ready"]
        names = job.filenames
        fd = open_regular(ready, names["ready"])
        try:
            actual = publication_receipt(job, fd)
            if expected != actual or leaf_exists(partial, names["partial"]):
                raise OSError("Published media identity is ambiguous")
            os.fsync(partial)
            os.fsync(ready)
            self.status(job, "READY", actual["file"][2])
        finally:
            os.close(fd)

    def run_job(self, job):
        status = self.dirs["status"]
        partial = self.dirs["partial"]
        names = job.filenames
        receipt_name = f".publish-{job.job_id}.json"
        recorded = read_receipt(status, receipt_name)
        if recorded is not None and leaf_exists(self.dirs["ready"], names["ready"]):
            self.complete_receipt(job, recorded)
            return
        self.check_job(job)
        self.check_space(job.maximum_output)
        try:
            source = job.open_source(self.original_root)
        except (OSError, InvalidDescriptor) as failure:
            raise JobFailure("FAILED", "source_changed") from failure
        try:
            self.inspect(job, source)
            self.check_job(job)
            delete_leaf(partial, names["partial"])
            flags = os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC
            output = os.open(names["partial"], flags, 0o640, dir_fd=partial)
            try:
                self.transcode(job, source, output)
                self.check_job(job)
                self.require_original(job, source)
                identity = file_identity(output)
                if not 0 < identity[2] < job.maximum_output:
                    raise JobFailure("FAILED", "output_limit")
                os.fsync(output)
                receipt = publication_receipt(job, output)
                atomic_json(status, receipt_name, receipt)
                rename_without_replace(partial, names["partial"], self.dirs["ready"], names["ready"])
                self.complete_receipt(job, receipt)
                return
            finally:
                os.close(output)
        finally:
            os.close(source)

    def consume(self, marker, shared_root, system_root):
        queue = self.dirs["queue"]
        job_id = marker[:-6]
        try:
            job = read_job(queue, marker, shared_root, system_root)
        except FileNotFoundError:
            delete_leaf(queue, marker)
            return
        except InvalidDescriptor:
            print("Rejected invalid media descriptor", flush=True)
            for entry in (marker, job_id + ".json"):
                try:
                    delete_leaf(queue, entry)
                except IsADirectoryError:
                    pass
            return
        try:
            self.run_job(job)
        except JobFailure as failure:
            self.status(job, failure.status, category=failure.category)
        except FileExistsError:
            self.status(job, "FAILED", category="worker_failure")
        delete_leaf(self.dirs["partial"], job.filenames["partial"])
        delete_leaf(queue, marker)
        delete_leaf(queue, job_id + ".json")
        os.fsync(queue)

    def run(self, shared_root, system_root):
        queue = self.dirs["queue"]
        while not STOPPING:
            with os.scandir(queue) as entries:
                markers = [
                    entry.name for entry in entries
                    if entry.name.endswith(".ready") and JOB_ID.fullmatch(entry.name[:-6])
                    and not entry.is_dir(follow_symlinks=False)
                ]
            if markers:
                def order(name):
                    try:
                        return os.stat(name, dir_fd=queue, follow_symlinks=False).st_mtime_ns, name
                    except FileNotFoundError:
                        return 0, name
                self.consume(min(markers, key=order), shared_root, system_root)
            else:
                time.sleep(0.5)


def main():
    if os.geteuid() == 0:
        raise RuntimeError("Media worker requires a non-root identity")
    verify_tools()
    verify_release_runtime()
    shared_root = os.environ["CBELL_MEDIA_SHARED_ROOT"]
    system_root = os.environ["CBELL_MEDIA_SYSTEM_ROOT"]
    reserve = int(os.environ.get("CBELL_MEDIA_MINIMUM_FREE_BYTES", str(MINIMUM_RESERVE)))
    if reserve < 0:
        raise ValueError("Free-space reserve must not be negative")
    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)
    with ExitStack() as stack:
        originals = open_configured_directory(shared_root, stack)
        if not os.fstatvfs(originals).f_flag & os.ST_RDONLY:
            raise RuntimeError("The originals mount must be read-only")
        private = open_configured_directory(system_root, stack)
        directories = {}
        for key, name in DIRECTORIES.items():
            fd = os.open(name, DIRECTORY_FLAGS, dir_fd=private)
            stack.callback(os.close, fd)
            directories[key] = fd
        if not os.fstatvfs(directories["cancel"]).f_flag & os.ST_RDONLY:
            raise RuntimeError("The cancellation mount must be read-only")
        lock = os.open("worker.lock", os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC,
                       0o640, dir_fd=directories["locks"])
        stack.callback(os.close, lock)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            Worker(originals, directories, reserve).run(shared_root, system_root)
        except StopRequested:
            pass


if __name__ == "__main__":
    main()
