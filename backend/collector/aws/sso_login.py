"""Sign in to IAM Identity Center (SSO) sessions from the map, in local mode.

When the cached token of an ``[sso-session]`` is missing and can no longer be
refreshed, the collector starts the device authorization the AWS CLI uses
(``aws sso login --use-device-code``) and publishes the sign-in link in the
collector status. The user opens it and approves in a browser; the collector
then writes the token, in the AWS CLI's file format, to its own SSO cache
(``sso_cache``), so later cycles reuse it. ``~/.aws`` is never written.

The access token, refresh token and client secret go only into that cache.
They never reach the graph, the collector status, the API or the log. The
status carries the session name, the verification link and the user code.

Profiles without an ``sso_session`` (legacy SSO, SAML tools, keys) are not
handled here: they keep their command hint.
"""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Iterable

import boto3
import botocore.session
from botocore import UNSIGNED
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from botocore.tokens import SSOTokenProvider
from botocore.utils import JSONFileCache, SSOTokenLoader

logger = logging.getLogger(__name__)

CLIENT_NAME = "kladograph"
DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"

Publish = Callable[[list[dict[str, Any]]], None]


@dataclass(frozen=True)
class SsoSession:
    name: str
    start_url: str
    region: str
    scopes: tuple[str, ...]
    # A profile that uses the session, to ask botocore for its token.
    profile: str


def cache_dir() -> str:
    """Where botocore reads SSO tokens: the collector's own cache once
    ``sso_cache.prepare`` ran, which every local-mode cycle does first."""
    return str(SSOTokenProvider._SSO_TOKEN_CACHE_DIR)


def sso_sessions(profiles: Iterable[str]) -> dict[str, SsoSession]:
    """The sso-sessions the given profiles use, from the AWS config file."""
    config = botocore.session.Session().full_config
    profile_config = config.get("profiles", {})
    session_config = config.get("sso_sessions", {})
    found: dict[str, SsoSession] = {}
    for profile in profiles:
        name = profile_config.get(profile, {}).get("sso_session")
        values = session_config.get(name or "", {})
        if not name or name in found or not values.get("sso_start_url") or not values.get("sso_region"):
            continue
        scopes = tuple(s.strip() for s in str(values.get("sso_registration_scopes", "")).split(",") if s.strip())
        found[name] = SsoSession(name, values["sso_start_url"], values["sso_region"], scopes, profile)
    return found


def needs_login(session: SsoSession) -> bool:
    """True when the cached token is missing and cannot be refreshed."""
    try:
        core = botocore.session.Session(profile=session.profile)
        token = SSOTokenProvider(core, profile_name=session.profile).load_token()
        if token is None:
            return True
        # Refreshes with the cached refresh token when the access token expired.
        token.get_frozen_token()
        return False
    except (BotoCoreError, ClientError):
        return True


@dataclass
class PendingLogin:
    session: SsoSession
    client: Any = field(repr=False)
    client_id: str = field(repr=False)
    client_secret: str = field(repr=False)
    registration_expires_at: int = field(repr=False)
    device_code: str = field(repr=False)
    user_code: str
    url: str
    expires_at: float
    interval: int

    def public(self) -> dict[str, Any]:
        """What the status shows: no token, no client secret, no device code."""
        return {
            "ssoSession": self.session.name,
            "url": self.url,
            "userCode": self.user_code,
            "expiresAt": int(self.expires_at * 1000),
        }


class LoginEnded(Exception):
    """The user denied the request, or the code expired."""


def start(session: SsoSession, *, now: Callable[[], float] = time.time) -> PendingLogin:
    # These calls are unsigned: no credential lookup, which could be the very
    # credentials that expired (or wait on instance metadata).
    client = boto3.client("sso-oidc", region_name=session.region, config=Config(signature_version=UNSIGNED))
    register: dict[str, Any] = {"clientName": CLIENT_NAME, "clientType": "public"}
    if session.scopes:
        register["scopes"] = list(session.scopes)
    registration = client.register_client(**register)
    auth = client.start_device_authorization(
        clientId=registration["clientId"],
        clientSecret=registration["clientSecret"],
        startUrl=session.start_url,
    )
    return PendingLogin(
        session=session,
        client=client,
        client_id=registration["clientId"],
        client_secret=registration["clientSecret"],
        registration_expires_at=int(registration["clientSecretExpiresAt"]),
        device_code=auth["deviceCode"],
        user_code=auth["userCode"],
        url=auth.get("verificationUriComplete") or auth["verificationUri"],
        expires_at=now() + int(auth["expiresIn"]),
        interval=max(1, int(auth.get("interval", 5))),
    )


