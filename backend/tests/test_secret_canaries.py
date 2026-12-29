"""Marker secrets in the AWS responses reach neither a sample file nor a log.

The scan, the feed, and the API need a database: integration/test_secret_canaries.py.
"""
from __future__ import annotations

import logging
from pathlib import Path

import pytest

from collector.aws import modes
from collector.aws.samples import SampleSink
from common.config import get_settings

from canary import ACCOUNT, MARKER, REGION, VPN_ID, Aws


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


@pytest.mark.parametrize("resource_type", ["DirectConnect", "DirectConnectGateway", "DirectConnectVif"])
def test_a_direct_connect_item_has_no_file_without_a_keep_list(aws: Aws, tmp_path: Path, resource_type: str) -> None:
    interface = aws.session().client("directconnect", REGION).describe_virtual_interfaces()["virtualInterfaces"][0]
    with pytest.raises(ValueError, match="No sample field policy"):
        SampleSink(ACCOUNT, tmp_path / "samples").record(resource_type, "dxvif-1", REGION, interface)
    assert list((tmp_path / "samples").glob("*")) == []


@pytest.mark.xfail(strict=True, reason="the collector makes no Direct Connect call yet")
def test_the_dump_reads_direct_connect(aws: Aws) -> None:
    # Turns into a failure with the first call, so this marker must then go.
    modes.dump_cycle()
    assert any(call.startswith("directconnect:") for call in aws.calls)
