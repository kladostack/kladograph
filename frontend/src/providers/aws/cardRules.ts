// Account-card chrome rules for the global view (the overview board). Data
// only: the layout, the board layer and the hover handlers read these, so a
// change to which tier gets which chrome is a value change here.
//
//   tallHead   an open card's title strip is taller (layout `launchHeadExtra`)
//              and its title and toggle sit centred on it
//   launch     an open card carries the launch tab on its right edge
//   headHover  the title strip takes the toggle's light tint under the
//              pointer, and the pointer becomes a hand
//   toggle     the expand / collapse button: "double" chevrons, or none
//              (ingress cards are always open and have no toggle)

import type { TierId } from "./litRules";
import { TIER_BY_TITLE } from "./litRules";

export type CardHeadRule = {
  tallHead: boolean;
  launch: boolean;
  headHover: boolean;
  toggle: "double" | "none";
};

const CORE: CardHeadRule = { tallHead: true, launch: false, headHover: true, toggle: "double" };
const CORE_LAUNCH: CardHeadRule = { ...CORE, launch: true };
const INGRESS: CardHeadRule = { tallHead: false, launch: false, headHover: false, toggle: "none" };

export const GlobalViewCardHeadRule: Record<TierId, CardHeadRule> = {
  CustomerGateway: CORE,
  VpnGateway: CORE,
  DirectConnectGateway: CORE,
  DirectConnect: CORE,
  MasterTGW: CORE_LAUNCH,
  SharedTGW: CORE_LAUNCH,
  VpcOnly: CORE_LAUNCH,
  LoadBalancer: INGRESS,
  ApiGateway: INGRESS,
  WafRegional: INGRESS,
  CloudFront: INGRESS,
  WafGlobal: INGRESS,
  Shield: INGRESS,
};

const NO_HEAD_RULE: CardHeadRule = INGRESS;

// The head rule of a tier, by its title on the board.
export function cardHeadRule(tierTitle: string): CardHeadRule {
  const tier = TIER_BY_TITLE[tierTitle];
  return tier ? GlobalViewCardHeadRule[tier] : NO_HEAD_RULE;
}