def poll(pending: PendingLogin) -> dict[str, Any] | None:
    """The token response once approved, None while the user has not answered."""
    client = pending.client
    try:
        return client.create_token(
            grantType=DEVICE_GRANT,
            deviceCode=pending.device_code,
            clientId=pending.client_id,
            clientSecret=pending.client_secret,
        )
    except client.exceptions.AuthorizationPendingException:
        return None
    except client.exceptions.SlowDownException:
        pending.interval += 5
        return None
    except (client.exceptions.ExpiredTokenException, client.exceptions.AccessDeniedException) as exc:
        raise LoginEnded(type(exc).__name__) from None


def _iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def save(pending: PendingLogin, response: dict[str, Any], directory: str | None = None) -> None:
    """Write the token where the AWS CLI and botocore look for it."""
    now = datetime.now(timezone.utc)
    token = {
        "startUrl": pending.session.start_url,
        "region": pending.session.region,
        "accessToken": response["accessToken"],
        "expiresAt": _iso(now + timedelta(seconds=int(response["expiresIn"]))),
        "clientId": pending.client_id,
        "clientSecret": pending.client_secret,
        "registrationExpiresAt": _iso(datetime.fromtimestamp(pending.registration_expires_at, timezone.utc)),
    }
    if response.get("refreshToken"):
        token["refreshToken"] = response["refreshToken"]
    loader = SSOTokenLoader(cache=JSONFileCache(directory or cache_dir()))
    loader.save_token(pending.session.start_url, token, session_name=pending.session.name)


def sign_in(
    sessions: Iterable[SsoSession],
    publish: Publish,
    wait_seconds: int,
    *,
    directory: str | None = None,
    sleep: Callable[[float], None] = time.sleep,
    now: Callable[[], float] = time.time,
) -> set[str]:
    """Start a sign-in per session, publish the links, wait for approval.

    Returns the names of the sessions signed in. Waits at most ``wait_seconds``
    (and never past a code's own expiry), then carries on: the collector
    collects what it can, and a session still pending is retried next cycle.
    """
    pending: list[PendingLogin] = []
    for session in sessions:
        try:
            login = start(session, now=now)
        except (BotoCoreError, ClientError) as exc:
            logger.warning("Could not start the sign-in for SSO session %s (%s)", session.name, type(exc).__name__)
            continue
        logger.warning(
            "SSO session %s needs a sign-in: open %s and confirm code %s (or run aws sso login --sso-session %s)",
            session.name,
            login.url,
            login.user_code,
            session.name,
        )
        pending.append(login)
    if not pending:
        return set()

    done: set[str] = set()
    deadline = now() + max(0, wait_seconds)
    publish([p.public() for p in pending])
    try:
        while pending and now() < deadline:
            sleep(min(p.interval for p in pending))
            changed = False
            for login in list(pending):
                try:
                    response = None if now() >= login.expires_at else poll(login)
                    if response is None and now() < login.expires_at:
                        continue
                except LoginEnded as exc:
                    logger.warning("Sign-in for SSO session %s ended (%s)", login.session.name, exc)
                    response = None
                except (BotoCoreError, ClientError) as exc:
                    logger.warning("Sign-in for SSO session %s failed (%s)", login.session.name, type(exc).__name__)
                    response = None
                if response is not None:
                    save(login, response, directory)
                    done.add(login.session.name)
                    logger.info("Signed in to SSO session %s", login.session.name)
                pending.remove(login)
                changed = True
            if changed:
                publish([p.public() for p in pending])
    finally:
        if pending:
            logger.warning(
                "Stopped waiting for sign-in to %s; collecting the other accounts",
                ", ".join(p.session.name for p in pending),
            )
            publish([])
    return done
