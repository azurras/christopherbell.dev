"""Limit the AMD64 media subprocess to its inherited files and runtime."""

import ctypes
import os
import platform


CREATE_RULESET = 444
ADD_RULE = 445
RESTRICT_SELF = 446
RULESET_VERSION = 1
PATH_BENEATH = 1
SET_NO_NEW_PRIVILEGES = 38
EXECUTE = 1 << 0
READ_FILE = 1 << 2
READ_DIRECTORY = 1 << 3


class PathRule(ctypes.Structure):
    _pack_ = 1
    _fields_ = [("allowed_access", ctypes.c_uint64), ("parent_fd", ctypes.c_int32)]


def checked(result):
    if result < 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))
    return result


def restrict_media_process(executable):
    if platform.machine() != "x86_64":
        raise RuntimeError("The pinned Linux media image requires AMD64")
    libc = ctypes.CDLL(None, use_errno=True)
    abi = checked(libc.syscall(CREATE_RULESET, None, 0, RULESET_VERSION))
    if abi < 3:
        raise RuntimeError("The media worker requires Landlock ABI 3 or later")
    handled = ctypes.c_uint64((1 << 15) - 1)
    ruleset = checked(libc.syscall(CREATE_RULESET, ctypes.byref(handled), ctypes.sizeof(handled), 0))
    try:
        for path, rights in (
            (executable, EXECUTE | READ_FILE),
            ("/usr/lib", EXECUTE | READ_FILE | READ_DIRECTORY),
            ("/usr/lib64", EXECUTE | READ_FILE | READ_DIRECTORY),
            ("/etc/ld.so.cache", READ_FILE),
        ):
            parent = os.open(path, os.O_PATH | os.O_CLOEXEC)
            try:
                rule = PathRule(rights, parent)
                checked(libc.syscall(ADD_RULE, ruleset, PATH_BENEATH, ctypes.byref(rule), 0))
            finally:
                os.close(parent)
        checked(libc.prctl(SET_NO_NEW_PRIVILEGES, 1, 0, 0, 0))
        checked(libc.syscall(RESTRICT_SELF, ruleset, 0))
    finally:
        os.close(ruleset)
