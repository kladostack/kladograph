"""User-defined account filters (categories of named account sets).

Reads are public: every viewer needs the list for the Filter pane. Writes live
under ``/settings``, the one prefix an access layer (a reverse proxy, for
example) has to protect to decide who may change settings.
"""
from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Response
from pydantic import AfterValidator, BaseModel, Field, StringConstraints, field_validator

from api.params import Provider, id_taken, require_settings_writes
from common import account_filters
from common.settings_ids import IdTaken

router = APIRouter(prefix="/filters", tags=["filters"])
settings_router = APIRouter(
    prefix="/settings", tags=["settings"], dependencies=[Depends(require_settings_writes)]
)

# Runs of spaces become one, so a stored name is what the uniqueness rule
# (`account_filters.name_key`) compares.
Name = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=64),
    AfterValidator(lambda s: " ".join(s.split())),
]
Id = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
# Tag colours are palette keys, never free CSS: the frontend maps each key to
# its own theme tokens.
# The frontend derives a tag of this name in every category in use: the
# accounts with no tag there. A real tag must not take the name.
RESERVED_TAG = "untagged"
TagColor = Literal["slate", "red", "orange", "amber", "green", "teal", "blue", "violet", "pink"]


class FilterValue(BaseModel):
    id: Id
    name: Name
    color: TagColor | None = None
    accountIds: list[Id] = Field(default_factory=list)

    @field_validator("accountIds")
    @classmethod
    def _dedupe(cls, ids: list[str]) -> list[str]:
        return sorted(set(ids))


class FilterCategoryIn(BaseModel):
    name: Name
    values: list[FilterValue] = Field(default_factory=list, max_length=50)
    # Accounts already known to the category; None until it has a baseline.
    knownAccountIds: list[Id] | None = Field(default=None, max_length=10000)

    @field_validator("knownAccountIds")
    @classmethod
    def _dedupe_known(cls, ids: list[str] | None) -> list[str] | None:
        return None if ids is None else sorted(set(ids))

    @field_validator("values")
    @classmethod
    def _unique_values(cls, values: list[FilterValue]) -> list[FilterValue]:
        names = [account_filters.name_key(v.name) for v in values]
        if account_filters.name_key(RESERVED_TAG) in names:
            raise ValueError("'Untagged' is reserved: every category in use shows it")
        if len(names) != len(set(names)):
            raise ValueError("value names must be unique within a category")
        ids = [v.id for v in values]
        if len(ids) != len(set(ids)):
            raise ValueError("value ids must be unique within a category")
        return values


class FilterCategory(FilterCategoryIn):
    id: Id
    # Read-only: the Environment category every provider has.
    isDefault: bool = False


@router.get("")
def list_filters(provider: Provider = "aws") -> list[FilterCategory]:
    account_filters.ensure_default(provider)
    return [FilterCategory(**c) for c in account_filters.list_categories(provider)]


@settings_router.put("/filters/{category_id}")
def put_filter(
    category_id: Annotated[str, Path(min_length=1, max_length=128)],
    body: FilterCategoryIn,
    provider: Provider = "aws",
) -> FilterCategory:
    account_filters.ensure_schema()
    with account_filters.write_lock:
        existing = account_filters.list_categories(provider)
        taken = {account_filters.name_key(c["name"]) for c in existing if c["id"] != category_id}
        if account_filters.name_key(body.name) in taken:
            raise _taken(body.name)
        current = next((c for c in existing if c["id"] == category_id), None)
        is_default = bool(current and current["isDefault"])
        if is_default and body.name != current["name"]:
            raise HTTPException(status_code=409, detail="The default category cannot be renamed")
        category = FilterCategory(id=category_id, isDefault=is_default, **body.model_dump())
        try:
            account_filters.upsert_category(provider, category.model_dump(exclude={"isDefault"}))
        except account_filters.DuplicateName:
            # Another API process saved the same name first.
            raise _taken(body.name) from None
        except IdTaken as exc:
            raise id_taken(exc) from None
    return category


def _taken(name: str) -> HTTPException:
    return HTTPException(status_code=409, detail=f"A category named '{name}' already exists")


@settings_router.delete("/filters/{category_id}", status_code=204)
def delete_filter(
    category_id: Annotated[str, Path(min_length=1, max_length=128)],
    provider: Provider = "aws",
) -> Response:
    current = next((c for c in account_filters.list_categories(provider) if c["id"] == category_id), None)
    if current and current["isDefault"]:
        raise HTTPException(status_code=409, detail="The default category cannot be deleted")
    if not account_filters.delete_category(provider, category_id):
        raise HTTPException(status_code=404, detail=f"Category {category_id} not found")
    return Response(status_code=204)


class SettingsAccess(BaseModel):
    write: bool


@settings_router.get("/access")
def settings_access() -> SettingsAccess:
    """A probe under the protected prefix. A viewer the access layer turns
    away gets its 401/403 here, and the settings page opens read-only."""
    return SettingsAccess(write=True)
