"""Where an account's AWS session comes from.

Two deploy modes (``DEPLOY_MODE``):

* ``local``: profiles in the AWS config file (``~/.aws/config``, or
  ``AWS_CONFIG_FILE``). SSO, SAML-tool credentials, static keys,
  ``credential_process`` and role chaining all resolve through boto3 itself.
  The collector never starts a login.
* ``server``: the process identity (EKS IRSA or Pod Identity, an instance
  profile) assumes the read-only role named
  ``AWS_ROLE_NAME`` in each account, its own account included. With an empty
  ``AWS_ROLE_NAME`` (web identity) it assumes nothing and reads only the
  account its own role is in.

A session that cannot be opened is a :class:`SessionError` with a kind and a
hint. Neither carries the provider's error text, which can echo request data.
"""
from __future__ import annotations

import logging
import os
import re
import boto3
import botocore.session
from botocore.credentials import DeferredRefreshableCredentials
from botocore.exceptions import (
    BotoCoreError,
    ClientError,
    CredentialRetrievalError,
    NoCredentialsError,
    PartialCredentialsError,
    ProfileNotFound,
    SSOError,
    SSOTokenLoadError,
    TokenRetrievalError,
    UnauthorizedSSOTokenError,
)

from common.collector_status import ONE_ACCOUNT_CHOSEN_PROFILE, ONE_ACCOUNT_DEFAULT_PROFILE

from .fetch import AccountSession, _resolve_account_alias
from .permissions import DENIED_CODES

logger = logging.getLogger(__name__)

DEPLOY_LOCAL = "local"
DEPLOY_SERVER = "server"
ROLE_SESSION_NAME = "kladograph"
ASSUME_SECONDS = 3600

# Session states. ``ok`` is set by the run, the rest by :class:`SessionError`.
OK = "ok"
NEEDS_LOGIN = "needs_login"
DENIED = "denied"
NO_PROFILE = "no_profile"
NO_SAMPLES = "no_samples"
FAILED = "failed"

_LOGIN_CODES = {
    "ExpiredToken",
    "ExpiredTokenException",
    "InvalidClientTokenId",
    "RequestExpired",
    "UnrecognizedClientException",
    # SSO portal (GetRoleCredentials): the cached SSO token is no longer valid.
    "UnauthorizedException",
}
# Settings that give a profile credentials without naming its account.
_CREDENTIAL_KEYS = ("aws_access_key_id", "credential_process")
_ACCOUNT_ID = re.compile(r"^\d{12}$")
_ARN_ACCOUNT = re.compile(r"^arn:aws[a-z-]*:iam::(\d{12}):")
# The role behind an assumed-role identity (IRSA, Pod Identity, instance profile).
_ASSUMED_ROLE = re.compile(r"^arn:aws[a-z-]*:sts::(\d{12}):assumed-role/([^/]+)/")


class SessionError(Exception):
    def __init__(
        self,
        account_id: str,
        kind: str,
        hint: str,
        source: str = "",
        *,
        sso_session: str = "",
        cause: str = "",
    ) -> None:
        super().__init__(f"{account_id}: {kind}")
        self.account_id = account_id
        self.kind = kind
        self.hint = hint
        # A profile name or a role ARN. Never a credential.
        self.source = source
        # The profile's sso-session: one login covers every account in it.
        self.sso_session = sso_session
        # Exception class and error code, for the log. Never the message.
        self.cause = cause


def _cause(exc: Exception) -> str:
    if isinstance(exc, ClientError):
        return f"{type(exc).__name__} {exc.response.get('Error', {}).get('Code', '')}".strip()
    return type(exc).__name__


def _error_kind(exc: Exception) -> str:
    if isinstance(exc, (SSOTokenLoadError, UnauthorizedSSOTokenError, TokenRetrievalError, SSOError)):
        return NEEDS_LOGIN
    if isinstance(exc, (NoCredentialsError, PartialCredentialsError, CredentialRetrievalError)):
        return NEEDS_LOGIN
    if isinstance(exc, ProfileNotFound):
        return NO_PROFILE
    if isinstance(exc, ClientError):
        code = exc.response.get("Error", {}).get("Code", "")
        if code in _LOGIN_CODES:
            return NEEDS_LOGIN
        if code in DENIED_CODES:
            return DENIED
    return FAILED


