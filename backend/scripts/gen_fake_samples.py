"""Generate fake AWS describe samples for load testing the map.

Writes ``.local/aws-resource-samples`` files in the exact format of
``python -m collector --dump``, so ``python -m collector --feed-local --update``
can load them. Every generated account id starts with ``99999``.

    uv run python scripts/gen_fake_samples.py --prefix example --seed 42 --write-accounts

Layout: two hub accounts own the transit gateways (EU: prod + nonprod in
eu-central-1 and one in eu-west-1; US: prod + nonprod in us-east-1). Each of
14 platforms has development, staging, preprod and prod accounts.
The TGWs are shared into those accounts. Platforms 1-7 use the EU hub, 8-14 the US hub.
One more account has no transit gateway at all: peered VPCs in two regions, a VPN
gateway attached to a VPC with its routes propagated into the subnet route tables,
and every ingress kind (load balancers, API gateways, WAF, CloudFront, Shield).
The hubs and that account also have Direct Connect, one sample of every way it can
be connected (make_direct_connect).
VPCs are /24, subnets /27, all inside 172.16.0.0/16 (EU), 172.17.0.0/16 (US) and
172.18.0.0/16 (the account without a transit gateway).
"""
from __future__ import annotations

import argparse
import hashlib
import ipaddress
import json
import random
import string
import sys
import uuid
from collections import Counter, defaultdict
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from collector.aws.samples import SampleSink, accounts_file, samples_dir  # noqa: E402

ID_PREFIX = "99999"
ENVS = ("development", "staging", "preprod", "prod")
PLATFORMS = (
    "abc", "kfx", "nmo", "qlt", "vex", "dor", "hap",
    "jun", "mir", "pel", "sto", "tav", "wiz", "yar",
)
REGION_AZS = {
    "eu-central-1": ("euc1", ["a", "b", "c"]),
    "us-east-1": ("use1", ["a", "b", "c", "d", "e", "f"]),
    "eu-west-1": ("euw1", ["a", "b", "c"]),
}
ALB_ZONE = {"eu-central-1": "Z215JYRZR1TBD5", "us-east-1": "Z35SXDOTRQ7X7K", "eu-west-1": "Z32O12XQLNTSW2"}
NLB_ZONE = {"eu-central-1": "Z3F0SRJ5LGBH90", "us-east-1": "Z26RNL4JYFTOTI", "eu-west-1": "Z2IFOLAFXWLO4F"}
SUPERNET = "172.16.0.0/12"
# The platform whose accounts have long rule sets on every subnet.
RICH_RULES_CODE = "kfx"
HUB_BLOCKS = {"eu": ipaddress.ip_network("172.16.0.0/16"), "us": ipaddress.ip_network("172.17.0.0/16"),
              "none": ipaddress.ip_network("172.18.0.0/16")}
VPC_ROLES = ("app", "stream", "edge", "srv", "batch", "analytics", "logging")
SERVICES = ("api", "web", "auth", "dispatch", "index", "search", "events", "reports", "admin", "docs")


# ---------------------------------------------------------------------------
# Random helpers
# ---------------------------------------------------------------------------
class Gen:
    def __init__(self, seed: int) -> None:
        self.r = random.Random(seed)
        self._seen: set[str] = set()

    def _unique(self, make) -> str:
        while True:
            value = make()
            if value not in self._seen:
                self._seen.add(value)
                return value

    def aws_id(self, prefix: str) -> str:
        return self._unique(lambda: f"{prefix}-0" + "".join(self.r.choices("0123456789abcdef", k=16)))

    def hex(self, n: int) -> str:
        return self._unique(lambda: "".join(self.r.choices("0123456789abcdef", k=n)))

    def alnum(self, n: int, upper: bool = False) -> str:
        chars = (string.ascii_uppercase if upper else string.ascii_lowercase) + string.digits
        return self._unique(lambda: "".join(self.r.choices(chars, k=n)))

    def time(self) -> str:
        start = datetime(2021, 1, 1, tzinfo=timezone.utc)
        moment = start + timedelta(seconds=self.r.randint(0, 4 * 365 * 86400))
        return moment.replace(microsecond=0).isoformat()

    def public_ip(self, block: str) -> str:
        net = ipaddress.ip_network(block)
        return self._unique(lambda: str(net[self.r.randint(1, net.num_addresses - 2)]))


def tags(**pairs: str) -> list[dict[str, str]]:
    return [{"Key": k, "Value": v} for k, v in pairs.items()]


# ---------------------------------------------------------------------------
# Model
# ---------------------------------------------------------------------------
@dataclass(eq=False)
class Account:
    id: str
    name: str
    env: str
    hub: str  # "eu", "us", or "none" (no transit gateway)
    code: str = ""
    block: ipaddress.IPv4Network | None = None
    regions: list[str] = field(default_factory=list)
    vpcs: list["Vpc"] = field(default_factory=list)
    items: list[tuple[str, str, str, dict[str, Any]]] = field(default_factory=list)

    def add(self, rtype: str, item_id: str, region: str, item: dict[str, Any]) -> None:
        self.items.append((rtype, item_id, region, item))


@dataclass(eq=False)
class Tgw:
    id: str
    key: str  # prod | nonprod | euw1
    region: str
    owner: Account
    asn: int
    spokes_rtb: str
    hub_rtb: str
    spokes: list[tuple[str, "Vpc"]] = field(default_factory=list)  # (attachment id, vpc)
    hubs: list[tuple[str, "Vpc"]] = field(default_factory=list)
    vpns: list[tuple[str, str, list[str]]] = field(default_factory=list)  # (att, vpn id, cidrs)
    peerings: list[tuple[str, "Tgw", list[str]]] = field(default_factory=list)  # (att, peer, cidrs)


@dataclass
class Subnet:
    id: str
    cidr: str
    az: str
    tier: str  # public | private | data


@dataclass(eq=False)
class Vpc:
    id: str
    account: Account
    region: str
    cidr: str
    name: str
    role: str
    subnets: list[Subnet] = field(default_factory=list)
    igw: str | None = None
    nats: dict[str, str] = field(default_factory=dict)  # az -> nat id (single NAT keyed "*")
    tgws: list[Tgw] = field(default_factory=list)
    vgw: str | None = None
    vgw_cidrs: list[str] = field(default_factory=list)
    peer_routes: list[tuple[str, str]] = field(default_factory=list)  # (cidr, pcx id)

    def tier(self, name: str) -> list[Subnet]:
        return [s for s in self.subnets if s.tier == name]


