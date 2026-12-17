// Links from the app to the project's pages. One place, so a new home for the
// repository is one change.
const REPO = "https://github.com/kladostack/kladograph";

const page = (path: string) => `${REPO}/blob/main/${path}`;

export const REPO_URL = REPO;
export const RELEASES_URL = `${REPO}/releases`;
export const RELEASE_NOTES_URL = page("doc/releases/README.md");
export const TROUBLESHOOTING_URL = page("doc/operator-manual/troubleshooting.md");
export const LICENSE_URL = page("LICENSE");
// Sections 7 and 8: no warranty, and no liability for the use of the software.
export const DISCLAIMER_URL = `${LICENSE_URL}#L144-L164`;
export const NOTICE_URL = page("NOTICE");

export interface DocLink {
  name: string;
  text: string;
  url: string;
}

export interface DocSection {
  title: string;
  links: DocLink[];
}

// The documentation window, in reading order.
export const DOC_SECTIONS: DocSection[] = [
  {
    title: "Use the map",
    links: [
      { name: "User guide", text: "The screen, search, filters, and settings.", url: page("doc/user-guide/README.md") },
      { name: "Dynamic map", text: "Every account and transit gateway, and the path of each object.", url: page("doc/user-guide/dynamic-map.md") },
      { name: "Account view", text: "One account from its gateways to its subnets, its traffic, and the ingress map.", url: page("doc/user-guide/account-view.md") },
      { name: "Account tree", text: "One account at a time, as regions, VPCs, and subnets.", url: page("doc/user-guide/account-tree.md") },
      { name: "IPAM", text: "Used and free address ranges, overlaps, and suggestions.", url: page("doc/user-guide/ipam.md") },
    ],
  },
  {
    title: "Install and operate",
    links: [
      { name: "Troubleshooting", text: "What each error, warning, and info means, and how to fix it.", url: TROUBLESHOOTING_URL },
      { name: "Install", text: "Quick starts for Helm and Docker Compose.", url: page("doc/install/README.md") },
      { name: "AWS access", text: "Profiles, sign-in, and the read-only IAM roles.", url: page("doc/install/aws-access.md") },
      { name: "Configuration", text: "The account list and every setting.", url: page("doc/operator-manual/configuration.md") },
      { name: "Security", text: "What is stored, what never is, and who can change settings.", url: page("doc/operator-manual/security.md") },
    ],
  },
  {
    title: "Reference",
    links: [
      { name: "Architecture", text: "The parts of the service and how a collection runs.", url: page("doc/architecture.md") },
      { name: "API", text: "Endpoints and the JSON they return.", url: page("doc/reference/api.md") },
      { name: "Release notes", text: "What each release changed.", url: RELEASE_NOTES_URL },
    ],
  },
];
