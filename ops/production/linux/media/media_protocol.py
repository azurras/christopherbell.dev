"""Bounded Shared Folder media handoff validation for the Linux worker."""

from contextlib import ExitStack
from dataclasses import dataclass
from datetime import datetime
import errno
import json
import os
from pathlib import PurePosixPath
import re
import stat
import time

GIB = 1024 ** 3
MAX_DESCRIPTOR_BYTES = 64 * 1024
MAX_SOURCE_BYTES = 10 * GIB
MAX_OUTPUT_BYTES = 50 * GIB
MAX_BUFFER_BYTES = 2 * 1024 ** 2
MAX_HORIZON_NS = 2 * 60 * 60 * 1_000_000_000
DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
READ_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC
JOB_ID = re.compile(r"[A-Za-z0-9_-]{1,100}")
CACHE_ID = re.compile(r"[a-f0-9]{64}")
INSTANT = re.compile(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z")
FIELDS = frozenset((
    "schemaVersion", "jobId", "cacheId", "sourcePath", "partialOutputPath",
    "readyOutputPath", "statusPath", "cancellationPath", "sourceSize",
    "sourceModifiedAt", "profile", "deadline", "maxOutputBytes", "initialBufferBytes",
))
DIRECTORIES = {
    "queue": "shared-folder-media-jobs",
    "partial": "shared-folder-media-partial",
    "ready": "shared-folder-media-cache",
    "status": "shared-folder-media-status",
    "cancel": "shared-folder-media-cancel",
    "locks": "shared-folder-media-locks",
}
PROFILES = {"VIDEO_MP4": "mp4", "AUDIO_M4A": "m4a"}


class InvalidDescriptor(ValueError):
    """A ready marker did not identify one supported, bounded handoff."""


def _object(pairs):
    result = {}
    for name, value in pairs:
        if name in result:
            raise InvalidDescriptor("Duplicate descriptor field")
        result[name] = value
    return result


def _identifier(value, pattern, field):
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise InvalidDescriptor(f"Invalid {field}")
    return value


def _bounded_integer(value, minimum, maximum, field):
    if type(value) is not int or not minimum <= value <= maximum:
        raise InvalidDescriptor(f"Invalid {field}")
    return value


def _instant_ns(value, field):
    match = INSTANT.fullmatch(value) if isinstance(value, str) else None
    if match is None:
        raise InvalidDescriptor(f"Invalid {field}")
    try:
        second = datetime.fromisoformat(match[1] + "+00:00")
        fraction = (match[2] or "").ljust(9, "0")
        return int(second.timestamp()) * 1_000_000_000 + int(fraction)
    except (ValueError, OverflowError) as failure:
        raise InvalidDescriptor(f"Invalid {field}") from failure


def _absolute_path(value):
    if not isinstance(value, str) or "\0" in value or not value.startswith("/"):
        raise InvalidDescriptor("Expected an absolute path")
    path = PurePosixPath(value)
    if path.as_posix() != value or ".." in path.parts or path.anchor != "/":
        raise InvalidDescriptor("Expected a canonical absolute path")
    return path


def _mount_id(fd):
    with open(f"/proc/self/fdinfo/{fd}", encoding="ascii") as entry:
        for line in entry:
            if line.startswith("mnt_id:"):
                return line.split(":", 1)[1].strip()
    raise OSError("File mount identity is unavailable")


def _descend(root, components, stack, mount=None):
    current = root
    for component in components:
        current = os.open(component, DIRECTORY_FLAGS, dir_fd=current)
        stack.callback(os.close, current)
        if mount is not None and _mount_id(current) != mount:
            raise InvalidDescriptor("Source crosses a mount")
    return current


def open_configured_directory(path, stack):
    root = os.open("/", DIRECTORY_FLAGS)
    stack.callback(os.close, root)
    return _descend(root, _absolute_path(path).parts[1:], stack)


def open_regular(directory_fd, name):
    """Open one dir-relative leaf and reject linked or special files."""
    if not name or "/" in name or name in (".", ".."):
        raise InvalidDescriptor("Expected a single filename")
    try:
        fd = os.open(name, READ_FLAGS, dir_fd=directory_fd)
    except OSError as failure:
        if failure.errno in (errno.ELOOP, errno.ENXIO):
            raise InvalidDescriptor("Expected one ordinary file") from failure
        raise
    try:
        metadata = os.fstat(fd)
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1:
            raise InvalidDescriptor("Expected one ordinary file")
        if _mount_id(fd) != _mount_id(directory_fd):
            raise InvalidDescriptor("File crosses a mount")
        return fd
    except BaseException:
        os.close(fd)
        raise


@dataclass(frozen=True)
class Job:
    job_id: str
    cache_id: str
    source: tuple[str, ...]
    source_size: int
    source_modified_ns: int
    profile: str
    deadline_ns: int
    maximum_output: int
    initial_buffer: int

    @property
    def extension(self):
        return PROFILES[self.profile]

    @property
    def filenames(self):
        return {
            "partial": f"{self.job_id}.{self.extension}.part",
            "ready": f"{self.cache_id}.{self.extension}",
            "status": f"{self.job_id}.json",
            "cancel": f"{self.job_id}.cancel",
        }

    def open_source(self, original_root):
        with ExitStack() as stack:
            directory = _descend(original_root, self.source[:-1], stack, _mount_id(original_root))
            fd = open_regular(directory, self.source[-1])
        try:
            self.require_unchanged(fd)
            return fd
        except BaseException:
            os.close(fd)
            raise

    def require_unchanged(self, fd):
        metadata = os.fstat(fd)
        if metadata.st_size != self.source_size or metadata.st_mtime_ns != self.source_modified_ns:
            raise InvalidDescriptor("Source metadata changed")


def parse_job(raw, marker_name, shared_root, system_root, now_ns):
    if len(raw) > MAX_DESCRIPTOR_BYTES:
        raise InvalidDescriptor("Descriptor exceeds the size limit")
    try:
        fields = json.loads(raw.decode("utf-8"), object_pairs_hook=_object)
    except (ValueError, RecursionError) as failure:
        raise InvalidDescriptor("Descriptor is not bounded UTF-8 JSON") from failure
    if not isinstance(fields, dict) or fields.keys() != FIELDS:
        raise InvalidDescriptor("Unexpected descriptor fields")
    _bounded_integer(fields["schemaVersion"], 1, 1, "schemaVersion")
    job_id = _identifier(fields["jobId"], JOB_ID, "jobId")
    cache_id = _identifier(fields["cacheId"], CACHE_ID, "cacheId")
    if marker_name != job_id + ".ready":
        raise InvalidDescriptor("Marker name does not match jobId")
    profile = fields["profile"]
    if not isinstance(profile, str) or profile not in PROFILES:
        raise InvalidDescriptor("Unsupported output profile")
    source = _absolute_path(fields["sourcePath"])
    try:
        parts = source.relative_to(_absolute_path(shared_root)).parts
    except ValueError as failure:
        raise InvalidDescriptor("Source is outside the configured root") from failure
    if not parts:
        raise InvalidDescriptor("Expected an original file")
    job = Job(
        job_id, cache_id, parts,
        _bounded_integer(fields["sourceSize"], 0, MAX_SOURCE_BYTES, "sourceSize"),
        _instant_ns(fields["sourceModifiedAt"], "sourceModifiedAt"),
        profile, _instant_ns(fields["deadline"], "deadline"),
        _bounded_integer(fields["maxOutputBytes"], 1, MAX_OUTPUT_BYTES, "maxOutputBytes"),
        _bounded_integer(fields["initialBufferBytes"], 1, MAX_BUFFER_BYTES, "initialBufferBytes"),
    )
    if job.deadline_ns > now_ns + MAX_HORIZON_NS or job.initial_buffer > job.maximum_output:
        raise InvalidDescriptor("Descriptor limits are inconsistent")
    system = _absolute_path(system_root)
    for key, field in (
        ("partial", "partialOutputPath"), ("ready", "readyOutputPath"),
        ("status", "statusPath"), ("cancel", "cancellationPath"),
    ):
        expected = system / DIRECTORIES[key] / job.filenames[key]
        if _absolute_path(fields[field]) != expected:
            raise InvalidDescriptor(f"Unexpected {field}")
    return job


def read_job(queue_fd, marker_name, shared_root, system_root):
    if not marker_name.endswith(".ready"):
        raise InvalidDescriptor("Expected a ready marker")
    job_id = _identifier(marker_name[:-6], JOB_ID, "jobId")
    marker = open_regular(queue_fd, marker_name)
    try:
        if os.fstat(marker).st_size != 0:
            raise InvalidDescriptor("Ready marker must be empty")
    finally:
        os.close(marker)
    descriptor = open_regular(queue_fd, job_id + ".json")
    with os.fdopen(descriptor, "rb") as handle:
        raw = handle.read(MAX_DESCRIPTOR_BYTES + 1)
    return parse_job(raw, marker_name, shared_root, system_root, time.time_ns())