class LocalSessions:
    """Profiles from the AWS config file, matched to account ids."""

    mode = DEPLOY_LOCAL

    def __init__(self, accounts: list[str] | None = None, default_profile: str = "") -> None:
        self.accounts = accounts
        self.default_profile = default_profile
        self._profiles: dict[str, str] | None = None
        self._sso_profiles: set[str] = set()
        # Profile -> its sso-session name and SSO role, from the config file.
        self._sso_session: dict[str, str] = {}
        self._sso_role: dict[str, str] = {}
        self._unmapped: list[str] = []
        # Unmapped profiles that have credentials of their own.
        self._keyed_profiles: set[str] = set()
        self._probed = False
        self._current: AccountSession | None = None
        self._config_checked = False

    def _list_from_config(self) -> None:
        """No list, no chosen profile, no default credentials: use every
        account the config file names. Reads files only, so it can run before
        a sign-in."""
        if self.accounts is not None or self.default_profile or self._config_checked:
            return
        self._config_checked = True
        try:
            if botocore.session.Session().get_credentials() is not None:
                return
        except BotoCoreError:
            # A default profile is there but broken: report it, do not go around it.
            return
        ids = sorted(a for a in self._load_profiles() if _ACCOUNT_ID.match(a))
        if ids:
            logger.info("No account list and no default credentials; using the %d account(s) in the AWS config", len(ids))
            self.accounts = ids

    def account_ids(self) -> list[str]:
        """The accounts file, else the account the default profile opens, else
        every account in the AWS config."""
        self._list_from_config()
        if self.accounts is not None:
            return list(self.accounts)
        self._current = self.current()
        return [self._current.account_id]

    def one_account_reason(self) -> str | None:
        """Why only one account is collected, as an alert kind. None when an
        account list says so, or when the AWS config has no other account.
        Valid after :meth:`account_ids`. Reads files only."""
        if self.accounts is not None or self._current is None:
            return None
        named = {a for a in self._load_profiles() if _ACCOUNT_ID.match(a)}
        # A profile that does not state its account may open another one.
        unnamed = self._keyed_profiles - {self.default_profile or "default"}
        if not unnamed and not named - {self._current.account_id}:
            return None
        return ONE_ACCOUNT_CHOSEN_PROFILE if self.default_profile else ONE_ACCOUNT_DEFAULT_PROFILE

    def current(self) -> AccountSession:
        """The account the default profile (or ``AWS_PROFILE``) resolves to."""
        profile = self.default_profile or None
        try:
            session = boto3.session.Session(profile_name=profile)
            account_id = session.client("sts").get_caller_identity()["Account"]
        except (BotoCoreError, ClientError) as exc:
            name = profile or "default"
            # Nothing to log in to: say what to set instead.
            if isinstance(exc, (NoCredentialsError, ProfileNotFound)):
                raise SessionError(
                    "current", NO_PROFILE, self._no_default_hint(name), profile or "", cause=_cause(exc),
                ) from None
            kind = _error_kind(exc)
            raise SessionError(
                "current", kind, self._hint(kind, name, _cause(exc)), profile or "",
                sso_session=self._sso_session.get(name, ""), cause=_cause(exc),
            ) from None
        return AccountSession(session, account_id, _resolve_account_alias(session) or account_id)

    def session_for(self, account_id: str) -> AccountSession:
        if self._current is not None and self._current.account_id == account_id:
            return self._current
        profile = self._profile_for(account_id)
        if not profile:
            raise SessionError(
                account_id,
                NO_PROFILE,
                f"add a profile for account {account_id} to the AWS config file "
                "(sso_account_id or role_arn in that account)",
            )
        try:
            session = boto3.session.Session(profile_name=profile)
            found = session.client("sts").get_caller_identity()["Account"]
        except (BotoCoreError, ClientError) as exc:
            kind = _error_kind(exc)
            raise SessionError(
                account_id, kind, self._hint(kind, profile, _cause(exc)), profile,
                sso_session=self._sso_session.get(profile, ""), cause=_cause(exc),
            ) from None
        if found != account_id:
            raise SessionError(
                account_id,
                NO_PROFILE,
                f"profile {profile} opens account {found}, not {account_id}",
                profile,
            )
        logger.info("Account %s uses profile %s", account_id, profile)
        return AccountSession(session, account_id, _resolve_account_alias(session) or account_id)

    def login_profiles(self) -> list[str]:
        """Profiles the listed accounts use, as the config file states them.

        No STS probe: a probe needs the very credentials that may have expired.
        Without a list, the default profile, or every account in the config
        when there are no default credentials.
        """
        self._list_from_config()
        if self.accounts is None:
            return [self.default_profile or "default"]
        profiles = self._load_profiles()
        return sorted({profiles[a] for a in self.accounts if a in profiles})

    def _hint(self, kind: str, profile: str, cause: str = "") -> str:
        self._load_profiles()
        if kind == NEEDS_LOGIN:
            return self._login_hint(profile)
        if kind == DENIED:
            role = self._sso_role.get(profile)
            if role:
                return f"your SSO user has no access to role {role} in this account (profile {profile})"
            return f"profile {profile} is not allowed to open this account"
        if kind == NO_PROFILE:
            return f"profile {profile} is not in the AWS config file"
        reason = f" ({cause})" if cause else ""
        return f"profile {profile} could not be opened{reason}; see the collector log"

    @staticmethod
    def _profile_names() -> list[str]:
        """Every profile in the AWS config and credentials files."""
        try:
            return botocore.session.Session().available_profiles
        except BotoCoreError:
            return []

    def _no_default_hint(self, profile: str) -> str:
        if not self._profile_names():
            return "no AWS profile found; check that your AWS folder is mounted and readable"
        return (
            f"profile {profile} is missing from your AWS config or has no credentials; list the accounts to collect "
            "(accounts in Helm, accounts.yaml in Compose), or set the profile to use (aws.profile in Helm, AWS_PROFILE)"
        )

    def _login_hint(self, profile: str) -> str:
        self._load_profiles()
        session = self._sso_session.get(profile)
        if session:
            return f"aws sso login --sso-session {session}"
        if profile in self._sso_profiles:
            return f"aws sso login --profile {profile}"
        return f"refresh the credentials of profile {profile} (for example with your SAML login tool)"

    def _profile_for(self, account_id: str) -> str:
        profiles = self._load_profiles()
        if account_id in profiles:
            return profiles[account_id]
        self._probe_unmapped()
        return profiles.get(account_id, "")

    def _load_profiles(self) -> dict[str, str]:
        """Account id -> profile, from what the config file states."""
        if self._profiles is not None:
            return self._profiles
        self._profiles = {}
        try:
            config = botocore.session.Session().full_config.get("profiles", {})
        except BotoCoreError:
            config = {}
        for name, values in sorted(config.items()):
            if values.get("sso_account_id") or values.get("sso_session") or values.get("sso_start_url"):
                self._sso_profiles.add(name)
            if values.get("sso_session"):
                self._sso_session[name] = str(values["sso_session"])
            if values.get("sso_role_name"):
                self._sso_role[name] = str(values["sso_role_name"])
            account_id = str(values.get("sso_account_id") or "")
            if not account_id:
                match = _ARN_ACCOUNT.match(str(values.get("role_arn") or ""))
                account_id = match.group(1) if match else ""
            if account_id:
                self._profiles.setdefault(account_id, name)
            else:
                self._unmapped.append(name)
                if any(key in values for key in _CREDENTIAL_KEYS):
                    self._keyed_profiles.add(name)
        return self._profiles

    def _probe_unmapped(self) -> None:
        """Ask STS which account each remaining profile opens. Once per run."""
        if self._probed:
            return
        self._probed = True
        for name in self._unmapped:
            try:
                found = boto3.session.Session(profile_name=name).client("sts").get_caller_identity()["Account"]
            except (BotoCoreError, ClientError):
                continue
            self._profiles.setdefault(found, name)  # type: ignore[union-attr]


