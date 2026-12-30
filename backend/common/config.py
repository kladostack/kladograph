"""Environment-driven configuration shared by the collector and API.

All settings are read from environment variables (or a local ``.env`` file), so
the exact same code runs on a laptop, in a container, and in a cluster.
"""
from __future__ import annotations

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def _split_csv(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


def _parse_aliases(value: str) -> dict[str, str]:
    """Parse "id:alias,id:alias" into {id: alias}."""
    out: dict[str, str] = {}
    for item in _split_csv(value):
        acct, _, alias = item.partition(":")
        acct, alias = acct.strip(), alias.strip()
        if acct and alias:
            out[acct] = alias
    return out


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- Memgraph (Bolt) ---
    memgraph_uri: str = Field(default="bolt://localhost:7687", alias="MEMGRAPH_URI")
    memgraph_username: str = Field(default="", alias="MEMGRAPH_USERNAME")
    memgraph_password: str = Field(default="", alias="MEMGRAPH_PASSWORD")
    # Client-side cap, in seconds, sent with every query. Memgraph aborts the
    # transaction when it is exceeded. 0 uses the server's own limit only.
    memgraph_query_timeout_seconds: float = Field(
        default=300, alias="MEMGRAPH_QUERY_TIMEOUT_SECONDS"
    )

    # --- AWS ---
    # Stored as raw strings and parsed via properties below. pydantic-settings
    # tries to JSON-decode list-typed fields from env, which breaks on plain
    # comma-separated values like "eu-central-1,eu-west-1"; strings avoid that.
    aws_regions_raw: str = Field(default="eu-central-1", alias="AWS_REGIONS")
    # Optional named profile. boto3 reads AWS_PROFILE from the process env on its
    # own, but not from our .env, so we surface it here and pass it explicitly.
    aws_profile: str = Field(default="", alias="AWS_PROFILE")
    # Server mode: the read-only role assumed in every listed account.
    aws_role_name: str = Field(default="NetworkMapReadOnly", alias="AWS_ROLE_NAME")
    # Local mode: how long a cycle waits for an SSO sign-in started from the
    # map before it collects the other accounts. 0 turns the sign-in off.
    aws_sso_login_wait_seconds: int = Field(default=600, alias="AWS_SSO_LOGIN_WAIT_SECONDS")
    # Local mode: the collector's own SSO token cache. ~/.aws is only read;
    # empty means ~/.cache/kladograph/sso.
    aws_sso_cache_dir: str = Field(default="", alias="AWS_SSO_CACHE_DIR")
    # Optional "accountId:alias,accountId:alias" map so shared resources owned by
    # another account (e.g. a shared TGW) can be labelled with a readable alias.
    account_aliases_raw: str = Field(default="", alias="ACCOUNT_ALIASES")
    # Also collect network ACLs and security groups with their rules. Off makes
    # none of those calls, and the next scan of each account removes what an
    # earlier scan stored.
    collect_security_rules: bool = Field(default=False, alias="COLLECT_SECURITY_RULES")
    # Direct Connect circuits, interfaces, and gateways. Off makes none of those
    # calls, reads none of their sample files, and the next scan of each account
    # removes what is stored, so the map looks as if there were none.
    collect_direct_connect: bool = Field(default=True, alias="COLLECT_DIRECT_CONNECT")

    # --- Collector ---
    # 0 is manual: the collector waits for Collect now in the map.
    scan_interval_seconds: int = Field(default=10800, ge=0, alias="SCAN_INTERVAL_SECONDS")
    # local: profiles in the AWS config file. server: the process identity
    # (the pod's IAM role) assumes a role in every listed account.
    deploy_mode: str = Field(default="local", alias="DEPLOY_MODE")
    # Relative paths resolve against the working directory of the process.
    accounts_file: str = Field(default="accounts.yaml", alias="ACCOUNTS_FILE")
    samples_dir: str = Field(default=".local/aws-resource-samples", alias="SAMPLES_DIR")

    # --- API ---
    api_host: str = Field(default="0.0.0.0", alias="API_HOST")
    api_port: int = Field(default=8000, alias="API_PORT")
    cors_origins_raw: str = Field(default="http://localhost:5173", alias="CORS_ORIGINS")
    # false: every /settings/ path answers 403 and the settings open read only.
    allow_settings_writes: bool = Field(default=True, alias="SETTINGS_WRITES")

    @property
    def aws_regions(self) -> list[str]:
        return _split_csv(self.aws_regions_raw)

    @property
    def cors_origins(self) -> list[str]:
        return _split_csv(self.cors_origins_raw)

    @property
    def account_aliases(self) -> dict[str, str]:
        return _parse_aliases(self.account_aliases_raw)

    @property
    def memgraph_auth(self) -> tuple[str, str] | None:
        """neo4j driver auth tuple, or ``None`` when no auth is configured."""
        if self.memgraph_username or self.memgraph_password:
            return (self.memgraph_username, self.memgraph_password)
        return None


@lru_cache
def get_settings() -> Settings:
    return Settings()
