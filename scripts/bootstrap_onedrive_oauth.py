"""Authorize OneDrive Personal and store the renewable token in GitHub Secrets.

Prerequisite: register a public-client Microsoft application that supports
personal Microsoft accounts and grant delegated Files.ReadWrite.AppFolder.
This script never prints or writes the refresh token to disk.
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import time
from typing import Any

import requests


DEVICE_CODE_URL = "https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode"
TOKEN_URL = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"
GRAPH_APP_ROOT = "https://graph.microsoft.com/v1.0/me/drive/special/approot"
SCOPES = "offline_access Files.ReadWrite.AppFolder"


def post_json(url: str, data: dict[str, str]) -> dict[str, Any]:
    response = requests.post(url, data=data, timeout=30)
    payload = response.json()
    if response.status_code >= 300:
        raise RuntimeError(
            f"Microsoft identity HTTP {response.status_code}: "
            f"{payload.get('error_description', payload.get('error', 'request failed'))}"
        )
    return payload


def acquire_device_token(client_id: str) -> dict[str, Any]:
    flow = post_json(DEVICE_CODE_URL, {"client_id": client_id, "scope": SCOPES})
    print(flow.get("message") or (
        f"Open {flow['verification_uri']} and enter code {flow['user_code']}"
    ))
    interval = int(flow.get("interval", 5))
    deadline = time.monotonic() + int(flow.get("expires_in", 900))

    while time.monotonic() < deadline:
        response = requests.post(
            TOKEN_URL,
            data={
                "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
                "client_id": client_id,
                "device_code": str(flow["device_code"]),
            },
            timeout=30,
        )
        payload = response.json()
        if response.status_code < 300 and payload.get("access_token"):
            return payload
        error = payload.get("error")
        if error == "authorization_pending":
            time.sleep(interval)
            continue
        if error == "slow_down":
            interval += 5
            time.sleep(interval)
            continue
        raise RuntimeError(
            f"Microsoft device authorization failed: "
            f"{payload.get('error_description', error)}"
        )
    raise RuntimeError("Microsoft device authorization expired before completion.")


def verify_app_root(access_token: str) -> dict[str, Any]:
    response = requests.get(
        GRAPH_APP_ROOT,
        headers={"Authorization": f"Bearer {access_token}", "Accept": "application/json"},
        timeout=30,
    )
    if response.status_code >= 300:
        raise RuntimeError(
            f"OneDrive app-folder verification failed with HTTP {response.status_code}: "
            f"{response.text[:300]}"
        )
    return response.json()


def save_to_github(repo: str, client_id: str, refresh_token: str) -> None:
    gh = shutil.which("gh")
    if not gh:
        raise RuntimeError("GitHub CLI (gh) is required and must be authenticated.")
    subprocess.run(
        [gh, "variable", "set", "MS_CLIENT_ID", "--repo", repo, "--body", client_id],
        check=True,
    )
    subprocess.run(
        [gh, "secret", "set", "ONEDRIVE_REFRESH_TOKEN", "--repo", repo],
        input=refresh_token,
        text=True,
        check=True,
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--client-id", required=True, help="Microsoft application client ID")
    parser.add_argument("--repo", default="PradhanArpan/WIM")
    args = parser.parse_args()

    token = acquire_device_token(args.client_id)
    refresh_token = token.get("refresh_token")
    if not refresh_token:
        raise RuntimeError("Microsoft did not issue a refresh token; offline_access is required.")
    app_root = verify_app_root(str(token["access_token"]))
    save_to_github(args.repo, args.client_id, str(refresh_token))
    print(f"OneDrive app folder verified: {app_root.get('name', 'approot')}")
    print("Stored MS_CLIENT_ID as a GitHub variable and the refresh token as a secret.")
    print("No token value was printed or written to disk.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)
