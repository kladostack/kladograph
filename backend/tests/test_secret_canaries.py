"""Marker secrets in the AWS responses reach neither a sample file nor a log.

The scan, the feed, and the API need a database: integration/test_secret_canaries.py.
"""
from __future__ import annotations

import logging
from pathlib import Path

import pytest

from collector.aws import modes, permissions
from collector.aws.sample_fields import KEEP, PLAIN_TYPES
from collector.aws.samples import SampleSink
from common.config import get_settings

from canary import ACCOUNT, MARKER, REGION, VPN_ID, Aws

DIRECT_CONNECT_TYPES = (
    "DirectConnectConnection",
    "DirectConnectLag",
    "DirectConnectVif",
    "DirectConnectGateway",
    "DirectConnectGatewayAssociation",
)


@pytest.fixture
def aws(monkeypatch, tmp_path):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    monkeypatch.setenv("AWS_CONFIG_FILE", str(tmp_path / "none"))
    monkeypatch.setenv("SAMPLES_DIR", str(tmp_path / "samples"))
    monkeypatch.setenv("AWS_REGIONS", REGION)
    get_settings.cache_clear()
    stub = Aws()
    monkeypatch.setattr(modes, "live_sessions", lambda _settings: stub.source())
    yield stub
    get_settings.cache_clear()


@pytest.fixture
def debug_logs(caplog):
    """The levels a collector run with ``--log-level DEBUG`` has."""
    from collector.__main__ import configure_logging

    core = logging.getLogger("botocore")
    saved = core.level
    configure_logging("DEBUG")
    caplog.set_level(logging.DEBUG)
    yield caplog
    core.setLevel(saved)


def test_a_dump_holds_no_marker(aws: Aws, debug_logs, tmp_path: Path) -> None:
    report = modes.dump_cycle()
    assert report.accounts[ACCOUNT]["state"] == "ok"
    assert any(MARKER.encode() in body for body in aws.sent)
    files = {p.name: p.read_text(encoding="utf-8") for p in (tmp_path / "samples").iterdir()}
    assert any(VPN_ID in name for name in files)
    assert [name for name, text in files.items() if MARKER in name + text] == []
    assert debug_logs.records and MARKER not in debug_logs.text


def test_the_dump_holds_every_direct_connect_type_without_its_secrets(aws: Aws, tmp_path: Path) -> None:
    modes.dump_cycle()
    assert {c for c in aws.calls if c.startswith("directconnect:")} == {
        f"directconnect:{name}" for name in permissions.ACTIONS if permissions.ACTIONS[name].startswith("directconnect:")
    }
    files = {p.name: p.read_text(encoding="utf-8") for p in (tmp_path / "samples").iterdir()}
    for resource_type in DIRECT_CONNECT_TYPES:
        texts = [text for name, text in files.items() if name.startswith(f"{ACCOUNT}-{resource_type}-")]
        assert texts and not any(MARKER in text for text in texts), resource_type


def test_an_unfiltered_direct_connect_item_loses_its_secrets_too(aws: Aws, tmp_path: Path) -> None:
    # The keep-list alone: a client that was never filtered.
    client = aws.boto.client("directconnect", region_name=REGION)
    items = {
        "DirectConnectVif": client.describe_virtual_interfaces()["virtualInterfaces"][0],
        "DirectConnectConnection": client.describe_connections()["connections"][0],
        "DirectConnectLag": client.describe_lags()["lags"][0],
    }
    sink = SampleSink(ACCOUNT, tmp_path / "samples")
    for resource_type, item in items.items():
        assert MARKER in repr(item)
        sink.record(resource_type, "placeholder", REGION, item)
    texts = [p.read_text(encoding="utf-8") for p in (tmp_path / "samples").iterdir()]
    assert len(texts) == len(items) and not any(MARKER in text for text in texts)


def test_a_direct_connect_type_without_a_keep_list_is_refused(aws: Aws, tmp_path: Path) -> None:
    assert set(DIRECT_CONNECT_TYPES) <= set(KEEP) and not set(DIRECT_CONNECT_TYPES) & PLAIN_TYPES
    with pytest.raises(ValueError, match="No sample field policy"):
        SampleSink(ACCOUNT, tmp_path / "samples").record("DirectConnect", "dxcon-1", REGION, {"connectionId": "dxcon-1"})
    assert list((tmp_path / "samples").glob("*")) == []
