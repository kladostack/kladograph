"""Local sample filenames and JSON bodies. No AWS and no Memgraph."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from collector.aws.fetch import _collect_vpcs
from collector.aws.samples import SampleSink, sample_filename
from common.topology import Topology


class _Ec2:
    def __init__(self, **payloads: object) -> None:
        self._payloads = payloads

    def can_paginate(self, _method: str) -> bool:
        return False

    def __getattr__(self, name: str):
        if name not in self._payloads:
            raise AttributeError(name)

        def call(**_kwargs):
            return self._payloads[name]

        return call


def test_sample_filename_sanitizes_unsafe_characters() -> None:
    name = sample_filename("111111111111", "LoadBalancer", "arn:aws:elasticloadbalancing:eu-central-1:111111111111:loadbalancer/app/web/abc")
    assert name == (
        "111111111111-LoadBalancer-"
        "arn-aws-elasticloadbalancing-eu-central-1-111111111111-loadbalancer-app-web-abc.json"
    )
    assert "/" not in name
    assert ":" not in name
    assert " " not in sample_filename("111111111111", "CustomerGateway", "edge gateway 1")


def test_fake_item_is_written_as_json(tmp_path: Path) -> None:
    sink = SampleSink("111111111111", tmp_path)
    created = datetime(2026, 10, 22, 14, 3, 4, tzinfo=timezone.utc)
    sink.record(
        "Vpc",
        "vpc-0123456789abcdef0",
        "eu-central-1",
        {
            "VpcId": "vpc-0123456789abcdef0",
            "CidrBlock": "10.0.0.0/16",
            "IsDefault": False,
            "Created": created,
            "Tags": [{"Key": "Name", "Value": "core"}],
        },
    )

    path = tmp_path / "111111111111-Vpc-vpc-0123456789abcdef0.json"
    assert path.is_file()
    body = json.loads(path.read_text(encoding="utf-8"))
    assert body["accountId"] == "111111111111"
    assert body["region"] == "eu-central-1"
    assert body["VpcId"] == "vpc-0123456789abcdef0"
    assert body["CidrBlock"] == "10.0.0.0/16"
    assert body["IsDefault"] is False
    assert body["Created"] == "2026-10-22T14:03:04+00:00"
    assert body["Tags"] == [{"Key": "Name", "Value": "core"}]


def test_a_blob_in_an_item_is_written_as_text(tmp_path: Path) -> None:
    sink = SampleSink("111111111111", tmp_path)
    sink.record("Vpc", "vpc-1", "eu-west-1", {"Blob": b"/admin"})

    body = json.loads(next(tmp_path.glob("*.json")).read_text(encoding="utf-8"))
    assert body["Blob"] == "/admin"


def test_finished_dump_removes_this_account_stale_files_only(tmp_path: Path) -> None:
    other = tmp_path / "222222222222-Vpc-vpc-aaaa.json"
    other.write_text("{}\n", encoding="utf-8")
    stale = tmp_path / "111111111111-Vpc-vpc-old.json"
    stale.write_text("{}\n", encoding="utf-8")
    sink = SampleSink("111111111111", tmp_path)
    sink.record("Vpc", "vpc-1", "eu-central-1", {"VpcId": "vpc-1"})
    removed = sink.discard_stale()

    assert removed == 1
    assert not stale.exists()
    assert other.is_file()
    assert (tmp_path / "111111111111-Vpc-vpc-1.json").is_file()


def test_rerun_overwrites_same_name_and_keeps_other_files(tmp_path: Path) -> None:
    other = tmp_path / "222222222222-Vpc-vpc-aaaa.json"
    other.write_text("{}\n", encoding="utf-8")
    sink = SampleSink("111111111111", tmp_path)
    sink.record("Vpc", "vpc-1", "eu-central-1", {"VpcId": "vpc-1", "CidrBlock": "10.0.0.0/16"})
    sink.record("Vpc", "vpc-1", "eu-central-1", {"VpcId": "vpc-1", "CidrBlock": "10.2.0.0/16"})

    body = json.loads((tmp_path / "111111111111-Vpc-vpc-1.json").read_text(encoding="utf-8"))
    assert body["CidrBlock"] == "10.2.0.0/16"
    assert other.read_text(encoding="utf-8") == "{}\n"
    assert sink.written == 2


def test_vpc_collect_loop_records_the_raw_item(tmp_path: Path) -> None:
    sink = SampleSink("111111111111", tmp_path)
    topo = Topology("aws")
    _collect_vpcs(
        _Ec2(
            describe_vpcs={
                "Vpcs": [
                    {
                        "VpcId": "vpc-0123456789abcdef0",
                        "CidrBlock": "10.1.0.0/16",
                        "Tags": [{"Key": "Name", "Value": "core"}],
                    }
                ]
            }
        ),
        "eu-central-1",
        "111111111111",
        topo,
        sink,
    )

    body = json.loads(
        (tmp_path / "111111111111-Vpc-vpc-0123456789abcdef0.json").read_text(encoding="utf-8")
    )
    assert body["accountId"] == "111111111111"
    assert body["region"] == "eu-central-1"
    assert body["VpcId"] == "vpc-0123456789abcdef0"
    assert body["CidrBlock"] == "10.1.0.0/16"
    assert body["Tags"] == [{"Key": "Name", "Value": "core"}]
    assert len(topo.nodes) == 1
