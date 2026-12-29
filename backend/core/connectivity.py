"""Telling "this machine has no internet" apart from "this post can't be
analyzed". The first must never cost a queued post its place: see
main.py's _queue_if_unreachable() and api_common.queue_worker()."""

import socket

# Any one answering means online. Host names, not IPs: a dead DNS resolver
# is as offline as no link at all.
_PROBE_HOSTS = ("www.instagram.com", "www.google.com")


def is_online(timeout: float = 5.0) -> bool:
    for host in _PROBE_HOSTS:
        try:
            socket.create_connection((host, 443), timeout=timeout).close()
            return True
        except OSError:
            continue
    return False


def is_connection_error(error) -> bool:
    """Whether an exception, or what it was raised from, means the server was
    never reached (DNS, refused, timeout) rather than that it said no."""
    import requests

    types = (ConnectionError, TimeoutError, socket.gaierror,
             requests.exceptions.ConnectionError, requests.exceptions.Timeout,
             requests.exceptions.ChunkedEncodingError)
    seen = set()
    while error is not None and id(error) not in seen:
        if isinstance(error, types):
            return True
        seen.add(id(error))
        error = error.__cause__
    return False