class ServerSessions:
    """The process identity assumes a role in every account."""

    mode = DEPLOY_SERVER

    def __init__(self, accounts: list[str], role_name: str, region: str = "") -> None:
        self.accounts = accounts
        self.role_name = role_name
        self.region = region or None
        self._base = boto3.session.Session(region_name=self.region)
        self._base_account: str | None = None
        # The role the identity already is, as (account, role name).
        self._base_role: tuple[str, str] | None = None
        # Remembered for the cycle: without an identity, every account fails alike.
        self._base_error: SessionError | None = None

    def account_ids(self) -> list[str]:
        return list(self.accounts)

    def _role_arn(self, account_id: str) -> str:
        return f"arn:aws:iam::{account_id}:role/{self.role_name}"

    def _base_identity(self) -> str:
        if self._base_error is not None:
            raise self._base_error
        if self._base_account is None:
            try:
                identity = self._base.client("sts").get_caller_identity()
                self._base_account = identity["Account"]
                match = _ASSUMED_ROLE.match(str(identity.get("Arn") or ""))
                self._base_role = (match.group(1), match.group(2)) if match else None
            except (BotoCoreError, ClientError) as exc:
                self._base_error = SessionError(
                    "service",
                    _error_kind(exc),
                    "the service identity has no credentials; check the service account "
                    "role annotation or the pod identity association",
                )
                raise self._base_error from None
        return self._base_account

    def session_for(self, account_id: str) -> AccountSession:
        try:
            self._base_identity()
        except SessionError as exc:
            raise SessionError(account_id, exc.kind, exc.hint) from None
        if not self.role_name:
            return self._own_identity(account_id)
        role_arn = self._role_arn(account_id)
        if self._base_role == (account_id, self.role_name):
            # Already that role: a role assuming itself needs its own ARN in
            # its trust policy, which a web identity trust does not have.
            logger.info("Account %s uses the service identity, already role %s", account_id, role_arn)
            return AccountSession(self._base, account_id, _resolve_account_alias(self._base) or account_id)
        session = self._assumed(role_arn)
        try:
            session.client("sts").get_caller_identity()
        except (BotoCoreError, ClientError) as exc:
            kind = _error_kind(exc)
            cause = _cause(exc)
            hint = (
                f"create {role_arn} trusting the service identity, and allow the identity to assume it"
                if kind in (DENIED, FAILED)
                else "the service identity has no valid credentials"
            )
            raise SessionError(account_id, kind, hint, role_arn, cause=cause) from None
        logger.info("Account %s uses role %s", account_id, role_arn)
        return AccountSession(session, account_id, _resolve_account_alias(session) or account_id)

    def _own_identity(self, account_id: str) -> AccountSession:
        """Web identity: the service account's role is the read-only role."""
        if account_id != self._base_account:
            raise SessionError(
                account_id,
                DENIED,
                f"with no role name set, the collector reads only account {self._base_account}, "
                "the one its service account role is in; set the role name to assume a role "
                "in other accounts",
            )
        logger.info("Account %s uses the service identity directly", account_id)
        return AccountSession(self._base, account_id, _resolve_account_alias(self._base) or account_id)

    def _assumed(self, role_arn: str) -> boto3.session.Session:
        sts = self._base.client("sts")

        def refresh() -> dict[str, str]:
            creds = sts.assume_role(
                RoleArn=role_arn,
                RoleSessionName=ROLE_SESSION_NAME,
                DurationSeconds=ASSUME_SECONDS,
            )["Credentials"]
            return {
                "access_key": creds["AccessKeyId"],
                "secret_key": creds["SecretAccessKey"],
                "token": creds["SessionToken"],
                "expiry_time": creds["Expiration"].isoformat(),
            }

        core = botocore.session.Session()
        # Refreshed before expiry, so a long scan keeps working.
        core._credentials = DeferredRefreshableCredentials(refresh_using=refresh, method="assume-role")
        return boto3.session.Session(botocore_session=core, region_name=self.region)


def _drop_empty_profile_env() -> None:
    """An empty ``AWS_PROFILE`` means no profile. botocore reads it as a
    profile named "", which does not exist. Compose passes it empty when the
    user sets none."""
    for name in ("AWS_PROFILE", "AWS_DEFAULT_PROFILE"):
        if name in os.environ and not os.environ[name].strip():
            del os.environ[name]


def make_sessions(
    mode: str,
    accounts: list[str] | None,
    *,
    profile: str = "",
    region: str = "",
    role_name: str = "",
) -> LocalSessions | ServerSessions:
    _drop_empty_profile_env()
    if mode == DEPLOY_SERVER:
        if accounts is None:
            raise SystemExit("Server mode needs an accounts file (ACCOUNTS_FILE)")
        return ServerSessions(accounts, role_name, region)
    if mode != DEPLOY_LOCAL:
        raise SystemExit(f"Unknown deploy mode {mode!r}; use local or server")
    return LocalSessions(accounts, profile)
