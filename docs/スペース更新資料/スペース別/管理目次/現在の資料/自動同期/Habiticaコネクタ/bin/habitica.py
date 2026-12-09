#!/usr/bin/env python3
"""Habitica API v3 helper for the custom.habitica connector.

The API token comes from the registered connection through
dynamic_credentials.py (sent as the x-api-key header). The User ID is a
public identifier, not a secret. It is read from ../user_id.txt beside
this connector's folder and sent as the x-api-user header. Habitica also
requires an x-client header, built here as "<user-id>-Muse".

Habitica rate limit: 30 requests per 60 seconds per user. Keep calls
spaced out.

Commands:
  user                          Account and stats (GET /api/v3/user)
  tasks                         All tasks: habits, dailies, todos, rewards
  tasks --type dailys           Only one kind (habits, dailys, todos, rewards)
  score --task TASK_ID --direction up|down   Score a habit or check a daily/todo
  create --text TEXT [--notes TEXT] [--date YYYY-MM-DD]   Create a To Do
  move --task TASK_ID --to POSITION   Move a task to a position in its list order
  update --task TASK_ID [--text TEXT] [--notes TEXT]   Update a task's fields
  delete --task TASK_ID         Delete a task
  create-daily --text TEXT [--notes TEXT] [--repeat m,t,w,th,f,s,su] [--start-date YYYY-MM-DD]   Create a Daily
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

BASE = "https://habitica.com/api/v3"
PROVIDER = "custom.habitica"
HOSTS = ["habitica.com"]
USER_ID_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "user_id.txt")


def load_user_id():
    try:
        with open(USER_ID_FILE) as f:
            uid = f.read().strip()
    except OSError:
        uid = ""
    if not uid:
        print(json.dumps({"error": "user_id_missing",
                          "detail": "Habitica User ID is not set yet. It belongs in user_id.txt beside the connector folder."}),
              file=sys.stderr)
        raise SystemExit(2)
    return uid


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def call(method, path, payload=None):
    uid = load_user_id()
    data = None
    headers = {"x-api-user": uid, "x-client": f"{uid}-Muse"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    add_surrogate_to_request(request, PROVIDER, allowed_hosts=HOSTS)
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(request, timeout=30) as response:
            return read_json_response(response)
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")
        print(json.dumps({"error": exc.code, "detail": detail}), file=sys.stderr)
        raise SystemExit(1)


def main():
    parser = argparse.ArgumentParser(description="Habitica API v3 helper")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("user")

    p = sub.add_parser("tasks")
    p.add_argument("--type", choices=["habits", "dailys", "todos", "rewards", "completedTodos"])

    p = sub.add_parser("score")
    p.add_argument("--task", required=True)
    p.add_argument("--direction", required=True, choices=["up", "down"])

    p = sub.add_parser("create")
    p.add_argument("--text", required=True)
    p.add_argument("--notes")
    p.add_argument("--date")

    p = sub.add_parser("move")
    p.add_argument("--task", required=True)
    p.add_argument("--to", required=True, type=int)

    p = sub.add_parser("update")
    p.add_argument("--task", required=True)
    p.add_argument("--text")
    p.add_argument("--notes")

    p = sub.add_parser("delete")
    p.add_argument("--task", required=True)

    p = sub.add_parser("create-daily")
    p.add_argument("--text", required=True)
    p.add_argument("--notes")
    p.add_argument("--repeat", default="")
    p.add_argument("--start-date")

    args = parser.parse_args()

    if args.command == "user":
        result = call("GET", "/user")
    elif args.command == "tasks":
        path = "/tasks/user"
        if args.type:
            path += f"?type={args.type}"
        result = call("GET", path)
    elif args.command == "score":
        # An empty JSON body keeps a Content-Length header on the POST;
        # without one the API front end rejects it with 411 (found 2026-11-03).
        result = call("POST", f"/tasks/{args.task}/score/{args.direction}", payload={})
    elif args.command == "create":
        payload = {"text": args.text, "type": "todo"}
        if args.notes:
            payload["notes"] = args.notes
        if args.date:
            payload["date"] = args.date
        result = call("POST", "/tasks/user", payload=payload)
    elif args.command == "move":
        # Same empty-body requirement as score: without a body there is no
        # Content-Length header and the API front end returns 411.
        result = call("POST", f"/tasks/{args.task}/move/to/{args.to}", payload={})
    elif args.command == "update":
        payload = {}
        if args.text:
            payload["text"] = args.text
        if args.notes:
            payload["notes"] = args.notes
        if not payload:
            parser.error("update needs --text or --notes")
        result = call("PUT", f"/tasks/{args.task}", payload=payload)
    elif args.command == "delete":
        result = call("DELETE", f"/tasks/{args.task}")
    elif args.command == "create-daily":
        keys = ["m", "t", "w", "th", "f", "s", "su"]
        chosen = {part.strip() for part in args.repeat.split(",") if part.strip()}
        if not chosen:
            chosen = set(keys)
        payload = {
            "text": args.text,
            "type": "daily",
            "frequency": "weekly",
            "everyX": 1,
            "repeat": {key: key in chosen for key in keys},
        }
        if args.notes:
            payload["notes"] = args.notes
        if args.start_date:
            payload["startDate"] = args.start_date
        result = call("POST", "/tasks/user", payload=payload)
    else:
        parser.error("unknown command")

    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
