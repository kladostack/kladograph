# Network ACLs and Security Groups

AWS filters the traffic of a Subnet in two places. A Network ACL filters what
enters and leaves the whole Subnet. A Security Group filters what reaches and
leaves one resource. The map shows both for the open VPC, with their rules in
plain order. It only reads them, so you cannot change a rule here.

## Turn it on

Kladograph does not collect Network ACLs and Security Groups by default. Until
someone turns them on, nothing on this page shows on the map. The person who runs
your install adds a small read-only policy and changes one setting, as described
in [AWS access](../install/aws-access.md#network-acls-and-security-groups).

## Find them on the map

1. Open an account in the [account view](account-view.md).
2. Open a VPC with the toggle under it.
3. Click a Subnet.

Two icons show right of the VPC. The shield stands for the Security Groups used in
that Subnet, and the checklist for its Network ACL. Hover an icon to see its
name or number. While you hover the Network ACL, every Subnet that uses it is
marked in green.

![A selected Subnet with both icons. The pointer is on the Network ACL, so its three Subnets are marked in green](images/security-objects.png)

Click the VPC itself to get the shield for all Security Groups of that VPC. For a
selected Subnet, the **Resource Detail** window has links to the same two
windows.

## Read a Network ACL

Click the checklist. The left side names the Network ACL and lists the Subnets
that use it. The right side has its rules, **Ingress** for traffic into the Subnet
and **Egress** for traffic out of it.

![The rules of the Network ACL core-prod-app-platform-acl](images/network-acl.png)

AWS reads the rules from the top, and the first match decides. In the picture, **Ingress** rule
310 denies `TCP 23` from anywhere. Rule 380 allows `TCP 2049` from `10.37.0.0/19`,
the range of the VPC. The last rule, marked with a star, denies everything else.

A Network ACL does not remember a connection. The replies need a rule of their
own in the other direction. In the picture, **Egress** rule 320 lets
the Subnet open HTTPS connections, and **Ingress** rule 410 for `TCP 1024-65535` lets
the replies back in.

## Read a Security Group

Click the shield. The list on the left holds the groups, the most used first. The
picked group is in the middle.

![The Security Group core-prod-app-platform-gateway between its ingress and its egress](images/security-groups.png)

| Part | What it shows |
|---|---|
| **Ingress** | What the group's inbound rules let in, with the traffic |
| **Security group** | The group, with its id, its description, and what uses it |
| **Egress** | What the group may reach. Another group is listed only when its own inbound rules accept this one |
| **Inbound** and **Outbound** | The rules themselves, with their descriptions |

Hover a box to see its rules marked in the table, or hover a rule to see its
boxes.

A Security Group remembers a connection, so the replies are always allowed. That
is why a group with no outbound rules can still answer.

### Notes on a box

| Note | Meaning |
|---|---|
| Blocked by that group's own egress | This group lets the other one in, but the other group's outbound rules do not let it out to here. The traffic does not pass |
| Contains `0.0.0.0/0`, so it is open to the internet | The rule names a prefix list, and that list holds every address |
| First 1,000 of a larger number | The prefix list is longer than the map stores |

In the picture, `core-prod-app-platform-gateway` accepts
`core-prod-app-platform-baseline` on `TCP 8500`. The baseline group has no outbound rule
for it, so the box says that it is blocked.

### What uses a group

**Show resources** lists every resource with the group, by kind and name, such as
Load Balancers, EC2 instances, and Lambda functions. **Show subnets** lists the
Subnets they are in. One of the two lists is open at a time.

![The Security Group core-prod-app-shared-services with its list of resources open](images/security-group-resources.png)

In the picture, 46 resources use `core-prod-app-shared-services`. The list starts with
two DMS interfaces, and the EC2 instances follow.

AWS does not name the resource behind every network interface. A resource that AWS
does not name is shown by its interface id, such as `eni-0123456789abcdef0`. RDS
databases are the most common case. To find out more, look that id up in the
EC2 console under Network Interfaces.

Lambda functions with the same Subnet and Security Groups can share one network
interface. The list then shows one function name, although others may use the
group too.

A group that no network interface uses is marked **unused**.

### Follow a rule to another group

A box with an arrow is another group. Click it to go there, and use the
**Back** and **Forward** arrows to move between the two. You can go one step from
the group you picked. To go further, pick the next group in the list.

Escape also goes back. Press it once more to close the window.

## Examples

### Find every group that lets an address in

Someone asks which groups of a VPC mention the address `172.18.0.10`.

1. Click the VPC, then the shield.
2. Type `172.18.0.10` in **Search name or IP**.

The list keeps the groups with a rule for a range that holds that address, such as
`172.18.0.0/24`. It also looks inside prefix lists. Rules for every address,
`0.0.0.0/0`, do not count, because then almost every group would match. The search
looks at inbound and outbound rules.

### Find what is open to the internet

1. Click the VPC, then the shield.
2. Click **Open to internet**.

The list keeps the groups with an inbound rule for every address. A globe marks
them in the full list too. Whether the internet can really reach a resource also
depends on its Subnet, its Network ACL, and its public address.

### Clean up unused groups

1. Click the VPC, then the shield.
2. Click **Unused**.

These groups have no network interface in any collected Subnet. Before you delete
one in AWS, check that no other group names it in a rule.

## When something is missing

| What you see | Why |
|---|---|
| No icons beside the VPC | The install does not collect them, no Subnet or VPC is selected, or the selected one has none |
| The security groups could not be loaded | The map lost its connection for a moment. Click **Try again** |
| **Missing permission** under **Notices** | AWS refused an action. See [Troubleshooting](../operator-manual/troubleshooting.md#warnings) |
| A group with the note that its account is not collected | The rule names a group of an account that is not in the account list |