# ---------------------------------------------------------------------------
# Builder
# ---------------------------------------------------------------------------
class Builder:
    def __init__(self, prefix: str, seed: int) -> None:
        self.seed = seed
        self.g = Gen(seed)
        self.r = self.g.r
        self.prefix = prefix
        self.title = prefix.capitalize()
        self.hubs: dict[str, Account] = {}
        self.tgws: dict[str, dict[str, Tgw]] = {}  # hub -> key -> tgw
        self.accounts: list[Account] = []
        self._next_block: dict[str, int] = {hub: 0 for hub in HUB_BLOCKS}

    # -- accounts --------------------------------------------------------
    def _block(self, hub: str) -> ipaddress.IPv4Network:
        index = self._next_block[hub]
        self._next_block[hub] += 1
        return list(HUB_BLOCKS[hub].subnets(new_prefix=21))[index]

    def make_accounts(self) -> None:
        self.hubs["eu"] = Account(f"{ID_PREFIX}0000001", f"{self.prefix}-network-hub-eu", "prod", "eu")
        self.hubs["us"] = Account(f"{ID_PREFIX}0000002", f"{self.prefix}-network-hub-headq", "prod", "us")
        for hub in self.hubs.values():
            hub.block = self._block(hub.hub)
            hub.regions = ["eu-central-1", "eu-west-1"] if hub.hub == "eu" else ["us-east-1"]
            self.accounts.append(hub)
        number = 100
        for index, code in enumerate(PLATFORMS):
            hub = "eu" if index < len(PLATFORMS) // 2 else "us"
            for env in ENVS:
                number += 1
                acct = Account(f"{ID_PREFIX}{number:07d}", f"{self.prefix}-{code}-{env}", env, hub, code)
                acct.block = self._block(hub)
                if hub == "us":
                    acct.regions = ["us-east-1"]
                elif env == "prod" and self.r.random() < 0.6:
                    acct.regions = ["eu-central-1", "eu-west-1"]
                else:
                    acct.regions = ["eu-central-1"]
                self.accounts.append(acct)

    # -- transit gateways ------------------------------------------------
    def make_tgws(self) -> None:
        layout = {"eu": [("prod", "eu-central-1"), ("nonprod", "eu-central-1"), ("euw1", "eu-west-1")],
                  "us": [("prod", "us-east-1"), ("nonprod", "us-east-1")]}
        asn = 64600
        for hub, entries in layout.items():
            self.tgws[hub] = {}
            for key, region in entries:
                asn += 1
                self.tgws[hub][key] = Tgw(
                    self.g.aws_id("tgw"), key, region, self.hubs[hub], asn,
                    self.g.aws_id("tgw-rtb"), self.g.aws_id("tgw-rtb"),
                )

    def tgw_for(self, acct: Account, region: str) -> Tgw:
        tgws = self.tgws[acct.hub]
        if region == "eu-west-1":
            return tgws["euw1"]
        return tgws["prod" if acct.env == "prod" else "nonprod"]

    def visible_tgws(self, acct: Account) -> list[Tgw]:
        """RAM shares follow the environment: prod accounts see prod TGWs."""
        if not acct.code:
            return list(self.tgws[acct.hub].values())
        return sorted({id(t): t for t in (self.tgw_for(acct, r) for r in acct.regions)}.values(),
                      key=lambda t: t.id)

    # -- VPCs ------------------------------------------------------------
    def new_vpc(self, acct: Account, region: str, role: str, *, azs: int, public: bool,
                data_azs: int, nat_per_az: bool) -> Vpc:
        cidr = list(acct.block.subnets(new_prefix=24))[len(acct.vpcs)]
        label = acct.code or "hub"
        envname = acct.env if acct.code else region
        vpc = Vpc(self.g.aws_id("vpc"), acct, region, str(cidr), f"{label}-{envname}-{role}-vpc", role)
        slots = iter(cidr.subnets(new_prefix=27))
        zones = [f"{region}{s}" for s in REGION_AZS[region][1][:azs]]
        if public:
            for az in zones:
                vpc.subnets.append(Subnet(self.g.aws_id("subnet"), str(next(slots)), az, "public"))
        for az in zones:
            vpc.subnets.append(Subnet(self.g.aws_id("subnet"), str(next(slots)), az, "private"))
        for az in zones[:data_azs]:
            vpc.subnets.append(Subnet(self.g.aws_id("subnet"), str(next(slots)), az, "data"))
        if public:
            vpc.igw = self.g.aws_id("igw")
            if nat_per_az:
                vpc.nats = {az: self.g.aws_id("nat") for az in zones}
            else:
                vpc.nats = {"*": self.g.aws_id("nat")}
        acct.vpcs.append(vpc)
        return vpc

    def make_hub_vpcs(self) -> None:
        for hub, acct in self.hubs.items():
            tgws = self.tgws[hub]
            main_region = "eu-central-1" if hub == "eu" else "us-east-1"
            egress = self.new_vpc(acct, main_region, "egress", azs=3, public=True, data_azs=0, nat_per_az=True)
            inspection = self.new_vpc(acct, main_region, "inspection", azs=3, public=False, data_azs=0, nat_per_az=False)
            shared = self.new_vpc(acct, main_region, "shared-srv", azs=3, public=False, data_azs=2, nat_per_az=False)
            egress.tgws = [tgws["prod"], tgws["nonprod"]]
            inspection.tgws = [tgws["prod"]]
            shared.tgws = [tgws["prod"], tgws["nonprod"]]
            if hub == "eu":
                w_egress = self.new_vpc(acct, "eu-west-1", "egress", azs=3, public=True, data_azs=0, nat_per_az=False)
                w_shared = self.new_vpc(acct, "eu-west-1", "shared-srv", azs=2, public=False, data_azs=2, nat_per_az=False)
                w_egress.tgws = [tgws["euw1"]]
                w_shared.tgws = [tgws["euw1"]]

    def make_platform_vpcs(self) -> None:
        for acct in self.accounts:
            if not acct.code:
                continue
            prod = acct.env == "prod"
            count = self.r.randint(3, 5) if prod else self.r.randint(1, 3)
            regions = [acct.regions[0]] * count
            if len(acct.regions) > 1:
                extra = min(self.r.randint(1, 2), count - 1)
                regions = [acct.regions[0]] * (count - extra) + [acct.regions[1]] * extra
            roles = ["app"] + self.r.sample(VPC_ROLES[1:], count - 1)
            for role, region in zip(roles, regions):
                public = role != "logging" and (role == "app" or self.r.random() < 0.6)
                vpc = self.new_vpc(
                    acct, region, role,
                    azs=3 if prod else 2,
                    public=public,
                    data_azs=2 if prod else (2 if role in ("app", "logging") else 0),
                    nat_per_az=prod,
                )
                # A few non-prod laboratories are not attached to the TGW.
                if prod or role == "app" or self.r.random() < 0.85:
                    vpc.tgws = [self.tgw_for(acct, region)]

    def make_vpc_peerings(self) -> None:
        for acct in self.accounts:
            if acct.env != "prod" or not acct.code:
                continue
            by_region = defaultdict(list)
            for vpc in acct.vpcs:
                by_region[vpc.region].append(vpc)
            pairs = [(a, b) for vpcs in by_region.values() for i, a in enumerate(vpcs) for b in vpcs[i + 1:]]
            for a, b in self.r.sample(pairs, min(len(pairs), self.r.randint(0, 2))):
                pcx = self.g.aws_id("pcx")
                a.peer_routes.append((b.cidr, pcx))
                b.peer_routes.append((a.cidr, pcx))
                item = {
                    "AccepterVpcInfo": self._pcx_side(b), "RequesterVpcInfo": self._pcx_side(a),
                    "Status": {"Code": "active", "Message": "Active"},
                    "Tags": tags(Name=f"{a.name} to {b.name}"),
                    "VpcPeeringConnectionId": pcx,
                }
                acct.add("VpcPeeringConnection", pcx, a.region, item)

    @staticmethod
    def _pcx_side(vpc: Vpc) -> dict[str, Any]:
        return {
            "CidrBlock": vpc.cidr, "CidrBlockSet": [{"CidrBlock": vpc.cidr}],
            "OwnerId": vpc.account.id, "VpcId": vpc.id, "Region": vpc.region,
            "PeeringOptions": {"AllowDnsResolutionFromRemoteVpc": False,
                               "AllowEgressFromLocalClassicLinkToRemoteVpc": False,
                               "AllowEgressFromLocalVpcToRemoteClassicLink": False},
        }

    # -- VPN -------------------------------------------------------------
    def make_vpn(self) -> None:
        cgw_blocks = iter(ipaddress.ip_network("192.168.0.0/16").subnets(new_prefix=24))
        sites = ("dc-frankfurt", "dc-amsterdam", "office-berlin", "office-london", "party-party-a",
                 "party-party-b", "dc-virginia", "office-newyork", "party-core", "dc-dublin")
        for hub, acct in self.hubs.items():
            tgws = self.tgws[hub]
            vgw_vpcs = [v for v in acct.vpcs if v.role in ("egress", "shared-srv")][: 3 if hub == "eu" else 2]
            for vpc in vgw_vpcs:
                vpc.vgw = self.g.aws_id("vgw")
            count = self.r.randint(5, 6) if hub == "eu" else self.r.randint(4, 5)
            for n in range(count):
                site = sites[(n + (0 if hub == "eu" else 5)) % len(sites)]
                on_tgw = n % 2 == 0
                if on_tgw:
                    tgw = tgws["prod"] if n % 4 == 0 else tgws["nonprod"]
                    region, vgw_vpc = tgw.region, None
                else:
                    vgw_vpc = vgw_vpcs[(n // 2) % len(vgw_vpcs)]
                    tgw, region = None, vgw_vpc.region
                cidrs = [str(next(cgw_blocks)) for _ in range(self.r.randint(1, 2))]
                ip_block = "203.0.113.0/24" if hub == "eu" else "198.51.100.0/24"
                vpn, item = self._customer_vpn(acct, region, site, cidrs, ip_block)
                if tgw:
                    item["TransitGatewayId"] = tgw.id
                    item["GatewayAssociationState"] = "associated"
                    att = self.g.aws_id("tgw-attach")
                    tgw.vpns.append((att, vpn, cidrs))
                else:
                    item["VpnGatewayId"] = vgw_vpc.vgw
                    vgw_vpc.vgw_cidrs.extend(cidrs)
                acct.add("VpnConnection", vpn, region, item)
            for vpc in vgw_vpcs:
                acct.add("VpnGateway", vpc.vgw, vpc.region, {
                    "State": "available", "Type": "ipsec.1",
                    "VpcAttachments": [{"State": "attached", "VpcId": vpc.id}],
                    "VpnGatewayId": vpc.vgw, "AmazonSideAsn": 64512,
                    "Tags": tags(Name=f"{vpc.name}-vgw", Owner="Platform"),
                })

    def _customer_vpn(self, acct: Account, region: str, site: str, cidrs: list[str],
                      ip_block: str, bgp: bool | None = None) -> tuple[str, dict[str, Any]]:
        """A customer gateway and its VPN connection item; the caller picks the AWS side."""
        cgw = self.g.aws_id("cgw")
        if bgp is None:
            bgp = self.r.random() < 0.5
        acct.add("CustomerGateway", cgw, region, {
            "BgpAsn": str(65000 + self.r.randint(1, 500)) if bgp else "65000",
            "CustomerGatewayId": cgw,
            "IpAddress": self.g.public_ip(ip_block),
            "State": "available", "Type": "ipsec.1", "DeviceName": f"{site}-fw-01",
            "Tags": tags(Name=f"{site}-cgw", Owner="Platform"),
        })
        vpn = self.g.aws_id("vpn")
        outside = [self.g.public_ip("198.18.0.0/15") for _ in range(2)]
        item: dict[str, Any] = {
            "CustomerGatewayId": cgw, "Category": "VPN", "State": "available", "Type": "ipsec.1",
            "VpnConnectionId": vpn,
            "Options": {
                "EnableAcceleration": False, "StaticRoutesOnly": not bgp,
                "LocalIpv4NetworkCidr": "0.0.0.0/0", "RemoteIpv4NetworkCidr": "0.0.0.0/0",
                "OutsideIpAddressType": "PublicIpv4", "TunnelInsideIpVersion": "ipv4",
                "TunnelOptions": [
                    {"OutsideIpAddress": ip, "TunnelInsideCidr": f"169.254.{self.r.randint(10, 250)}.{4 * i}/30",
                     "IkeVersions": [{"Value": "ikev2"}], "StartupAction": "start",
                     "LogOptions": {"CloudWatchLogOptions": {"LogEnabled": False}}}
                    for i, ip in enumerate(outside)
                ],
            },
            "Routes": [] if bgp else [
                {"DestinationCidrBlock": c, "Source": "Static", "State": "available"} for c in cidrs
            ],
            "Tags": tags(Name=f"{site}-vpn"),
            "VgwTelemetry": [
                {"AcceptedRouteCount": len(cidrs) if bgp else 0, "LastStatusChange": self.g.time(),
                 "OutsideIpAddress": ip, "Status": self.r.choice(["UP", "UP", "DOWN"]), "StatusMessage": ""}
                for ip in outside
            ],
        }
        return vpn, item

    def make_tgw_peerings(self) -> None:
        eu, us = self.tgws["eu"], self.tgws["us"]
        pairs = [(eu["prod"], eu["euw1"]), (eu["prod"], us["prod"])]
        for req, acc in pairs:
            att = self.g.aws_id("tgw-attach")
            req.peerings.append((att, acc, []))
            acc.peerings.append((att, req, []))
            item = {
                "TransitGatewayAttachmentId": att,
                "RequesterTgwInfo": {"TransitGatewayId": req.id, "OwnerId": req.owner.id, "Region": req.region},
                "AccepterTgwInfo": {"TransitGatewayId": acc.id, "OwnerId": acc.owner.id, "Region": acc.region},
                "Status": {"Code": "available", "Message": "Available"}, "State": "available",
                "CreationTime": self.g.time(), "Tags": tags(Name=f"{req.key}-{req.region}-to-{acc.key}-{acc.region}"),
            }
            req.owner.add("TransitGatewayPeeringAttachment", att, req.region, item)
            if acc.owner is not req.owner:
                acc.owner.add("TransitGatewayPeeringAttachment", att, acc.region, item)
            # Peering attachments also appear in the generic attachment list. One id
            # covers both sides, so an owner that holds both sides keeps one file.
            sides = [(req, acc)] if acc.owner is req.owner else [(req, acc), (acc, req)]
            for side, peer in sides:
                side.owner.add("TransitGatewayAttachment", att, side.region, {
                    "TransitGatewayAttachmentId": att, "TransitGatewayId": side.id,
                    "TransitGatewayOwnerId": side.owner.id, "ResourceOwnerId": peer.owner.id,
                    "ResourceType": "peering", "ResourceId": peer.id, "State": "available",
                    "Association": {"TransitGatewayRouteTableId": side.hub_rtb, "State": "associated"},
                    "CreationTime": item["CreationTime"], "Tags": item["Tags"],
                })

    # -- emit ------------------------------------------------------------
    def emit_vpc(self, vpc: Vpc) -> None:
        acct, region = vpc.account, vpc.region
        env_tag = f"{self.title} {vpc.account.code.upper() or 'Network'} {vpc.account.env.capitalize()}"
        acct.add("Vpc", vpc.id, region, {
            "CidrBlock": vpc.cidr, "DhcpOptionsId": self.g.aws_id("dopt")[:13], "State": "available",
            "VpcId": vpc.id, "OwnerId": acct.id, "InstanceTenancy": "default",
            "CidrBlockAssociationSet": [{"AssociationId": self.g.aws_id("vpc-cidr-assoc"), "CidrBlock": vpc.cidr,
                                         "CidrBlockState": {"State": "associated"}}],
            "IsDefault": False, "Tags": tags(Name=vpc.name, Environment=env_tag, Owner="Platform"),
        })
        prefix = vpc.name.removesuffix("-vpc")
        for sn in vpc.subnets:
            acct.add("Subnet", sn.id, region, {
                "AvailabilityZone": sn.az, "AvailabilityZoneId": self._zone_id(acct, sn.az),
                "AvailableIpAddressCount": 27 - self.r.randint(0, 20), "CidrBlock": sn.cidr,
                "DefaultForAz": False, "MapPublicIpOnLaunch": sn.tier == "public",
                "MapCustomerOwnedIpOnLaunch": False, "State": "available", "SubnetId": sn.id,
                "VpcId": vpc.id, "OwnerId": acct.id, "AssignIpv6AddressOnCreation": False,
                "Ipv6CidrBlockAssociationSet": [],
                "Tags": tags(Name=f"{prefix}-{sn.tier}-{sn.az}", Tier=sn.tier, Environment=env_tag),
                "SubnetArn": f"arn:aws:ec2:{region}:{acct.id}:subnet/{sn.id}",
                "EnableDns64": False, "Ipv6Native": False,
                "PrivateDnsNameOptionsOnLaunch": {"HostnameType": "ip-name", "EnableResourceNameDnsARecord": False,
                                                  "EnableResourceNameDnsAAAARecord": False},
            })
        if vpc.igw:
            acct.add("InternetGateway", vpc.igw, region, {
                "Attachments": [{"State": "available", "VpcId": vpc.id}], "InternetGatewayId": vpc.igw,
                "OwnerId": acct.id, "Tags": tags(Name=f"{prefix}-igw", Environment=env_tag),
            })
        publics = vpc.tier("public")
        for az, nat in vpc.nats.items():
            home = next((s for s in publics if s.az == az), publics[0])
            net = ipaddress.ip_network(home.cidr)
            acct.add("NatGateway", nat, region, {
                "CreateTime": self.g.time(),
                "NatGatewayAddresses": [{
                    "AllocationId": self.g.aws_id("eipalloc"), "NetworkInterfaceId": self.g.aws_id("eni"),
                    "PrivateIp": str(net[self.r.randint(4, 30)]), "PublicIp": self.g.public_ip("198.18.0.0/15"),
                    "AssociationId": self.g.aws_id("eipassoc"), "IsPrimary": True, "Status": "succeeded",
                }],
                "NatGatewayId": nat, "State": "available", "SubnetId": home.id, "VpcId": vpc.id,
                "Tags": tags(Name=f"{prefix}-nat-{home.az}", Environment=env_tag),
                "ConnectivityType": "public",
            })
        self.emit_route_tables(vpc)
        for tgw in vpc.tgws:
            att = self.g.aws_id("tgw-attach")
            is_hub = acct is tgw.owner
            (tgw.hubs if is_hub else tgw.spokes).append((att, vpc))
            item = {
                "TransitGatewayAttachmentId": att, "TransitGatewayId": tgw.id,
                "TransitGatewayOwnerId": tgw.owner.id, "ResourceOwnerId": acct.id,
                "ResourceType": "vpc", "ResourceId": vpc.id, "State": "available",
                "Association": {"TransitGatewayRouteTableId": tgw.hub_rtb if is_hub else tgw.spokes_rtb,
                                "State": "associated"},
                "CreationTime": self.g.time(), "Tags": tags(Name=f"{vpc.name}-{tgw.key}-attachment"),
            }
            acct.add("TransitGatewayAttachment", att, region, item)
            if not is_hub:
                tgw.owner.add("TransitGatewayAttachment", att, region, item)

    def emit_route_tables(self, vpc: Vpc) -> None:
        acct, region = vpc.account, vpc.region
        local = {"DestinationCidrBlock": vpc.cidr, "GatewayId": "local", "Origin": "CreateRouteTable", "State": "active"}
        tgw = vpc.tgws[0] if vpc.tgws else None

        def route(cidr: str, **target: str) -> dict[str, Any]:
            return {"DestinationCidrBlock": cidr, **target, "Origin": "CreateRoute", "State": "active"}

        def common() -> list[dict[str, Any]]:
            out = [route(c, VpcPeeringConnectionId=p) for c, p in vpc.peer_routes]
            if vpc.vgw:
                out += [{"DestinationCidrBlock": c, "GatewayId": vpc.vgw,
                         "Origin": "EnableVgwRoutePropagation", "State": "active"} for c in vpc.vgw_cidrs]
            if tgw:
                out.append(route(SUPERNET, TransitGatewayId=tgw.id))
            return out

        def table(name: str, subnets: list[Subnet], routes: list[dict[str, Any]], main: bool = False) -> None:
            rtb = self.g.aws_id("rtb")
            assocs = [{"Main": False, "RouteTableAssociationId": self.g.aws_id("rtbassoc"), "RouteTableId": rtb,
                       "SubnetId": s.id, "AssociationState": {"State": "associated"}} for s in subnets]
            if main:
                assocs.insert(0, {"Main": True, "RouteTableAssociationId": self.g.aws_id("rtbassoc"),
                                  "RouteTableId": rtb, "AssociationState": {"State": "associated"}})
            acct.add("RouteTable", rtb, region, {
                "Associations": assocs,
                "PropagatingVgws": [{"GatewayId": vpc.vgw}] if vpc.vgw and not main else [],
                "RouteTableId": rtb, "Routes": [local] + routes,
                "Tags": tags(Name=name), "VpcId": vpc.id, "OwnerId": acct.id,
            })

        prefix = vpc.name.removesuffix("-vpc")
        table(f"{prefix}-main", [], [], main=True)
        publics = vpc.tier("public")
        if publics:
            table(f"{prefix}-public", publics, common() + [route("0.0.0.0/0", GatewayId=vpc.igw)])
        privates = vpc.tier("private")
        for sn in privates:
            if vpc.nats:
                default = [route("0.0.0.0/0", NatGatewayId=vpc.nats.get(sn.az) or vpc.nats["*"])]
            elif tgw:
                default = [route("0.0.0.0/0", TransitGatewayId=tgw.id)]
            else:
                default = []
            table(f"{prefix}-private-{sn.az}", [sn], common() + default)
        datas = vpc.tier("data")
        if datas:
            table(f"{prefix}-logging", datas, common())

    def emit_network_acls(self) -> None:
        """One default ACL per VPC. Some VPCs also have custom ones, by role."""
        for acct in self.accounts:
            for vpc in acct.vpcs:
                self._vpc_network_acls(vpc)

    def _vpc_network_acls(self, vpc: Vpc) -> None:
        def entry(number: int, action: str, egress: bool, protocol: str, cidr: str, **more: Any) -> dict[str, Any]:
            source = {"Ipv6CidrBlock": cidr} if ":" in cidr else {"CidrBlock": cidr}
            return {"RuleNumber": number, "RuleAction": action, "Egress": egress, "Protocol": protocol, **source, **more}

        def ports(first: int, last: int | None = None) -> dict[str, Any]:
            return {"PortRange": {"From": first, "To": last or first}}

        def icmp(kind: int, code: int) -> dict[str, Any]:
            return {"IcmpTypeCode": {"Type": kind, "Code": code}}

        def last(ipv6: bool) -> list[dict[str, Any]]:
            return [entry(number, "deny", egress, "-1", cidr) for egress in (True, False)
                    for number, cidr in ((32767, "0.0.0.0/0"), (32768, "::/0")) if ipv6 or number == 32767]

        anywhere, ephemeral = "0.0.0.0/0", ports(1024, 65535)
        rules: dict[str, list[dict[str, Any]]] = {
            # Two denied ranges are read before the rule that allows everyone.
            "public": [
                entry(50, "deny", False, "-1", "198.51.100.0/24"),
                entry(60, "deny", False, "6", "203.0.113.128/25", **ports(443)),
                entry(100, "allow", False, "6", anywhere, **ports(80)),
                entry(110, "allow", False, "6", anywhere, **ports(443)),
                entry(111, "allow", False, "6", "::/0", **ports(443)),
                entry(120, "allow", False, "1", anywhere, **icmp(8, -1)),
                entry(121, "allow", False, "58", "::/0", **icmp(-1, -1)),
                entry(130, "allow", False, "17", SUPERNET, **ports(53)),
                entry(140, "allow", False, "6", anywhere, **ephemeral),
                entry(100, "allow", True, "-1", anywhere),
                entry(101, "allow", True, "-1", "::/0"),
                *last(ipv6=True),
            ],
            "data": [
                entry(90, "deny", False, "6", str(ipaddress.ip_network(vpc.cidr).supernet(new_prefix=20)), **ports(22)),
                entry(100, "allow", False, "6", vpc.cidr, **ports(5432)),
                entry(110, "allow", False, "6", vpc.cidr, **ports(6379, 6380)),
                entry(120, "allow", False, "1", SUPERNET, **icmp(3, 4)),
                entry(100, "allow", True, "6", vpc.cidr, **ephemeral),
                *last(ipv6=False),
            ],
            "shared": [
                entry(100, "allow", False, "-1", SUPERNET),
                entry(200, "allow", False, "6", anywhere, **ephemeral),
                entry(210, "allow", False, "17", anywhere, **ephemeral),
                entry(100, "allow", True, "-1", anywhere),
                *last(ipv6=False),
            ],
        }
        # Role -> ACL -> the subnet tiers that use it. Other subnets use the default.
        custom = {
            "app": {"public": ("public",), "data": ("data",)},
            "edge": {"public": ("public",)},
            "srv": {"shared": ("public", "private", "data")},
        }.get(vpc.role, {})
        tier_acl = {tier: name for name, tiers in custom.items() for tier in tiers}
        prefix = vpc.name.removesuffix("-vpc")

        def emit(name: str | None, entries: list[dict[str, Any]]) -> None:
            acl = self.g.aws_id("acl")
            vpc.account.add("NetworkAcl", acl, vpc.region, {
                "Associations": [
                    {"NetworkAclAssociationId": self.g.aws_id("aclassoc"), "NetworkAclId": acl, "SubnetId": s.id}
                    for s in vpc.subnets if tier_acl.get(s.tier) == name
                ],
                "Entries": entries, "IsDefault": name is None, "NetworkAclId": acl, "VpcId": vpc.id,
                "OwnerId": vpc.account.id, "Tags": tags(Name=f"{prefix}-{name}-acl") if name else [],
            })

        emit(None, [entry(100, "allow", True, "-1", anywhere), entry(100, "allow", False, "-1", anywhere),
                    *last(ipv6=False)])
        for name in custom:
            emit(name, rules[name])

    # -- security groups ---------------------------------------------------
    def emit_security_groups(self) -> None:
        """Groups, interfaces, and prefix lists. One VPC has several hundred groups."""
        # A hub's group that many other accounts name, as a shared scanner's.
        scanner: dict[str, tuple[str, str]] = {}
        big = next(v for a in self.accounts if a.env == "prod" and a.code for v in a.vpcs if v.role != "app")
        # Hubs first: the others name their group.
        for acct in sorted(self.accounts, key=lambda a: bool(a.code)):
            lists: dict[str, dict[str, str]] = {}
            for vpc in acct.vpcs:
                if vpc.region not in lists:
                    lists[vpc.region] = self._prefix_lists(acct, vpc.region)
                groups = self._vpc_security_groups(vpc, lists[vpc.region], scanner.get(vpc.region), 340 if vpc is big else 0)
                if not acct.code and "shared-srv" in vpc.role:
                    scanner[vpc.region] = (acct.id, groups["scanner"])
                if acct.code == RICH_RULES_CODE:
                    self._rich_rules(vpc, lists[vpc.region], groups, scanner.get(vpc.region))

    def _rich_rules(self, vpc: Vpc, lists: dict[str, str], groups: dict[str, str],
                    scanner: tuple[str, str] | None) -> None:
        """Long rule sets on every subnet of one VPC: three groups, each used by
        many kinds of resource, and more than ten entries in every ACL.

        The ids come from the VPC's id, so the other samples stay the same.
        """
        acct, anywhere = vpc.account, "0.0.0.0/0"
        prefix = vpc.name.removesuffix("-vpc")

        def own_id(kind: str, key: str) -> str:
            return f"{kind}-0{hashlib.sha256(f'{vpc.id}rich{key}'.encode()).hexdigest()[:16]}"

        ids = {name: own_id("sg", name) for name in ("platform-baseline", "platform-gateway", "platform-data")}
        known = {**groups, **ids}

        def rule(protocol: str, first: int | None, last: int | None, *peers: str | tuple[str, str]) -> dict[str, Any]:
            item: dict[str, Any] = {"IpProtocol": protocol, "IpRanges": [], "Ipv6Ranges": [], "PrefixListIds": [],
                                    "UserIdGroupPairs": []}
            if first is not None:
                item.update(FromPort=first, ToPort=last)
            for peer in peers:
                value, text = peer if isinstance(peer, tuple) else (peer, "")
                note = {"Description": text} if text else {}
                if value in lists:
                    item["PrefixListIds"].append({"PrefixListId": lists[value], **note})
                elif value in known:
                    item["UserIdGroupPairs"].append({"GroupId": known[value], "UserId": acct.id, **note})
                elif ":" in value:
                    item["Ipv6Ranges"].append({"CidrIpv6": value, **note})
                else:
                    item["IpRanges"].append({"CidrIp": value, **note})
            return item

        def tcp(port: int, *peers: str | tuple[str, str]) -> dict[str, Any]:
            return rule("tcp", port, port, *peers)

        shared = [tcp(9100, ("platform-baseline", "Node metrics"))]
        if scanner:
            shared[0]["UserIdGroupPairs"].append(
                {"GroupId": scanner[1], "UserId": scanner[0], "Description": "Shared scanner"})
        client = "web" if "web" in groups else "service"
        inbound = {
            "platform-baseline": [
                rule("-1", None, None, ("platform-baseline", "Members")), *shared,
                tcp(22, ("offices", "SSH from the offices"), ("10.200.8.0/24", "Jump hosts")),
                tcp(3389, ("offices", "Remote desktop")),
                tcp(443, (vpc.cidr, "Inside the VPC"), ("platform-gateway", "From the gateway"), ("partners", "Partner sites")),
                rule("tcp", 8080, 8090, ("platform-gateway", "Service ports"), (client, "Clients")),
                rule("udp", 53, 53, (SUPERNET, "DNS")), tcp(53, (SUPERNET, "DNS over TCP")),
                rule("udp", 123, 123, (SUPERNET, "Time")), rule("udp", 514, 514, (vpc.cidr, "Syslog")),
                rule("icmp", 8, -1, (SUPERNET, "Ping")),
                rule("tcp", 30000, 32767, ("platform-gateway", "Node ports")),
            ],
            "platform-gateway": [
                tcp(80, (anywhere, "Redirect to HTTPS"), ("::/0", "Redirect to HTTPS")),
                tcp(443, (anywhere, "Public HTTPS"), ("::/0", "Public HTTPS"), ("cloudfront", "CloudFront")),
                tcp(8443, ("partners", "Partner sites"), ("offices", "Offices")),
                tcp(9443, ("203.0.113.64/27", "Monitoring vendor"), ("2001:db8:40::/48", "Monitoring vendor")),
                tcp(8500, ("platform-baseline", "Service registry")), rule("udp", 443, 443, (anywhere, "HTTP/3")),
                rule("tcp", 15000, 15010, ("platform-baseline", "Proxy admin")),
                tcp(22, ("legacy", "Old access list")),
            ],
            "platform-data": [
                tcp(5432, ("platform-baseline", "PostgreSQL"), (client, "PostgreSQL")),
                tcp(3306, ("platform-baseline", "MySQL")), tcp(1433, ("10.200.16.0/20", "Reporting desktops")),
                rule("tcp", 6379, 6380, ("platform-baseline", "Cache")), tcp(5439, ("offices", "Warehouse")),
                tcp(9092, ("platform-baseline", "Events"), ("partners", "Partner events")),
                tcp(2049, ("platform-baseline", "File shares"), (vpc.cidr, "File shares")),
                tcp(27017, ("platform-baseline", "Documents")), tcp(9200, ("platform-gateway", "Search")),
                rule("-1", None, None, ("platform-data", "Replication")),
            ],
        }
        outbound = {
            "platform-baseline": [
                tcp(443, (anywhere, "HTTPS"), ("s3", "Object storage")), tcp(5432, ("platform-data", "PostgreSQL")),
                rule("tcp", 6379, 6380, ("platform-data", "Cache")), rule("udp", 53, 53, (SUPERNET, "DNS")),
                tcp(2049, ("platform-data", "File shares")), rule("-1", None, None, ("platform-baseline", "Members")),
            ],
            "platform-gateway": [rule("tcp", 8080, 8090, ("platform-baseline", "Service ports")),
                                 tcp(9200, ("platform-data", "Search")), tcp(443, ("s3", "Access logs"))],
            "platform-data": [tcp(443, ("s3", "Backups")), rule("-1", None, None, ("platform-data", "Replication"))],
        }
        for name, group_id in ids.items():
            acct.add("SecurityGroup", group_id, vpc.region, {
                "GroupId": group_id, "GroupName": f"{prefix}-{name}", "Description": f"{name} of {prefix}",
                "VpcId": vpc.id, "OwnerId": acct.id, "Tags": tags(Name=f"{prefix}-{name}"),
                "IpPermissions": inbound[name], "IpPermissionsEgress": outbound[name]})

        # Group -> (type, description) of the interfaces that use it on each subnet.
        def users(subnet: Subnet) -> dict[str, list[tuple[str, str]]]:
            function = "AWS Lambda VPC ENI-{}-{}-00000000-0000-4000-8000-000000000000"
            endpoint = f"VPC Endpoint Interface vpce-{own_id('vpce', subnet.id)[5:]}"
            files = f"EFS mount target for fs-{own_id('fs', '')[3:]} (fsmt-{own_id('fsmt', subnet.id)[5:]})"
            return {
                "platform-baseline": [
                    ("instance", ""), ("instance", ""), ("lambda", function.format(prefix, "platform-jobs")),
                    ("interface", f"Amazon EKS {prefix}-platform"), ("vpc_endpoint", endpoint), ("interface", files),
                    ("interface", "RDSNetworkInterface"), ("interface", f"ElastiCache {prefix}-platform-001"),
                ],
                "platform-gateway": [
                    ("instance", ""), ("interface", f"ELB app/{prefix}-platform/example"), ("vpc_endpoint", endpoint),
                    ("lambda", function.format(prefix, "authorizer")), ("api_gateway_managed", ""),
                    ("interface", f"Amazon EKS {prefix}-platform"),
                ],
                "platform-data": [
                    ("interface", "RDSNetworkInterface"), ("interface", f"ElastiCache {prefix}-platform-001"),
                    ("interface", "RedshiftNetworkInterface"), ("interface", "DMSNetworkInterface"), ("interface", files),
                    ("lambda", function.format(prefix, "loader")), ("instance", ""),
                ],
            }

        for subnet in vpc.subnets:
            for name, used in users(subnet).items():
                for i, (kind, text) in enumerate(used):
                    eni_id = own_id("eni", f"{name}-{i}-{subnet.id}")
                    acct.add("NetworkInterface", eni_id, vpc.region, {
                        "NetworkInterfaceId": eni_id, "SubnetId": subnet.id, "VpcId": vpc.id,
                        "InterfaceType": "interface" if kind == "instance" else kind, "Description": text,
                        "Groups": [{"GroupId": ids[name], "GroupName": f"{prefix}-{name}"}],
                        **({"Attachment": {"InstanceId": eni_id.replace("eni-", "i-", 1)}} if kind == "instance" else {})})
        self._rich_acls(vpc, own_id("acl", ""), prefix)

    def _rich_acls(self, vpc: Vpc, acl_id: str, prefix: str) -> None:
        """Moves the default ACL's subnets to one of their own, and adds entries to all but the default."""
        def entry(number: int, action: str, egress: bool, protocol: str, cidr: str, first: int | None = None,
                  last: int | None = None) -> dict[str, Any]:
            return {"RuleNumber": number, "RuleAction": action, "Egress": egress, "Protocol": protocol,
                    "Ipv6CidrBlock" if ":" in cidr else "CidrBlock": cidr,
                    **({"PortRange": {"From": first, "To": last or first}} if first else {})}

        anywhere = "0.0.0.0/0"
        extra = [
            entry(300, "deny", False, "-1", "192.0.2.0/24"), entry(310, "deny", False, "6", anywhere, 23),
            entry(320, "deny", False, "6", anywhere, 3389), entry(330, "allow", False, "6", "10.200.0.0/16", 22),
            entry(340, "allow", False, "6", SUPERNET, 443), entry(350, "allow", False, "6", SUPERNET, 8080, 8090),
            entry(360, "allow", False, "17", SUPERNET, 123), entry(370, "allow", False, "17", SUPERNET, 514),
            entry(380, "allow", False, "6", vpc.cidr, 2049), entry(390, "allow", False, "6", "2001:db8:40::/48", 9443),
            entry(300, "deny", True, "6", anywhere, 25), entry(310, "deny", True, "-1", "192.0.2.0/24"),
            entry(320, "allow", True, "6", anywhere, 443), entry(330, "allow", True, "17", SUPERNET, 53),
            entry(340, "allow", True, "17", SUPERNET, 123), entry(350, "allow", True, "6", "2001:db8:40::/48", 443),
        ]
        acls = [item for rtype, _id, _region, item in vpc.account.items
                if rtype == "NetworkAcl" and item["VpcId"] == vpc.id]
        default = next(item for item in acls if item["IsDefault"])
        for item in acls:
            if item is not default:
                item["Entries"] = [*item["Entries"], *extra]
        if not default["Associations"]:
            return
        moved, default["Associations"] = default["Associations"], []
        vpc.account.add("NetworkAcl", acl_id, vpc.region, {
            "Associations": [{**a, "NetworkAclId": acl_id} for a in moved],
            "Entries": [
                *extra, entry(400, "allow", False, "6", vpc.cidr, 1, 65535),
                entry(410, "allow", False, "6", anywhere, 1024, 65535), entry(400, "allow", True, "-1", SUPERNET),
                *(entry(32767, "deny", egress, "-1", anywhere) for egress in (True, False)),
            ],
            "IsDefault": False, "NetworkAclId": acl_id, "VpcId": vpc.id, "OwnerId": vpc.account.id,
            "Tags": tags(Name=f"{prefix}-platform-acl")})

    def _prefix_lists(self, acct: Account, region: str) -> dict[str, str]:
        """Name -> id of one region's lists: AWS-managed, customer-managed, and shared in."""
        def cidrs(count: int, block: str, prefix: int) -> list[str]:
            nets = ipaddress.ip_network(block).subnets(new_prefix=prefix)
            return [str(net) for net, _ in zip(nets, range(count))]

        specs = {
            "s3": (f"com.amazonaws.{region}.s3", "AWS", [(c, None) for c in cidrs(4, "192.0.2.0/24", 27)]),
            "cloudfront": ("com.amazonaws.global.cloudfront.origin-facing", "AWS",
                           [(c, None) for c in cidrs(45, "192.0.2.0/24", 30)]),
            "offices": ("example-office-ranges", acct.id,
                        [("203.0.113.0/28", "London office"), ("203.0.113.16/28", "Berlin office"),
                         ("198.51.100.40/32", "VPN exit"), ("10.200.0.0/16", "Internal office network")]),
            # Over the 1,000 ranges that are stored.
            "partners": ("example-partner-ranges", "111111111111",
                         [(c, f"Partner site {i}") for i, c in enumerate(cidrs(1200, "10.96.0.0/11", 24), 1)]),
            "legacy": ("example-legacy-access", acct.id,
                       [("10.0.0.0/8", "Internal"), ("0.0.0.0/0", "Temporary, remove later")]),
        }
        ids: dict[str, str] = {}
        for key, (name, owner, entries) in specs.items():
            ids[key] = pl = self.g.aws_id("pl")
            acct.add("PrefixList", pl, region, {
                "PrefixListId": pl, "AddressFamily": "IPv4", "State": "create-complete", "PrefixListName": name,
                "MaxEntries": len(entries), "OwnerId": owner, "Tags": []})
            acct.add("PrefixListEntries", pl, region, {
                "PrefixListId": pl,
                "Entries": [{"Cidr": c, **({"Description": d} if d else {})} for c, d in entries]})
        return ids

    def _vpc_security_groups(self, vpc: Vpc, lists: dict[str, str], scanner: tuple[str, str] | None,
                             extra: int) -> dict[str, str]:
        acct, anywhere = vpc.account, "0.0.0.0/0"
        prefix = vpc.name.removesuffix("-vpc")
        balancers = [item for rtype, _id, _region, item in acct.items
                     if rtype == "LoadBalancer" and item["VpcId"] == vpc.id and item.get("SecurityGroups")]

        # A peer of a rule, under the field AWS puts it in.
        def cidr(value: str, text: str = "") -> tuple[str, dict[str, Any]]:
            field, key = ("Ipv6Ranges", "CidrIpv6") if ":" in value else ("IpRanges", "CidrIp")
            return field, {key: value, **({"Description": text} if text else {})}

        def named(key: str, text: str = "") -> tuple[str, dict[str, Any]]:
            return "PrefixListIds", {"PrefixListId": lists[key], **({"Description": text} if text else {})}

        def group(key: str, text: str = "") -> tuple[str, dict[str, Any]]:
            return "UserIdGroupPairs", {"GroupId": ids[key], "UserId": acct.id, **({"Description": text} if text else {})}

        def far(account: str, group_id: str, text: str, **more: Any) -> tuple[str, dict[str, Any]]:
            return "UserIdGroupPairs", {"GroupId": group_id, "UserId": account, "Description": text, **more}

        def rule(protocol: str, first: int | None, last: int | None, *peers: tuple[str, dict[str, Any]]) -> dict[str, Any]:
            item: dict[str, Any] = {"IpProtocol": protocol, "IpRanges": [], "Ipv6Ranges": [], "PrefixListIds": [],
                                    "UserIdGroupPairs": []}
            if first is not None:
                item.update(FromPort=first, ToPort=last)
            for field, peer in peers:
                item[field].append(peer)
            return item

        def tcp(port: int, *peers: tuple[str, dict[str, Any]]) -> dict[str, Any]:
            return rule("tcp", port, port, *peers)

        all_out = [rule("-1", None, None, cidr(anywhere))]
        full = vpc.role == "app"
        hub = not acct.code and "shared-srv" in vpc.role
        names = ["default"]
        if full:
            names += ["web", "app", "db", "cache", "etcd", "partner-api", "bastion-old", "report-export", "monitoring",
                      "eks-cluster-control-plane-additional-worker-nodes-managed-by-terraform-blue"]
        elif hub:
            names += ["scanner", "resolver"]
        else:
            names += ["service", "admin"]
        names += [f"{team}-{role}" for role in ("api", "worker", "queue", "batch", "admin", "sync", "proxy", "store",
                                                "cron", "cache", "edge", "hook", "feed", "index", "lab", "etl", "ops")
                  for team in ("billing", "search", "orders", "ingest", "catalog", "session", "audit", "mail",
                               "pricing", "stock", "media", "ledger", "claims", "fleet", "travel", "retail",
                               "risk", "growth", "loyalty", "partner")][:extra]
        ids = {name: self.g.aws_id("sg") for name in names}
        worker = next((n for n in names if n.startswith("eks-")), "")
        # Each balancer already names its group.
        for item in balancers:
            ids[f"lb-{item['LoadBalancerName']}"] = item["SecurityGroups"][0]
        front = next((n for n in ids if n.startswith("lb-")), None)

        def own_id(kind: str, key: str) -> str:
            # From the VPC's id, so the generator's other ids stay the same.
            return f"{kind}-0{hashlib.sha256(f'{vpc.id}{key}'.encode()).hexdigest()[:16]}"

        if full:
            ids |= {name: own_id("sg", name) for name in ("backup", "shared-services")}

        inbound: dict[str, list[dict[str, Any]]] = {"default": [rule("-1", None, None, group("default"))]}
        outbound: dict[str, list[dict[str, Any]]] = {}
        if full:
            scan = [tcp(9100, group("monitoring", "Metrics"), *([far(*scanner, "Shared scanner")] if scanner else []))]
            inbound |= {
                "web": [tcp(8080, *([group(front, "From the load balancer")] if front else [cidr(vpc.cidr)])),
                        tcp(22, named("offices", "SSH from the offices")), tcp(443, named("cloudfront", "Only through CloudFront")),
                        tcp(8443, named("partners", "Partner sites")), *scan],
                "app": [tcp(8443, group("web", "From the web tier"), group("partner-api")), *scan,
                        rule("icmp", 8, -1, cidr(SUPERNET, "Ping from the private network"))],
                "db": [tcp(5432, group("app", "Application"), group("report-export", "Nightly export"),
                           group("backup", "Nightly backup"))],
                "cache": [rule("tcp", 6379, 6380, group("app", "Application"), group("web", "Sessions"))],
                "etcd": [rule("tcp", 2379, 2380, group("etcd", "Members")), tcp(2379, group("app", "Clients"))],
                "partner-api": [tcp(443, far("111111111111", "sg-00000000000009001", "Shared services, over the peering",
                                             PeeringStatus="active"),
                                    far(acct.id, "sg-00000000000009999", "Peer group was deleted", PeeringStatus="active"))],
                "bastion-old": [tcp(22, cidr(anywhere, "SSH from anywhere"), cidr("::/0"))],
                "monitoring": [tcp(3000, named("legacy", "Dashboards"))],
                "shared-services": [rule("tcp", 443, 443, cidr(vpc.cidr, "Inside the VPC")), rule("udp", 53, 53, cidr(vpc.cidr, "DNS"))],
                worker: [rule("-1", None, None, group(worker, "Node to node")), tcp(10250, group("monitoring", "Kubelet"))],
            }
            # The database answers only: no outbound rule at all.
            # The database accepts the backup, whose own egress does not reach it.
            outbound |= {"db": [], "backup": [tcp(443, named("s3", "Object storage only"))], "report-export": [tcp(443, named("s3", "Object storage only")), tcp(5432, group("db"))]}
        elif hub:
            inbound |= {"resolver": [rule("udp", 53, 53, cidr(SUPERNET)), tcp(53, cidr(SUPERNET))]}
        else:
            inbound |= {"service": [tcp(443, cidr(vpc.cidr, "Inside the VPC"), *([group(front)] if front else []))],
                        "admin": [tcp(22, named("offices"))]}
        many = names[-extra:] if extra else []
        for i, name in enumerate(many):
            inbound[name] = [rule("tcp", 8000 + i % 40, 8000 + i % 40, group(many[(i * 3 + 1) % len(many)]), group("service"))]
            if i % 29 == 7:
                inbound[name].append(tcp(443, cidr(anywhere, "Public endpoint")))
        if many:
            # One group that a hundred others may reach.
            inbound["service"].append(tcp(5432, *(group(n) for n in many[:118])))
        for item in balancers:
            key = f"lb-{item['LoadBalancerName']}"
            source = [cidr(anywhere, "HTTPS"), cidr("::/0", "HTTPS over IPv6")] if item["Scheme"] == "internet-facing" else [cidr(SUPERNET)]
            inbound[key] = [tcp(443, *source)]
            outbound[key] = [tcp(8080, group("web"))] if full else [tcp(443, group("service"))]

        for name, group_id in ids.items():
            acct.add("SecurityGroup", group_id, vpc.region, {
                "GroupId": group_id, "GroupName": name if name == "default" else f"{prefix}-{name}",
                "Description": "default VPC security group" if name == "default" else f"{name} of {prefix}",
                "VpcId": vpc.id, "OwnerId": acct.id, "Tags": [],
                "IpPermissions": inbound.get(name, []), "IpPermissionsEgress": outbound.get(name, all_out)})
        # A group of one VPC that a second VPC uses too.
        other = next((v for v in acct.vpcs if v is not vpc and v.region == vpc.region), None)
        if full and other:
            acct.add("SecurityGroupVpcAssociation", f"{ids['monitoring']}-{other.id}", vpc.region, {
                "GroupId": ids["monitoring"], "VpcId": other.id, "VpcOwnerId": acct.id, "State": "associated"})

        # -- the interfaces that use them
        private, data = vpc.tier("private"), vpc.tier("data") or vpc.tier("private")

        def eni(subnet: Subnet, *used: str, kind: str = "interface", text: str = "", instance: bool = False) -> None:
            if kind == "lambda":
                text += "-00000000-0000-4000-8000-000000000000"
            eni_id = self.g.aws_id("eni")
            acct.add("NetworkInterface", eni_id, vpc.region, {
                "NetworkInterfaceId": eni_id, "SubnetId": subnet.id, "VpcId": vpc.id, "InterfaceType": kind,
                "Description": text, "Groups": [{"GroupId": ids[name], "GroupName": name} for name in used],
                **({"Attachment": {"InstanceId": self.g.aws_id("i")}} if instance else {})})

        if full:
            for i, name in enumerate(["web"] * 4 + ["app"] * 5 + ["etcd"] * 3 + ["partner-api", "monitoring"] + [worker] * 8):
                eni(private[i % len(private)], name, instance=True)
            for i in range(3):
                eni(private[i % len(private)], "app", kind="lambda", text=f"AWS Lambda VPC ENI-{prefix}-{('orders', 'mailer', 'cleanup')[i]}")
                eni(data[i % len(data)], "cache", text=f"ElastiCache {prefix}-cache-00{i + 1}")
            eni(private[0], "report-export", kind="lambda", text=f"AWS Lambda VPC ENI-{prefix}-report-export")
            for subnet in data[:2]:
                eni(subnet, "db", text="RDSNetworkInterface")
            endpoint = own_id("eni", "").removeprefix("eni-")
            acct.add("NetworkInterface", f"eni-{endpoint}", vpc.region, {
                "NetworkInterfaceId": f"eni-{endpoint}", "SubnetId": private[0].id, "VpcId": vpc.id,
                "InterfaceType": "vpc_endpoint", "Description": f"VPC Endpoint Interface vpce-{endpoint}",
                "Groups": [{"GroupId": ids["web"], "GroupName": "web"}]})

            def own_eni(subnet: Subnet, key: str, name: str, kind: str = "interface", text: str = "", instance: bool = False) -> None:
                eni_id = own_id("eni", f"{name}-{key}-{subnet.id}")
                acct.add("NetworkInterface", eni_id, vpc.region, {
                    "NetworkInterfaceId": eni_id, "SubnetId": subnet.id, "VpcId": vpc.id, "InterfaceType": kind,
                    "Description": text, "Groups": [{"GroupId": ids[name], "GroupName": name}],
                    **({"Attachment": {"InstanceId": eni_id.replace("eni-", "i-", 1)}} if instance else {})})

            own_eni(private[0], "agent", "backup", instance=True)
            # One group on every subnet, through every kind of resource.
            wide, services = "shared-services", "00000000-0000-4000-8000-000000000000"
            for subnet in vpc.subnets:
                for i in range(3):
                    own_eni(subnet, f"vm-{i}", wide, instance=True)
                own_eni(subnet, "unnamed", wide)
            for subnet in private:
                for job in ("audit", "thumbnails", "invoices", "webhooks"):
                    own_eni(subnet, job, wide, "lambda", f"AWS Lambda VPC ENI-{prefix}-{job}-{services}")
                own_eni(subnet, "efs", wide, text=f"EFS mount target for fs-{own_id('eni', 'files')[4:]} (fsmt-{own_id('eni', subnet.id)[4:]})")
                own_eni(subnet, "eks", wide, text=f"Amazon EKS {prefix}-cluster")
                own_eni(subnet, "endpoint", wide, "vpc_endpoint", f"VPC Endpoint Interface vpce-{own_id('eni', 'logs')[4:]}")
            for subnet in data:
                own_eni(subnet, "rds", wide, text="RDSNetworkInterface")
                own_eni(subnet, "cache", wide, text=f"ElastiCache {prefix}-sessions-001")
                own_eni(subnet, "dms", wide, text="DMSNetworkInterface")
                own_eni(subnet, "redshift", wide, text="RedshiftNetworkInterface")
        else:
            for subnet in private[:2]:
                eni(subnet, "scanner" if hub else "service", instance=True)
        for i, name in enumerate(many):
            if i % 7:
                eni(private[i % len(private)], name, instance=True)
        for item in balancers:
            for zone in item["AvailabilityZones"]:
                subnet = next(s for s in vpc.subnets if s.id == zone["SubnetId"])
                eni(subnet, f"lb-{item['LoadBalancerName']}", text=f"ELB app/{item['LoadBalancerName']}/example")
        return ids

    def _zone_id(self, acct: Account, az: str) -> str:
        region = az[:-1]
        short, letters = REGION_AZS[region]
        order = self._az_order(acct, region)
        return f"{short}-az{order[letters.index(az[-1])]}"

    def _az_order(self, acct: Account, region: str) -> list[int]:
        # Zone ids are shuffled per account, as on AWS. Stable per account and region.
        rng = random.Random(f"{acct.id}-{region}")
        ids = list(range(1, len(REGION_AZS[region][1]) + 1))
        rng.shuffle(ids)
        return ids

    def emit_azs(self, acct: Account) -> None:
        for region, (_short, letters) in REGION_AZS.items():
            for letter in letters:
                az = f"{region}{letter}"
                acct.add("AvailabilityZone", az, region, {
                    "State": "available", "OptInStatus": "opt-in-not-required", "Messages": [],
                    "RegionName": region, "ZoneName": az, "ZoneId": self._zone_id(acct, az),
                    "GroupName": f"{region}-zg-1", "NetworkBorderGroup": region, "ZoneType": "availability-zone",
                })

    def emit_tgws(self) -> None:
        for acct in self.accounts:
            for tgw in self.visible_tgws(acct):
                owned = acct is tgw.owner
                acct.add("TransitGateway", tgw.id, tgw.region, {
                    "TransitGatewayId": tgw.id,
                    "TransitGatewayArn": f"arn:aws:ec2:{tgw.region}:{tgw.owner.id}:transit-gateway/{tgw.id}",
                    "State": "available", "OwnerId": tgw.owner.id, "CreationTime": "2022-03-14T09:30:00+00:00",
                    "Options": {
                        "AmazonSideAsn": tgw.asn, "AutoAcceptSharedAttachments": "enable",
                        "DefaultRouteTableAssociation": "enable", "AssociationDefaultRouteTableId": tgw.spokes_rtb,
                        "DefaultRouteTablePropagation": "disable", "PropagationDefaultRouteTableId": tgw.hub_rtb,
                        "VpnEcmpSupport": "enable", "DnsSupport": "enable",
                        "SecurityGroupReferencingSupport": "disable", "MulticastSupport": "disable",
                    },
                    # A shared-in TGW carries no owner tags, as in a real dump.
                    "Tags": tags(Name=f"{tgw.owner.name.removeprefix(self.prefix + '-')}-{tgw.key}") if owned else [],
                })

    def emit_tgw_routing(self) -> None:
        for hub in self.tgws.values():
            for tgw in hub.values():
                acct, region = tgw.owner, tgw.region
                for rtb, name, default in ((tgw.spokes_rtb, "spokes", True), (tgw.hub_rtb, "hub", False)):
                    acct.add("TgwRouteTable", rtb, region, {
                        "TransitGatewayRouteTableId": rtb, "TransitGatewayId": tgw.id, "State": "available",
                        "DefaultAssociationRouteTable": default, "DefaultPropagationRouteTable": not default,
                        "CreationTime": "2022-03-14T09:31:00+00:00", "Tags": tags(Name=f"{tgw.key}-{name}"),
                    })
                for att, vpn, _cidrs in tgw.vpns:
                    acct.add("TransitGatewayAttachment", att, region, {
                        "TransitGatewayAttachmentId": att, "TransitGatewayId": tgw.id,
                        "TransitGatewayOwnerId": acct.id, "ResourceOwnerId": acct.id,
                        "ResourceType": "vpn", "ResourceId": vpn, "State": "available",
                        "Association": {"TransitGatewayRouteTableId": tgw.hub_rtb, "State": "associated"},
                        "CreationTime": self.g.time(), "Tags": [],
                    })
                # spokes -> hub table; hub VPCs and VPNs -> spokes table.
                plan = {tgw.hub_rtb: [(a, v.id, "vpc", [v.cidr]) for a, v in tgw.spokes],
                        tgw.spokes_rtb: [(a, v.id, "vpc", [v.cidr]) for a, v in tgw.hubs]
                        + [(a, vpn, "vpn", c) for a, vpn, c in tgw.vpns]}
                for rtb, props in plan.items():
                    for att, res, rtype, cidrs in props:
                        acct.add("TransitGatewayRouteTablePropagation", f"{rtb}-{att}", region, {
                            "TransitGatewayAttachmentId": att, "ResourceId": res, "ResourceType": rtype,
                            "State": "enabled", "TransitGatewayRouteTableId": rtb,
                        })
                        for cidr in cidrs:
                            self._tgw_route(acct, region, rtb, cidr, att, res, rtype, "propagated")
                egress = next((a for a, v in tgw.hubs if v.role == "egress"), None)
                if egress:
                    vpc_id = next(v.id for a, v in tgw.hubs if a == egress)
                    self._tgw_route(acct, region, tgw.spokes_rtb, "0.0.0.0/0", egress, vpc_id, "vpc", "static")
                for att, peer, _ in tgw.peerings:
                    if peer.owner is tgw.owner:
                        cidrs = [v.cidr for _, v in peer.spokes + peer.hubs]
                    else:
                        cidrs = [str(HUB_BLOCKS[peer.owner.hub])]
                    for rtb in (tgw.spokes_rtb, tgw.hub_rtb):
                        for cidr in cidrs:
                            self._tgw_route(acct, region, rtb, cidr, att, peer.id, "peering", "static")

    @staticmethod
    def _tgw_route(acct: Account, region: str, rtb: str, cidr: str, att: str, res: str, rtype: str, kind: str) -> None:
        acct.add("TransitGatewayRoute", f"{rtb}-{cidr}-{res}", region, {
            "DestinationCidrBlock": cidr, "TransitGatewayRouteTableAnnouncementId": "",
            "TransitGatewayAttachments": [{"ResourceId": res, "TransitGatewayAttachmentId": att, "ResourceType": rtype}],
            "Type": kind, "State": "active", "TransitGatewayRouteTableId": rtb,
        })

    # -- edge services ---------------------------------------------------
    def emit_load_balancers(self, acct: Account) -> list[dict[str, Any]]:
        prod = acct.env == "prod"
        count = self.r.randint(3, 9) if prod else self.r.randint(0, 3)
        public_lbs: list[dict[str, Any]] = []
        candidates = [v for v in acct.vpcs if v.tier("private")]
        for n in range(count):
            vpc = self.r.choice(candidates)
            region = vpc.region
            internet = bool(vpc.tier("public")) and self.r.random() < 0.5
            kind = "application" if self.r.random() < 0.7 else "network"
            svc = self.r.choice(SERVICES)
            name = f"{acct.code}-{acct.env[:4]}-{svc}-{'alb' if kind == 'application' else 'nlb'}-{n}"
            subnets = vpc.tier("public" if internet else "private")
            lb_hash = self.g.hex(16)
            arn = (f"arn:aws:elasticloadbalancing:{region}:{acct.id}:loadbalancer/"
                   f"{'app' if kind == 'application' else 'net'}/{name}/{lb_hash}")
            if kind == "network":
                dns = f"{name}-{lb_hash}.elb.{region}.amazonaws.com"
            else:
                dns = f"{'internal-' if not internet else ''}{name}-{self.r.randint(10**9, 10**10 - 1)}.{region}.elb.amazonaws.com"
            zones = []
            for sn in subnets:
                addresses = []
                if kind == "network" and internet:
                    addresses = [{"IpAddress": self.g.public_ip("198.18.0.0/15"),
                                  "AllocationId": self.g.aws_id("eipalloc")}]
                zones.append({"ZoneName": sn.az, "SubnetId": sn.id, "LoadBalancerAddresses": addresses})
            item: dict[str, Any] = {
                "LoadBalancerArn": arn, "DNSName": dns,
                "CanonicalHostedZoneId": (ALB_ZONE if kind == "application" else NLB_ZONE)[region],
                "CreatedTime": self.g.time(), "LoadBalancerName": name,
                "Scheme": "internet-facing" if internet else "internal", "VpcId": vpc.id,
                "State": {"Code": "active"}, "Type": kind, "AvailabilityZones": zones, "IpAddressType": "ipv4",
            }
            if kind == "application":
                item["SecurityGroups"] = [self.g.aws_id("sg")]
            acct.add("LoadBalancer", arn, region, item)
            if internet:
                public_lbs.append(item)
        return public_lbs

    def emit_cloudfront(self, acct: Account, public_lbs: list[dict[str, Any]]) -> None:
        prod = acct.env == "prod"
        count = self.r.randint(2, 7) if prod else self.r.randint(0, 2)
        domain = f"{acct.code}-{acct.env}.example.com"
        for n in range(count):
            dist = "E" + self.g.alnum(13, upper=True)
            svc = self.r.choice(SERVICES)
            bucket = f"{self.prefix}-{acct.code}-{acct.env}-{svc}-{n}"
            origins = [{
                "Id": f"s3-{bucket}", "DomainName": f"{bucket}.s3.{acct.regions[0]}.amazonaws.com",
                "OriginPath": "", "CustomHeaders": {"Quantity": 0}, "S3OriginConfig": {"OriginAccessIdentity": ""},
                "ConnectionAttempts": 3, "ConnectionTimeout": 10, "OriginShield": {"Enabled": False},
            }]
            behaviors = []
            if public_lbs and self.r.random() < 0.6:
                lb = self.r.choice(public_lbs)
                origins.append({
                    "Id": f"lb-{lb['LoadBalancerName']}", "DomainName": lb["DNSName"], "OriginPath": "",
                    "CustomHeaders": {"Quantity": 0}, "ConnectionAttempts": 3, "ConnectionTimeout": 10,
                    "CustomOriginConfig": {"HTTPPort": 80, "HTTPSPort": 443, "OriginProtocolPolicy": "https-only"},
                    "OriginShield": {"Enabled": False},
                })
                behaviors.append({"PathPattern": "/api/*", "TargetOriginId": origins[-1]["Id"],
                                  "ViewerProtocolPolicy": "https-only"})
            acct.add("CloudFront", dist, "global", {
                "Id": dist, "ARN": f"arn:aws:cloudfront::{acct.id}:distribution/{dist}", "Status": "Deployed",
                "LastModifiedTime": self.g.time(), "DomainName": f"d{self.g.alnum(13)}.cloudfront.net",
                "Aliases": {"Quantity": 1, "Items": [f"{svc}{n}.{domain}"]},
                "Origins": {"Quantity": len(origins), "Items": origins}, "OriginGroups": {"Quantity": 0},
                "DefaultCacheBehavior": {"TargetOriginId": origins[0]["Id"], "ViewerProtocolPolicy": "redirect-to-https",
                                         "Compress": True, "CachePolicyId": "658327ea-f89d-4fab-a63d-7e88639e58f6"},
                "CacheBehaviors": {"Quantity": len(behaviors), "Items": behaviors} if behaviors else {"Quantity": 0},
                "CustomErrorResponses": {"Quantity": 0},
                "Comment": f"{svc} distribution for {acct.code} {acct.env}", "PriceClass": "PriceClass_100",
                "Enabled": True, "HttpVersion": "http2", "IsIPV6Enabled": True, "Staging": False,
                "ViewerCertificate": {"CloudFrontDefaultCertificate": False, "SSLSupportMethod": "sni-only",
                                      "MinimumProtocolVersion": "TLSv1.2_2021", "CertificateSource": "acm"},
                "Restrictions": {"GeoRestriction": {"RestrictionType": "none", "Quantity": 0}}, "WebACLId": "",
            })

    def emit_integrations(self, acct: Account) -> None:
        """One form each: a REST VPC link, a REST URL, and an HTTP listener ARN."""
        lbs = [(region, item) for rtype, _i, region, item in acct.items if rtype == "LoadBalancer"]
        for rtype, _i, region, item in list(acct.items):
            local = [lb for r, lb in lbs if r == region]
            if not local or self.r.random() > 0.6:
                continue
            lb = self.r.choice(local)
            if rtype == "ApiGatewayResource" and item.get("resourceMethods"):
                integration: dict[str, Any] = {"type": "HTTP_PROXY", "httpMethod": "ANY"}
                if lb["Type"] == "network":
                    link = self.g.alnum(6)
                    acct.add("ApiGatewayVpcLink", link, region, {
                        "id": link, "name": f"{lb['LoadBalancerName']}-link", "status": "AVAILABLE",
                        "targetArns": [lb["LoadBalancerArn"]],
                    })
                    integration.update(connectionType="VPC_LINK", connectionId=link, uri=f"http://{lb['DNSName']}/")
                else:
                    integration.update(connectionType="INTERNET", uri=f"https://{lb['DNSName']}/")
                for method in item["resourceMethods"].values():
                    method["methodIntegration"] = integration
            elif rtype == "ApiGatewayRoute":
                listener = lb["LoadBalancerArn"].replace(":loadbalancer/", ":listener/") + f"/{self.g.hex(16)}"
                iid = self.g.alnum(7)
                acct.add("ApiGatewayIntegration", f"{item['ApiId']}-{iid}", region, {
                    "IntegrationId": iid, "IntegrationType": "HTTP_PROXY", "ConnectionType": "VPC_LINK",
                    "ConnectionId": self.g.alnum(6), "IntegrationMethod": "ANY", "IntegrationUri": listener,
                    "PayloadFormatVersion": "1.0", "ApiId": item["ApiId"],
                })

    # -- protection --------------------------------------------------------
    def _web_acl(self, acct: Account, region: str, scope: str, name: str) -> dict[str, Any]:
        acl_id = str(uuid.UUID(self.g.hex(32)))
        path = "global" if scope == "CLOUDFRONT" else "regional"
        where = "us-east-1" if scope == "CLOUDFRONT" else region
        arn = f"arn:aws:wafv2:{where}:{acct.id}:{path}/webacl/{name}/{acl_id}"
        visibility = {"SampledRequestsEnabled": True, "CloudWatchMetricsEnabled": True, "MetricName": name}
        rules: list[dict[str, Any]] = [
            {"Name": "AWS-AWSManagedRulesCommonRuleSet", "Priority": 0, "OverrideAction": {"None": {}},
             "Statement": {"ManagedRuleGroupStatement": {"VendorName": "AWS", "Name": "AWSManagedRulesCommonRuleSet"}},
             "VisibilityConfig": visibility},
            {"Name": "rate-limit", "Priority": 1, "Action": {"Block": {}},
             "Statement": {"RateBasedStatement": {"Limit": 2000, "AggregateKeyType": "IP"}},
             "VisibilityConfig": visibility},
        ]
        if self.r.random() < 0.5:
            rules.append({"Name": "block-admin-path", "Priority": 2, "Action": {"Block": {}},
                          "Statement": {"ByteMatchStatement": {
                              "SearchString": "/admin", "FieldToMatch": {"UriPath": {}},
                              "TextTransformations": [{"Priority": 0, "Type": "NONE"}],
                              "PositionalConstraint": "STARTS_WITH"}},
                          "VisibilityConfig": visibility})
        item = {"Name": name, "Id": acl_id, "ARN": arn, "DefaultAction": {"Allow": {}},
                "Description": f"{name} web ACL", "Rules": rules, "VisibilityConfig": visibility,
                "Capacity": 700 + 50 * len(rules), "ManagedByFirewallManager": False,
                "LabelNamespace": f"awswaf:{acct.id}:webacl:{name}:", "Scope": scope}
        acct.add("WafWebAcl", acl_id, "global" if scope == "CLOUDFRONT" else region, item)
        return item

    def emit_waf(self, acct: Account) -> None:
        """Regional ACLs per region, one global ACL. Some stay unattached."""
        def items(rtype: str) -> list[tuple[str, str, dict[str, Any]]]:
            return [(i, region, item) for t, i, region, item in acct.items if t == rtype]

        for region in acct.regions:
            lbs = [item["LoadBalancerArn"] for _i, r, item in items("LoadBalancer")
                   if r == region and item["Type"] == "application"]
            rest = [item for _i, r, item in items("ApiGatewayStage") if r == region]
            if not lbs and not rest:
                continue
            acl = self._web_acl(acct, region, "REGIONAL", f"{acct.code}-{region}-web")
            attached = self.r.sample(lbs, self.r.randint(0, len(lbs)))
            stages = [f"arn:aws:apigateway:{region}::/restapis/{s['restApiId']}/stages/{s['stageName']}" for s in rest]
            for rtype, arns in (("APPLICATION_LOAD_BALANCER", attached), ("API_GATEWAY", stages)):
                acct.add("WafWebAclResources", f"{acl['Id']}-{rtype}", region,
                         {"WebACLArn": acl["ARN"], "ResourceType": rtype, "ResourceArns": arns})
            if self.r.random() < 0.4:
                self._web_acl(acct, region, "REGIONAL", f"{acct.code}-{region}-unattached")
        dists = [item for _i, _r, item in items("CloudFront")]
        if dists:
            acl = self._web_acl(acct, "global", "CLOUDFRONT", f"{acct.code}-edge")
            for dist in self.r.sample(dists, self.r.randint(1, len(dists))):
                dist["WebACLId"] = acl["ARN"]

    def emit_shield(self, acct: Account) -> None:
        """Shield Advanced on prod accounts only, by LB ARN, EIP, and distribution."""
        if acct.env != "prod":
            return
        acct.add("ShieldSubscription", acct.id, "global", {
            "StartTime": "2025-01-01T00:00:00+00:00", "EndTime": "2026-01-01T00:00:00+00:00",
            "TimeCommitmentInSeconds": 31536000,
            "AutoRenew": "ENABLED", "ProactiveEngagementStatus": "ENABLED",
            "SubscriptionArn": f"arn:aws:shield::{acct.id}:subscription/{self.g.hex(16)}",
        })
        arns: list[tuple[str, str]] = []
        for rtype, _i, _region, item in list(acct.items):
            if rtype == "LoadBalancer" and self.r.random() < 0.4:
                allocation = next((a["AllocationId"] for z in item["AvailabilityZones"]
                                   for a in z["LoadBalancerAddresses"]), None)
                if allocation:
                    region = item["LoadBalancerArn"].split(":")[3]
                    arns.append((f"{item['LoadBalancerName']}-eip",
                                 f"arn:aws:ec2:{region}:{acct.id}:eip-allocation/{allocation}"))
                else:
                    arns.append((item["LoadBalancerName"], item["LoadBalancerArn"]))
            elif rtype == "CloudFront" and self.r.random() < 0.5:
                arns.append((item["Id"], item["ARN"]))
        for name, arn in arns:
            pid = str(uuid.UUID(self.g.hex(32)))
            acct.add("ShieldProtection", pid, "global", {
                "Id": pid, "Name": name, "ResourceArn": arn, "HealthCheckIds": [],
                "ProtectionArn": f"arn:aws:shield::{acct.id}:protection/{pid}",
                "ApplicationLayerAutomaticResponseConfiguration": {
                    "Status": self.r.choice(["ENABLED", "DISABLED"]), "Action": {"Count": {}}},
            })

    def emit_api_gateways(self, acct: Account) -> None:
        prod = acct.env == "prod"
        count = self.r.randint(1, 4) if prod else self.r.randint(0, 1)
        for n in range(count):
            region = self.r.choice(acct.regions)
            svc = self.r.choice(SERVICES)
            api_id = self.g.alnum(10)
            if self.r.random() < 0.6:
                root = self.g.alnum(10)
                acct.add("ApiGateway", api_id, region, {
                    "id": api_id, "name": f"{acct.code}-{acct.env}-{svc}-api", "description": f"{svc} REST API",
                    "createdDate": self.g.time(), "apiKeySource": "HEADER",
                    "endpointConfiguration": {"types": [self.r.choice(["REGIONAL", "EDGE"])]},
                    "disableExecuteApiEndpoint": False, "rootResourceId": root,
                })
                acct.add("ApiGatewayResource", f"{api_id}-{root}", region,
                         {"id": root, "path": "/", "restApiId": api_id})
                for part in self.r.sample(["items", "users", "status", "orders", "health", "events"], self.r.randint(1, 4)):
                    rid = self.g.alnum(6)
                    methods = {m: {} for m in self.r.sample(["GET", "POST", "PUT", "DELETE"], self.r.randint(1, 3))}
                    acct.add("ApiGatewayResource", f"{api_id}-{rid}", region, {
                        "id": rid, "parentId": root, "pathPart": part, "path": f"/{part}",
                        "resourceMethods": methods, "restApiId": api_id,
                    })
                for stage in (["v1", "prod"] if prod else ["v1"]):
                    acct.add("ApiGatewayStage", f"{api_id}-{stage}", region, {
                        "deploymentId": self.g.alnum(6), "stageName": stage, "cacheClusterEnabled": False,
                        "cacheClusterStatus": "NOT_AVAILABLE", "methodSettings": {}, "tracingEnabled": False,
                        "createdDate": self.g.time(), "lastUpdatedDate": self.g.time(), "restApiId": api_id,
                    })
            else:
                acct.add("ApiGateway", api_id, region, {
                    "ApiEndpoint": f"https://{api_id}.execute-api.{region}.amazonaws.com", "ApiId": api_id,
                    "ApiKeySelectionExpression": "$request.header.x-api-key", "CreatedDate": self.g.time(),
                    "DisableExecuteApiEndpoint": False, "Name": f"{acct.code}-{acct.env}-{svc}-http",
                    "ProtocolType": "HTTP", "RouteSelectionExpression": "$request.method $request.path", "Tags": {},
                })
                for path in self.r.sample(["/items", "/webhook", "/status", "/events"], self.r.randint(1, 3)):
                    rid = self.g.alnum(7)
                    acct.add("ApiGatewayRoute", f"{api_id}-{rid}", region, {
                        "ApiKeyRequired": False, "AuthorizationType": "NONE", "RouteId": rid,
                        "RouteKey": f"{self.r.choice(['GET', 'POST', 'ANY'])} {path}",
                        "Target": f"integrations/{self.g.alnum(7)}", "ApiId": api_id,
                    })
                acct.add("ApiGatewayHttpStage", f"{api_id}-$default", region, {
                    "AutoDeploy": True, "CreatedDate": self.g.time(), "DefaultRouteSettings": {"DetailedMetricsEnabled": False},
                    "DeploymentId": self.g.alnum(6), "LastUpdatedDate": self.g.time(), "RouteSettings": {},
                    "StageName": "$default", "StageVariables": {}, "Tags": {}, "ApiId": api_id,
                })

    # -- account without a transit gateway --------------------------------
    @contextmanager
    def _own_stream(self, salt: str):
        """A separate random stream, so adding this account leaves the others as they were."""
        saved = self.g.r
        self.g.r = self.r = random.Random(f"{salt}-{self.seed}")
        try:
            yield
        finally:
            self.g.r = self.r = saved

    def build_vpc_only(self) -> None:
        with self._own_stream("vpc-only"):
            self._build_vpc_only()

    def _build_vpc_only(self) -> None:
        acct = Account(f"{ID_PREFIX}0000301", f"{self.prefix}-solo-prod", "prod", "none", "solo")
        acct.block = self._block("none")
        acct.regions = ["eu-central-1", "eu-west-1"]
        self.accounts.append(acct)
        app = self.new_vpc(acct, "eu-central-1", "app", azs=3, public=True, data_azs=2, nat_per_az=True)
        srv = self.new_vpc(acct, "eu-central-1", "srv", azs=2, public=False, data_azs=2, nat_per_az=False)
        batch = self.new_vpc(acct, "eu-central-1", "batch", azs=2, public=True, data_azs=0, nat_per_az=False)
        web = self.new_vpc(acct, "eu-west-1", "web", azs=2, public=True, data_azs=0, nat_per_az=False)
        # Peerings stay inside one region: a dump keeps one file per peering id,
        # so an inter-region peering of one account would reach only one side.
        for a, b in ((app, srv), (app, batch)):
            pcx = self.g.aws_id("pcx")
            a.peer_routes.append((b.cidr, pcx))
            b.peer_routes.append((a.cidr, pcx))
            acct.add("VpcPeeringConnection", pcx, a.region, {
                "AccepterVpcInfo": self._pcx_side(b), "RequesterVpcInfo": self._pcx_side(a),
                "Status": {"Code": "active", "Message": "Active"},
                "Tags": tags(Name=f"{a.name} to {b.name}"), "VpcPeeringConnectionId": pcx,
            })
        # A VPN gateway attached to the app VPC, with no transit gateway: each
        # subnet route table of that VPC propagates it (PropagatingVgws), so the
        # on-premises ranges show up there as EnableVgwRoutePropagation routes.
        app.vgw = self.g.aws_id("vgw")
        on_prem = iter(ipaddress.ip_network("192.168.200.0/21").subnets(new_prefix=24))
        for site, bgp in (("office-munich", False), ("dc-zurich", True)):
            cidrs = [str(next(on_prem)) for _ in range(2)]
            vpn, item = self._customer_vpn(acct, app.region, site, cidrs, "192.0.2.0/24", bgp=bgp)
            item["VpnGatewayId"] = app.vgw
            app.vgw_cidrs.extend(cidrs)
            acct.add("VpnConnection", vpn, app.region, item)
        acct.add("VpnGateway", app.vgw, app.region, {
            "State": "available", "Type": "ipsec.1",
            "VpcAttachments": [{"State": "attached", "VpcId": app.id}],
            "VpnGatewayId": app.vgw, "AmazonSideAsn": 64512,
            "Tags": tags(Name=f"{app.name}-vgw", Owner="Platform"),
        })
        acct.add("Account", acct.id, "global", {"name": acct.name})
        self.emit_azs(acct)
        for vpc in acct.vpcs:
            self.emit_vpc(vpc)
        self._vpc_only_edge(acct, app, srv, web)

    def _load_balancer(self, acct: Account, vpc: Vpc, svc: str, kind: str, internet: bool) -> dict[str, Any]:
        region = vpc.region
        short = "alb" if kind == "application" else "nlb"
        name = f"{acct.code}-{acct.env}-{svc}-{short}"
        lb_hash = self.g.hex(16)
        arn = (f"arn:aws:elasticloadbalancing:{region}:{acct.id}:loadbalancer/"
               f"{'app' if kind == 'application' else 'net'}/{name}/{lb_hash}")
        if kind == "network":
            dns = f"{name}-{lb_hash}.elb.{region}.amazonaws.com"
        else:
            dns = f"{'' if internet else 'internal-'}{name}-{self.r.randint(10**9, 10**10 - 1)}.{region}.elb.amazonaws.com"
        item: dict[str, Any] = {
            "LoadBalancerArn": arn, "DNSName": dns,
            "CanonicalHostedZoneId": (ALB_ZONE if kind == "application" else NLB_ZONE)[region],
            "CreatedTime": self.g.time(), "LoadBalancerName": name,
            "Scheme": "internet-facing" if internet else "internal", "VpcId": vpc.id,
            "State": {"Code": "active"}, "Type": kind, "IpAddressType": "ipv4",
            "AvailabilityZones": [{"ZoneName": sn.az, "SubnetId": sn.id, "LoadBalancerAddresses": []}
                                  for sn in vpc.tier("public" if internet else "private")],
        }
        if kind == "application":
            item["SecurityGroups"] = [self.g.aws_id("sg")]
        acct.add("LoadBalancer", arn, region, item)
        return item

    def _rest_api(self, acct: Account, region: str, name: str, endpoint: dict[str, Any],
                  parts: list[str], integration: dict[str, Any] | None) -> tuple[str, str]:
        api_id, root = self.g.alnum(10), self.g.alnum(10)
        acct.add("ApiGateway", api_id, region, {
            "id": api_id, "name": name, "description": f"{name} REST API", "createdDate": self.g.time(),
            "apiKeySource": "HEADER", "endpointConfiguration": endpoint,
            "disableExecuteApiEndpoint": False, "rootResourceId": root,
        })
        acct.add("ApiGatewayResource", f"{api_id}-{root}", region, {"id": root, "path": "/", "restApiId": api_id})
        for part in parts:
            rid = self.g.alnum(6)
            methods: dict[str, Any] = {m: {} for m in ("GET", "POST")}
            if integration:
                for method in methods.values():
                    method["methodIntegration"] = dict(integration)
            acct.add("ApiGatewayResource", f"{api_id}-{rid}", region, {
                "id": rid, "parentId": root, "pathPart": part, "path": f"/{part}",
                "resourceMethods": methods, "restApiId": api_id,
            })
        acct.add("ApiGatewayStage", f"{api_id}-v1", region, {
            "deploymentId": self.g.alnum(6), "stageName": "v1", "cacheClusterEnabled": False,
            "cacheClusterStatus": "NOT_AVAILABLE", "methodSettings": {}, "tracingEnabled": False,
            "createdDate": self.g.time(), "lastUpdatedDate": self.g.time(), "restApiId": api_id,
        })
        return api_id, f"arn:aws:apigateway:{region}::/restapis/{api_id}/stages/v1"

    def _vpc_only_edge(self, acct: Account, app: Vpc, srv: Vpc, web: Vpc) -> None:
        """One of each ingress kind, all wired, so every lit rule has something to light."""
        euc1, euw1 = app.region, web.region
        alb = self._load_balancer(acct, app, "web", "application", internet=True)
        nlb = self._load_balancer(acct, app, "orders", "network", internet=False)
        west = self._load_balancer(acct, web, "portal", "application", internet=True)

        # A regional REST API behind a VPC link to the internal NLB.
        link = self.g.alnum(6)
        acct.add("ApiGatewayVpcLink", link, euc1, {
            "id": link, "name": f"{nlb['LoadBalancerName']}-link", "status": "AVAILABLE",
            "targetArns": [nlb["LoadBalancerArn"]],
        })
        _orders, orders_stage = self._rest_api(
            acct, euc1, f"{acct.code}-{acct.env}-orders-api", {"types": ["REGIONAL"]}, ["orders", "status"],
            {"type": "HTTP_PROXY", "httpMethod": "ANY", "connectionType": "VPC_LINK",
             "connectionId": link, "uri": f"http://{nlb['DNSName']}/"},
        )
        # A private REST API, reached from the srv VPC through an interface endpoint.
        vpce = self.g.aws_id("vpce")
        acct.add("VpcEndpoint", vpce, euc1, {
            "VpcEndpointId": vpce, "VpcId": srv.id, "VpcEndpointType": "Interface",
            "ServiceName": f"com.amazonaws.{euc1}.execute-api",
        })
        _internal, internal_stage = self._rest_api(
            acct, euc1, f"{acct.code}-{acct.env}-internal-api",
            {"types": ["PRIVATE"], "vpcEndpointIds": [vpce]}, ["items"], None,
        )
        # An HTTP API whose route goes to the public ALB's listener.
        http_id = self.g.alnum(10)
        acct.add("ApiGateway", http_id, euc1, {
            "ApiEndpoint": f"https://{http_id}.execute-api.{euc1}.amazonaws.com", "ApiId": http_id,
            "ApiKeySelectionExpression": "$request.header.x-api-key", "CreatedDate": self.g.time(),
            "DisableExecuteApiEndpoint": False, "Name": f"{acct.code}-{acct.env}-webhook-http",
            "ProtocolType": "HTTP", "RouteSelectionExpression": "$request.method $request.path", "Tags": {},
        })
        iid = self.g.alnum(7)
        acct.add("ApiGatewayRoute", f"{http_id}-{self.g.alnum(7)}", euc1, {
            "ApiKeyRequired": False, "AuthorizationType": "NONE", "RouteId": self.g.alnum(7),
            "RouteKey": "POST /webhook", "Target": f"integrations/{iid}", "ApiId": http_id,
        })
        acct.add("ApiGatewayIntegration", f"{http_id}-{iid}", euc1, {
            "IntegrationId": iid, "IntegrationType": "HTTP_PROXY", "ConnectionType": "VPC_LINK",
            "ConnectionId": self.g.alnum(6), "IntegrationMethod": "ANY",
            "IntegrationUri": alb["LoadBalancerArn"].replace(":loadbalancer/", ":listener/") + f"/{self.g.hex(16)}",
            "PayloadFormatVersion": "1.0", "ApiId": http_id,
        })
        acct.add("ApiGatewayHttpStage", f"{http_id}-$default", euc1, {
            "AutoDeploy": True, "CreatedDate": self.g.time(), "DefaultRouteSettings": {"DetailedMetricsEnabled": False},
            "DeploymentId": self.g.alnum(6), "LastUpdatedDate": self.g.time(), "RouteSettings": {},
            "StageName": "$default", "StageVariables": {}, "Tags": {}, "ApiId": http_id,
        })

        # WAF Regional: one ACL per region, on the public ALBs and the REST stages.
        for region, albs, stages in ((euc1, [alb], [orders_stage, internal_stage]), (euw1, [west], [])):
            acl = self._web_acl(acct, region, "REGIONAL", f"{acct.code}-{region}-web")
            for rtype, arns in (("APPLICATION_LOAD_BALANCER", [a["LoadBalancerArn"] for a in albs]),
                                ("API_GATEWAY", stages)):
                acct.add("WafWebAclResources", f"{acl['Id']}-{rtype}", region,
                         {"WebACLArn": acl["ARN"], "ResourceType": rtype, "ResourceArns": arns})

        # CloudFront: one distribution in front of the public ALB, one on S3 only.
        global_acl = self._web_acl(acct, "global", "CLOUDFRONT", f"{acct.code}-edge")
        dists = []
        for svc, lb in (("web", alb), ("docs", None)):
            dist = "E" + self.g.alnum(13, upper=True)
            bucket = f"{self.prefix}-{acct.code}-{acct.env}-{svc}"
            origins = [{
                "Id": f"s3-{bucket}", "DomainName": f"{bucket}.s3.{euc1}.amazonaws.com", "OriginPath": "",
                "CustomHeaders": {"Quantity": 0}, "S3OriginConfig": {"OriginAccessIdentity": ""},
                "ConnectionAttempts": 3, "ConnectionTimeout": 10, "OriginShield": {"Enabled": False},
            }]
            behaviors = []
            if lb:
                origins.append({
                    "Id": f"lb-{lb['LoadBalancerName']}", "DomainName": lb["DNSName"], "OriginPath": "",
                    "CustomHeaders": {"Quantity": 0}, "ConnectionAttempts": 3, "ConnectionTimeout": 10,
                    "CustomOriginConfig": {"HTTPPort": 80, "HTTPSPort": 443, "OriginProtocolPolicy": "https-only"},
                    "OriginShield": {"Enabled": False},
                })
                behaviors.append({"PathPattern": "/api/*", "TargetOriginId": origins[-1]["Id"],
                                  "ViewerProtocolPolicy": "https-only"})
            item = {
                "Id": dist, "ARN": f"arn:aws:cloudfront::{acct.id}:distribution/{dist}", "Status": "Deployed",
                "LastModifiedTime": self.g.time(), "DomainName": f"d{self.g.alnum(13)}.cloudfront.net",
                "Aliases": {"Quantity": 1, "Items": [f"{svc}.{acct.code}-{acct.env}.example.com"]},
                "Origins": {"Quantity": len(origins), "Items": origins}, "OriginGroups": {"Quantity": 0},
                "DefaultCacheBehavior": {"TargetOriginId": origins[0]["Id"], "ViewerProtocolPolicy": "redirect-to-https",
                                         "Compress": True, "CachePolicyId": "658327ea-f89d-4fab-a63d-7e88639e58f6"},
                "CacheBehaviors": {"Quantity": len(behaviors), "Items": behaviors} if behaviors else {"Quantity": 0},
                "CustomErrorResponses": {"Quantity": 0},
                "Comment": f"{svc} distribution for {acct.code} {acct.env}", "PriceClass": "PriceClass_100",
                "Enabled": True, "HttpVersion": "http2", "IsIPV6Enabled": True, "Staging": False,
                "ViewerCertificate": {"CloudFrontDefaultCertificate": False, "SSLSupportMethod": "sni-only",
                                      "MinimumProtocolVersion": "TLSv1.2_2021", "CertificateSource": "acm"},
                "Restrictions": {"GeoRestriction": {"RestrictionType": "none", "Quantity": 0}},
                "WebACLId": global_acl["ARN"],
            }
            acct.add("CloudFront", dist, "global", item)
            dists.append(item)

        # Shield Advanced on the public ALB and the first distribution.
        acct.add("ShieldSubscription", acct.id, "global", {
            "StartTime": "2025-01-01T00:00:00+00:00", "EndTime": "2026-01-01T00:00:00+00:00",
            "TimeCommitmentInSeconds": 31536000, "AutoRenew": "ENABLED", "ProactiveEngagementStatus": "ENABLED",
            "SubscriptionArn": f"arn:aws:shield::{acct.id}:subscription/{self.g.hex(16)}",
        })
        for name, arn in ((alb["LoadBalancerName"], alb["LoadBalancerArn"]), (dists[0]["Id"], dists[0]["ARN"])):
            pid = str(uuid.UUID(self.g.hex(32)))
            acct.add("ShieldProtection", pid, "global", {
                "Id": pid, "Name": name, "ResourceArn": arn, "HealthCheckIds": [],
                "ProtectionArn": f"arn:aws:shield::{acct.id}:protection/{pid}",
                "ApplicationLayerAutomaticResponseConfiguration": {"Status": "ENABLED", "Action": {"Count": {}}},
            })

    # -- Direct Connect --------------------------------------------------
    def make_direct_connect(self) -> None:
        """One sample of every way Direct Connect can be connected:

        1. private interface to a VPN gateway, no Direct Connect gateway
        2. private interface to a gateway with VPN gateways of two accounts and three regions
        3. transit interface to a gateway with transit gateways of two accounts
        4. public interface only
        5. an interface hosted for another account
        6. a LAG with two circuits
        7. a VPN over the transit interface (private IP VPN)
        8. a gateway associated with Cloud WAN
        9. a gateway with nothing attached, a circuit that is down, one still ordered

        A second public interface advertises a customer gateway's address, as a VPN
        over a public interface does.
        """
        eu, us = self.hubs["eu"], self.hubs["us"]
        solo = next(a for a in self.accounts if a.code == "solo")
        app = next(v for v in solo.vpcs if v.vgw)
        prod, euw1, us_prod = self.tgws["eu"]["prod"], self.tgws["eu"]["euw1"], self.tgws["us"]["prod"]

        # 6 and 3: both circuits of the LAG carry the transit interfaces.
        lag = self._dx_lag(eu, "eu-central-1", "EqFR5", "dc-frankfurt")
        corp = self._dx_gateway(eu, "corp", 64701)
        self._dx_vif(eu, lag, "eu-central-1", "corp-transit", "transit", 401, gateway=corp)
        attachments = {t.key + t.region: self._dx_tgw(corp, t) for t in (prod, euw1, us_prod)}
        # 8
        wan = self._dx_gateway(eu, "wan", 64702)
        self._dx_vif(eu, lag, "eu-central-1", "wan-transit", "transit", 402, gateway=wan)
        self._dx_association(eu, wan, associatedCoreNetwork={
            "id": self.g.aws_id("core-network"), "ownerAccount": eu.id})
        # 7
        self._private_ip_vpn(prod, attachments[prod.key + prod.region])

        # 2
        circuit = self._dx_connection(eu, "eu-west-1", "EqDB1", "dc-dublin")
        vpcs = self._dx_gateway(eu, "vpcs", 64703)
        self._dx_vif(eu, circuit, "eu-west-1", "vpcs-private", "private", 101, gateway=vpcs)
        for vpc in [v for a in (eu, us) for v in a.vpcs if v.vgw]:
            self._dx_association(eu, vpcs, [vpc.cidr], associatedGateway={
                "id": vpc.vgw, "type": "virtualPrivateGateway", "ownerAccount": vpc.account.id, "region": vpc.region})

        # 1 and 5: the account's own circuit, and an interface hosted on the hub's.
        own = self._dx_connection(solo, app.region, "InterxionFRA6", "dc-zurich")
        self._dx_vif(solo, own, app.region, "solo-private", "private", 201, vgw=app.vgw)
        shared = self._dx_connection(eu, "eu-central-1", "EqAM3", "dc-amsterdam")
        self._dx_vif(solo, shared, app.region, "solo-hosted", "private", 202, vgw=app.vgw, seen_by=eu)

        # 4, and the interface that a VPN of the transit gateway runs over.
        public = self._dx_connection(us, "us-east-1", "EqDC2", "dc-virginia")
        self._dx_vif(us, public, "us-east-1", "public-services", "public", 301, prefixes=["2001:db8:100::/48"])
        vpn_ids = {vpn for _att, vpn, _cidrs in us_prod.vpns}
        used = {i["CustomerGatewayId"] for t, k, _r, i in us.items if t == "VpnConnection" and k in vpn_ids}
        address = next(i["IpAddress"] for t, k, _r, i in us.items if t == "CustomerGateway" and k in used)
        self._dx_vif(us, public, "us-east-1", "public-vpn", "public", 302, prefixes=[f"{address}/32"])

        # 9
        self._dx_gateway(us, "spare", 64704)
        self._dx_connection(us, "us-east-1", "CSVA1", "office-newyork", state="down")
        self._dx_connection(us, "us-east-1", "CSVA1", "party-core", state="requested")

    @staticmethod
    def _dx_tags(name: str) -> list[dict[str, str]]:
        # Direct Connect writes its tags in lowercase.
        return [{"key": "Name", "value": name}, {"key": "Owner", "value": "Platform"}]

    def _dx_circuit(self, acct: Account, region: str, location: str, name: str, device: int,
                    state: str = "available", bandwidth: str = "10Gbps", **more: Any) -> dict[str, Any]:
        circuit = f"dxcon-{self.g.alnum(8)}"
        item: dict[str, Any] = {
            "ownerAccount": acct.id, "connectionId": circuit, "connectionName": name, "connectionState": state,
            "region": region, "location": location, "bandwidth": bandwidth, "tags": self._dx_tags(name), **more,
        }
        # AWS assigns the device once the circuit is built.
        if state != "requested":
            item["awsDeviceV2"] = f"{location}-{device:012x}"
        acct.add("DirectConnectConnection", circuit, region, item)
        return item

    def _dx_connection(self, acct: Account, region: str, location: str, site: str, state: str = "available") -> str:
        return self._dx_circuit(acct, region, location, f"{site}-dx", self.r.randint(1, 9), state, "1Gbps")["connectionId"]

    def _dx_lag(self, acct: Account, region: str, location: str, site: str) -> str:
        lag, device = f"dxlag-{self.g.alnum(8)}", self.r.randint(1, 9)
        circuits = [self._dx_circuit(acct, region, location, f"{site}-dx-{n}", device, lagId=lag) for n in (1, 2)]
        acct.add("DirectConnectLag", lag, region, {
            "connectionsBandwidth": "10Gbps", "numberOfConnections": len(circuits), "minimumLinks": 1,
            "lagId": lag, "ownerAccount": acct.id, "lagName": f"{site}-lag", "lagState": "available",
            "location": location, "region": region, "awsDeviceV2": circuits[0]["awsDeviceV2"],
            "connections": circuits, "tags": self._dx_tags(f"{site}-lag"),
        })
        return lag

    def _dx_gateway(self, acct: Account, name: str, asn: int) -> str:
        gateway = str(uuid.UUID(self.g.hex(32)))
        acct.add("DirectConnectGateway", gateway, "global", {
            "directConnectGatewayId": gateway, "directConnectGatewayName": f"{name}-dxgw", "amazonSideAsn": asn,
            "ownerAccount": acct.id, "directConnectGatewayState": "available", "tags": self._dx_tags(f"{name}-dxgw"),
        })
        return gateway

    def _dx_vif(self, acct: Account, circuit: str, region: str, name: str, kind: str, vlan: int, *,
                gateway: str | None = None, vgw: str | None = None, prefixes: list[str] | None = None,
                seen_by: Account | None = None) -> None:
        ipv6 = bool(prefixes) and ":" in prefixes[0]
        amazon, customer = ("2001:db8:ff::1/125", "2001:db8:ff::2/125") if ipv6 else (
            f"169.254.{vlan % 250}.1/30", f"169.254.{vlan % 250}.2/30")
        peer = {
            "asn": 65010, "asnLong": 65010, "addressFamily": "ipv6" if ipv6 else "ipv4",
            "amazonAddress": amazon, "customerAddress": customer,
        }
        vif = f"dxvif-{self.g.alnum(8)}"
        item: dict[str, Any] = {
            "ownerAccount": acct.id, "virtualInterfaceId": vif, "connectionId": circuit,
            "virtualInterfaceType": kind, "virtualInterfaceName": name, "vlan": vlan, **peer,
            "amazonSideAsn": 64512, "virtualInterfaceState": "available", "region": region,
            "routeFilterPrefixes": [{"cidr": c} for c in prefixes or []],
            "bgpPeers": [{**peer, "bgpPeerState": "available", "bgpStatus": "up"}],
            "tags": self._dx_tags(name),
        }
        if gateway:
            item["directConnectGatewayId"] = gateway
        if vgw:
            item["virtualGatewayId"] = vgw
        for viewer in (acct, seen_by):
            if viewer:
                viewer.add("DirectConnectVif", vif, region, item)

    def _dx_association(self, acct: Account, gateway: str, prefixes: list[str] | None = None, **other: Any) -> None:
        association = str(uuid.UUID(self.g.hex(32)))
        acct.add("DirectConnectGatewayAssociation", association, "global", {
            "directConnectGatewayId": gateway, "associationId": association, "associationState": "associated",
            "allowedPrefixesToDirectConnectGateway": [{"cidr": c} for c in prefixes or []], **other,
        })

    def _dx_tgw(self, gateway: str, tgw: Tgw) -> str:
        """A transit gateway behind a Direct Connect gateway of the EU hub, with the
        attachment its owner sees and the on-premises range it learns."""
        hub = self.hubs["eu"]
        self._dx_association(hub, gateway, [v.cidr for _a, v in tgw.hubs], associatedGateway={
            "id": tgw.id, "type": "transitGateway", "ownerAccount": tgw.owner.id, "region": tgw.region})
        att = self.g.aws_id("tgw-attach")
        tgw.owner.add("TransitGatewayAttachment", att, tgw.region, {
            "TransitGatewayAttachmentId": att, "TransitGatewayId": tgw.id, "TransitGatewayOwnerId": tgw.owner.id,
            "ResourceOwnerId": hub.id, "ResourceType": "direct-connect-gateway", "ResourceId": gateway,
            "State": "available", "Association": {"TransitGatewayRouteTableId": tgw.hub_rtb, "State": "associated"},
            "CreationTime": self.g.time(), "Tags": [],
        })
        self._tgw_route(tgw.owner, tgw.region, tgw.spokes_rtb, "192.168.240.0/21", att, gateway,
                        "direct-connect-gateway", "propagated")
        return att

    def _private_ip_vpn(self, tgw: Tgw, transport: str) -> None:
        acct, region = tgw.owner, tgw.region
        vpn, item = self._customer_vpn(acct, region, "dc-frankfurt-private", [], "192.168.247.0/24", bgp=True)
        item["TransitGatewayId"], item["GatewayAssociationState"] = tgw.id, "associated"
        item["Options"]["OutsideIpAddressType"] = "PrivateIpv4"
        item["Options"]["TransportTransitGatewayAttachmentId"] = transport
        acct.add("VpnConnection", vpn, region, item)
        att = self.g.aws_id("tgw-attach")
        acct.add("TransitGatewayAttachment", att, region, {
            "TransitGatewayAttachmentId": att, "TransitGatewayId": tgw.id, "TransitGatewayOwnerId": acct.id,
            "ResourceOwnerId": acct.id, "ResourceType": "vpn", "ResourceId": vpn, "State": "available",
            "Association": {"TransitGatewayRouteTableId": tgw.hub_rtb, "State": "associated"},
            "CreationTime": self.g.time(), "Tags": [],
        })

    # -- run -------------------------------------------------------------
    def build(self) -> None:
        self.make_accounts()
        self.make_tgws()
        self.make_hub_vpcs()
        self.make_platform_vpcs()
        self.make_vpc_peerings()
        self.make_vpn()
        self.make_tgw_peerings()
        for acct in self.accounts:
            acct.add("Account", acct.id, "global", {"name": acct.name})
            self.emit_azs(acct)
            for vpc in acct.vpcs:
                self.emit_vpc(vpc)
        self.emit_tgws()
        self.emit_tgw_routing()
        for acct in self.accounts:
            if acct.code:
                public_lbs = self.emit_load_balancers(acct)
                self.emit_cloudfront(acct, public_lbs)
                self.emit_api_gateways(acct)
                self.emit_integrations(acct)
                self.emit_waf(acct)
                self.emit_shield(acct)
        self.build_vpc_only()
        with self._own_stream("network-acls"):
            self.emit_network_acls()
        with self._own_stream("security-groups"):
            self.emit_security_groups()
        with self._own_stream("direct-connect"):
            self.make_direct_connect()


# ---------------------------------------------------------------------------
# Checks
# ---------------------------------------------------------------------------
def check(builder: Builder) -> list[str]:
    errors: list[str] = []
    existing = _existing_vpc_cidrs()
    all_cidrs = []
    by_acct: dict[str, dict[str, dict[str, dict]]] = {}
    for acct in builder.accounts:
        index: dict[str, dict[str, dict]] = defaultdict(dict)
        seen: set[tuple[str, str]] = set()
        for rtype, item_id, _region, item in acct.items:
            if (rtype, item_id) in seen:
                errors.append(f"{acct.id}: duplicate {rtype} {item_id}")
            seen.add((rtype, item_id))
            index[rtype][item_id] = item
        by_acct[acct.id] = index
    for acct in builder.accounts:
        index = by_acct[acct.id]
        vpcs, subnets = index["Vpc"], index["Subnet"]
        for vpc_id, vpc in vpcs.items():
            net = ipaddress.ip_network(vpc["CidrBlock"])
            all_cidrs.append(net)
            if any(net.overlaps(e) for e in existing):
                errors.append(f"{acct.id}: {vpc_id} overlaps an existing sample VPC")
        for sid, sn in subnets.items():
            parent = vpcs.get(sn["VpcId"])
            if not parent:
                errors.append(f"{acct.id}: subnet {sid} has no VPC")
            elif not ipaddress.ip_network(sn["CidrBlock"]).subnet_of(ipaddress.ip_network(parent["CidrBlock"])):
                errors.append(f"{acct.id}: subnet {sid} outside its VPC")
        targets = set(index["InternetGateway"]) | set(index["NatGateway"]) | set(index["VpcPeeringConnection"]) \
            | set(index["TransitGateway"]) | set(index["VpnGateway"]) | {"local"}
        for rtb_id, rtb in index["RouteTable"].items():
            if rtb["VpcId"] not in vpcs:
                errors.append(f"{acct.id}: {rtb_id} has no VPC")
            for assoc in rtb["Associations"]:
                if assoc.get("SubnetId") and assoc["SubnetId"] not in subnets:
                    errors.append(f"{acct.id}: {rtb_id} associates a missing subnet")
            for route in rtb["Routes"]:
                target = (route.get("TransitGatewayId") or route.get("NatGatewayId")
                          or route.get("VpcPeeringConnectionId") or route.get("GatewayId"))
                if target not in targets:
                    errors.append(f"{acct.id}: {rtb_id} routes to unknown {target}")
        used = Counter(a["SubnetId"] for acl in index["NetworkAcl"].values() for a in acl["Associations"])
        if any(used[sid] != 1 for sid in subnets) or set(used) - set(subnets):
            errors.append(f"{acct.id}: a subnet without exactly one network ACL")
        groups, group_subnets = index["SecurityGroup"], {e["SubnetId"] for e in index["NetworkInterface"].values()}
        if not group_subnets <= set(subnets):
            errors.append(f"{acct.id}: an interface in a missing subnet")
        for item in [*index["LoadBalancer"].values(), *index["NetworkInterface"].values()]:
            used_groups = item.get("SecurityGroups") or [g["GroupId"] for g in item.get("Groups") or []]
            if not set(used_groups) <= set(groups):
                errors.append(f"{acct.id}: a security group in use is missing")
        for rtype in ("InternetGateway", "NatGateway", "LoadBalancer", "NetworkAcl", "SecurityGroup"):
            for item_id, item in index[rtype].items():
                vpc_id = item.get("VpcId") or (item.get("Attachments") or [{}])[0].get("VpcId")
                if vpc_id not in vpcs:
                    errors.append(f"{acct.id}: {rtype} {item_id} has no VPC")
        for att_id, att in index["TransitGatewayAttachment"].items():
            owner_tgws = by_acct[att["TransitGatewayOwnerId"]]["TransitGateway"]
            if att["TransitGatewayId"] not in owner_tgws:
                errors.append(f"{acct.id}: {att_id} on unknown TGW")
            if att["ResourceType"] == "vpc" and att["ResourceId"] not in by_acct[att["ResourceOwnerId"]]["Vpc"]:
                errors.append(f"{acct.id}: {att_id} attaches a missing VPC")
        for vpn_id, vpn in index["VpnConnection"].items():
            if vpn["CustomerGatewayId"] not in index["CustomerGateway"]:
                errors.append(f"{acct.id}: {vpn_id} missing CGW")
            if vpn.get("VpnGatewayId") and vpn["VpnGatewayId"] not in index["VpnGateway"]:
                errors.append(f"{acct.id}: {vpn_id} missing VGW")
    errors += _check_direct_connect(by_acct)
    for i, a in enumerate(all_cidrs):
        for b in all_cidrs[i + 1:]:
            if a.overlaps(b):
                errors.append(f"overlapping generated VPCs {a} {b}")
    return errors


def _check_direct_connect(by_acct: dict[str, dict[str, dict[str, dict]]]) -> list[str]:
    """Every circuit, gateway, and association names something that exists."""
    def ids(*rtypes: str) -> set[str]:
        return {item_id for index in by_acct.values() for rtype in rtypes for item_id in index[rtype]}

    errors: list[str] = []
    circuits, gateways = ids("DirectConnectConnection", "DirectConnectLag"), ids("DirectConnectGateway")
    behind = ids("VpnGateway", "TransitGateway")
    for index in by_acct.values():
        for vif_id, vif in index["DirectConnectVif"].items():
            if vif["connectionId"] not in circuits:
                errors.append(f"{vif_id} on an unknown circuit")
            if vif.get("directConnectGatewayId", next(iter(gateways))) not in gateways:
                errors.append(f"{vif_id} on an unknown Direct Connect gateway")
            if vif.get("virtualGatewayId", next(iter(behind))) not in behind:
                errors.append(f"{vif_id} on an unknown VPN gateway")
        for item_id, item in index["DirectConnectGatewayAssociation"].items():
            other = item.get("associatedGateway")
            if item["directConnectGatewayId"] not in gateways or (other and other["id"] not in behind):
                errors.append(f"association {item_id} with an unknown end")
    return errors


def _existing_vpc_cidrs() -> list[ipaddress.IPv4Network]:
    out = []
    if samples_dir().is_dir():
        for path in samples_dir().glob("*-Vpc-*.json"):
            if path.name.startswith(ID_PREFIX):
                continue
            cidr = json.loads(path.read_text(encoding="utf-8")).get("CidrBlock")
            if cidr:
                out.append(ipaddress.ip_network(cidr))
    return out


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------
def write_samples(builder: Builder) -> Counter:
    for path in samples_dir().glob(f"{ID_PREFIX}*.json"):
        path.unlink()
    totals: Counter = Counter()
    for acct in builder.accounts:
        sink = SampleSink(acct.id)
        for rtype, item_id, region, item in acct.items:
            sink.record(rtype, item_id, region, item)
            totals[rtype] += 1
    return totals


def accounts_block(builder: Builder) -> str:
    return "".join(f'- "{a.id}"\n' for a in builder.accounts)


def write_accounts(builder: Builder) -> None:
    """Replace the ID_PREFIX ids in the account list, keep the rest."""
    from collector.accounts import parse_accounts

    path = accounts_file()
    text = path.read_text(encoding="utf-8") if path.is_file() else ""
    header = "".join(line + "\n" for line in text.splitlines() if line.startswith("#"))
    kept = [i for i in parse_accounts(text, str(path)) if not i.startswith(ID_PREFIX)]
    ids = kept + [a.id for a in builder.accounts]
    body = "".join(f'- "{i}"\n' for i in ids)
    path.write_text(header + body, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--prefix", default="example", help="account name prefix (default: example)")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--write-accounts", action="store_true",
                        help=f"replace the {ID_PREFIX}* ids in accounts.yaml (otherwise print them)")
    args = parser.parse_args()

    builder = Builder(args.prefix, args.seed)
    builder.build()
    errors = check(builder)
    if errors:
        for err in errors[:50]:
            print("ERROR", err, file=sys.stderr)
        raise SystemExit(f"{len(errors)} consistency error(s); nothing written")
    totals = write_samples(builder)
    print(f"Wrote {sum(totals.values())} files for {len(builder.accounts)} accounts under {samples_dir()}")
    for rtype, count in sorted(totals.items()):
        print(f"  {rtype:40} {count}")
    if args.write_accounts:
        write_accounts(builder)
        print(f"Updated {accounts_file()}")
    else:
        print(accounts_block(builder))


if __name__ == "__main__":
    main()
