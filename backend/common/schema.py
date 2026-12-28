"""Registry of node id keys for the writer and the API.

Each provider defines its labels, id keys, and relationship constants in its
own schema module. This module merges the id-key maps. ``MERGE`` queries and
uniqueness constraints use the merged map. Relationship constants stay in the
provider module that emits those edges.
"""
from __future__ import annotations

from collector.aws.schema import ADDRESS_CONTAINER_LABELS as _AWS_ADDRESS_CONTAINER_LABELS
from collector.aws.schema import ADDRESS_RANGE_PROPS as _AWS_ADDRESS_RANGE_PROPS
from collector.aws.schema import NODE_ID_KEYS as _AWS_NODE_ID_KEYS
from collector.aws.schema import ON_DEMAND_COUNTS as _AWS_ON_DEMAND_COUNTS
from collector.aws.schema import ON_DEMAND_LABELS as _AWS_ON_DEMAND_LABELS
from collector.aws.schema import PROVIDER as _AWS_PROVIDER

# Every `provider` value the API accepts. A later provider adds its own.
PROVIDERS: frozenset[str] = frozenset({_AWS_PROVIDER})

# Label -> unique id property. A later provider is merged in here. Labels must
# stay unique across providers; a repeated label would be one constraint.
NODE_ID_KEYS: dict[str, str] = {
    **_AWS_NODE_ID_KEYS,
}

# Label -> properties that hold an address range in use. IPAM reads these to
# drop reservations that a collected range now overlaps.
ADDRESS_RANGE_PROPS: dict[str, tuple[str, ...]] = {
    **_AWS_ADDRESS_RANGE_PROPS,
}

# Labels whose range holds subnets (a subnet reservation may sit inside one).
ADDRESS_CONTAINER_LABELS: frozenset[str] = frozenset(_AWS_ADDRESS_CONTAINER_LABELS)

# Labels the graph endpoints leave out. A provider's own endpoint serves them.
ON_DEMAND_LABELS: frozenset[str] = frozenset(_AWS_ON_DEMAND_LABELS)

# (label, relationship) -> property with the number of on-demand nodes behind it.
ON_DEMAND_COUNTS: dict[tuple[str, str], str] = {
    **_AWS_ON_DEMAND_COUNTS,
}
