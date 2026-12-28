// Node icons served as static SVG files from /public/icons, plus the color
// palette used for container borders and the legend (see public/icons/README).

// Icons drawn for this project (public/icons/drawn): a glyph on a transparent
// ground, like the generic ones. They take over wherever one exists.
export const DRAWN_ICONS = {
  TransitGateway: "/icons/drawn/transit-gateway.svg",
  Vpc: "/icons/drawn/vpc.svg",
  InternetGateway: "/icons/drawn/internet-gateway.svg",
  NatGateway: "/icons/drawn/nat-gateway.svg",
  // The detailed view turns these two a quarter clockwise: Cytoscape cannot
  // rotate a background image, so each is its own file.
  InternetGatewayDetail: "/icons/drawn/internet-gateway-r90.svg",
  NatGatewayDetail: "/icons/drawn/nat-gateway-r90.svg",
  LoadBalancer: "/icons/drawn/elb.svg",
  ApiGateway: "/icons/drawn/api-gateway.svg",
  CloudFront: "/icons/drawn/cloudfront.svg",
  WafWebAcl: "/icons/drawn/waf.svg",
  ShieldTier: "/icons/drawn/shield.svg",
  TgwRouteTable: "/icons/drawn/route-table.svg",
  // The legend's copies. The map and the windows draw them in the theme's colours.
  SecurityGroup: "/icons/drawn/security-group.svg",
  NetworkAcl: "/icons/drawn/network-acl.svg",
} as const;

// Leaf / backbone node icons (containers Region/VPC/AZ are drawn as boxes).
const ICON_PATHS: Record<string, string> = {
  TransitGateway: DRAWN_ICONS.TransitGateway,
  InternetGateway: DRAWN_ICONS.InternetGateway,
  NatGateway: DRAWN_ICONS.NatGateway,
  VpnConnection: "/icons/vpn.svg",
  VpnGateway: "/icons/vgw.svg",
  CustomerGateway: "/icons/cgw.svg",
  TgwRouteTable: DRAWN_ICONS.TgwRouteTable,
};

const COLORS: Record<string, string> = {
  Region: "#232F3E",
  Vpc: "#7017E6",
  AvailabilityZone: "#147EBA",
  Subnet: "#2E7D32",
  TransitGateway: "#7017E6",
  InternetGateway: "#7017E6",
  NatGateway: "#7017E6",
  VpnConnection: "#C7137A",
  VpnGateway: "#7017E6",
  CustomerGateway: "#37444F",
  TgwRouteTable: "#7017E6",
  LoadBalancer: "#7C3AED",
  ApiGateway: "#E7157B",
  CloudFront: "#0369A1",
  WafWebAcl: "#BE123C",
  ShieldTier: "#047857",
};

export const SUBNET_PUBLIC_COLOR = "#2E7D32";
export const SUBNET_PRIVATE_COLOR = "#1E5FBF";

export function getIconPath(label: string): string | undefined {
  return ICON_PATHS[label];
}

// Account view objects: the tier glyph drawn inside each row, on its left.
const ACCOUNT_VIEW_ICONS: Record<string, string> = {
  TransitGateway: DRAWN_ICONS.TransitGateway,
  TgwRouteTable: DRAWN_ICONS.TgwRouteTable,
  VpnGateway: "/icons/tier/vgw.svg",
  CustomerGateway: "/icons/tier/cgw.svg",
  DirectConnectGateway: "/icons/tier/dx.svg",
  DirectConnect: "/icons/tier/dx.svg",
  LoadBalancer: DRAWN_ICONS.LoadBalancer,
  ApiGateway: DRAWN_ICONS.ApiGateway,
  CloudFront: DRAWN_ICONS.CloudFront,
  WafWebAcl: DRAWN_ICONS.WafWebAcl,
  ShieldTier: DRAWN_ICONS.ShieldTier,
};

export function getAccountViewIcon(label: string): string | undefined {
  return ACCOUNT_VIEW_ICONS[label];
}

export function getColor(label: string): string {
  return COLORS[label] ?? "#546E7A";
}

