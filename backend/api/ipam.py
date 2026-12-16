"""User-defined IP address pools and reservations for the IPAM view.

Reads are public. Writes live under ``/settings``, like every other settings
write, so one path rule decides who may change them.
"""
from __future__ import annotations

import ipaddress
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Response
from pydantic import BaseModel, StringConstraints, field_validator

from api.params import Provider, id_taken, require_settings_writes
from common import ipam_pools, ipam_reservations
from common.settings_ids import IdTaken

router = APIRouter(prefix="/ipam", tags=["ipam"])
settings_router = APIRouter(
    prefix="/settings/ipam", tags=["settings"], dependencies=[Depends(require_settings_writes)]
)

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
PoolId = Annotated[str, Path(min_length=1, max_length=128)]


class IpPoolIn(BaseModel):
    name: Name
    cidr: str
    description: Description = ""

    @field_validator("cidr")
    @classmethod
    def _network(cls, value: str) -> str:
        # Host bits are cleared: "10.0.1.0/8" is stored as "10.0.0.0/8".
        try:
            return str(ipaddress.ip_network(value.strip(), strict=False))
        except ValueError as exc:
            raise ValueError("cidr must be an IP network such as 10.0.0.0/8") from exc


class IpPool(IpPoolIn):
    id: str


@router.get("/pools")
def list_pools(provider: Provider = "aws") -> list[IpPool]:
    return [IpPool(**p) for p in ipam_pools.list_pools(provider)]


@settings_router.put("/pools/{pool_id}")
def put_pool(pool_id: PoolId, body: IpPoolIn, provider: Provider = "aws") -> IpPool:
    others = [p for p in ipam_pools.list_pools(provider) if p["id"] != pool_id]
    if any(p["cidr"] == body.cidr for p in others):
        raise HTTPException(status_code=409, detail=f"A pool for {body.cidr} already exists")
    if any(p["name"].lower() == body.name.lower() for p in others):
        raise HTTPException(status_code=409, detail=f"A pool named '{body.name}' already exists")
    pool = IpPool(id=pool_id, **body.model_dump())
    try:
        ipam_pools.upsert_pool(provider, pool.model_dump())
    except IdTaken as exc:
        raise id_taken(exc) from None
    return pool


@settings_router.delete("/pools/{pool_id}", status_code=204)
def delete_pool(pool_id: PoolId, provider: Provider = "aws") -> Response:
    if not ipam_pools.delete_pool(provider, pool_id):
        raise HTTPException(status_code=404, detail=f"Pool {pool_id} not found")
    return Response(status_code=204)


# ---- Reservations -----------------------------------------------------------

Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
RefId = Annotated[str, StringConstraints(strip_whitespace=True, max_length=128)]
Purpose = Literal["account", "vpc", "vpc-extend", "subnet"]


class ReservationIn(BaseModel):
    cidr: str
    purpose: Purpose
    accountId: RefId = ""
    vpcId: RefId = ""
    note: Note = ""

    @field_validator("cidr")
    @classmethod
    def _ipv4_network(cls, value: str) -> str:
        try:
            net = ipaddress.ip_network(value.strip(), strict=False)
        except ValueError as exc:
            raise ValueError("cidr must be an IPv4 network such as 10.0.0.0/24") from exc
        if net.version != 4:
            raise ValueError("cidr must be an IPv4 network such as 10.0.0.0/24")
        return str(net)


class Reservation(ReservationIn):
    id: str
    createdAt: int


@router.get("/reservations")
def list_reservations(provider: Provider = "aws") -> list[Reservation]:
    return [Reservation(**r) for r in ipam_reservations.list_reservations(provider)]


@settings_router.put("/reservations/{res_id}")
def put_reservation(res_id: PoolId, body: ReservationIn, provider: Provider = "aws") -> Reservation:
    existing = ipam_reservations.list_reservations(provider)
    mine = next((r for r in existing if r["id"] == res_id), None)
    others = [(ipaddress.ip_network(r["cidr"]), False) for r in existing if r["id"] != res_id]
    if ipam_reservations.overlapping(body.cidr, others):
        raise HTTPException(status_code=409, detail=f"{body.cidr} overlaps another reservation")
    if ipam_reservations.overlapping(body.cidr, ipam_reservations.in_use_networks(provider), body.purpose):
        raise HTTPException(status_code=409, detail=f"{body.cidr} is already in use")
    res = Reservation(
        id=res_id,
        createdAt=mine["createdAt"] if mine else ipam_reservations.now_ms(),
        **body.model_dump(),
    )
    try:
        ipam_reservations.upsert_reservation(provider, res.model_dump())
    except IdTaken as exc:
        raise id_taken(exc) from None
    return res


@settings_router.delete("/reservations/{res_id}", status_code=204)
def delete_reservation(res_id: PoolId, provider: Provider = "aws") -> Response:
    if not ipam_reservations.delete_reservation(provider, res_id):
        raise HTTPException(status_code=404, detail=f"Reservation {res_id} not found")
    return Response(status_code=204)
