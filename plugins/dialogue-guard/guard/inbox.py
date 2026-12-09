"""The inbox: files that something outside the session drops into inbox/, delivered with the next prompt."""
import os

from . import events, files


def take_inbox():
    """Take every message out of inbox/: return the texts in file-name order and delete the files.

    A file that cannot be read or deleted is left where it is, with an error event; the others are
    still delivered."""
    messages = []
    for name in sorted(os.listdir(files.INBOX_DIR)):
        path = os.path.join(files.INBOX_DIR, name)
        if name.startswith(".") or not os.path.isfile(path):
            continue
        try:
            with open(path, encoding="utf-8", errors="ignore") as file:
                body = file.read().strip()
            os.remove(path)
        except OSError as problem:
            events.error("inbox", f"{name}: {problem}")
            continue
        if body:
            messages.append(body)
            events.inbox_delivered(name, body)
    return messages
