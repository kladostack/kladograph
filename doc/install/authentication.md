# Authentication

The map has no login of its own. Anyone who can reach it can view the map and
change its settings. How you protect it depends on where it runs.

The Helm chart keeps the settings read only while the map may be exposed and
oauth2-proxy is off. The chart counts the map as exposed when its ingress is
on, when `extraObjects` holds your own route, or when the map's Service is not
`ClusterIP`. If your ingress or mesh enforces login on its own, set
`api.settingsWrites: true` to allow changes.

| Install | Login |
|---|---|
| Docker Compose, or a cluster on your own machine | Not handled. The map listens on your machine only, so it needs none |
| A shared cluster, such as Amazon EKS | Put a login in front of the map, as described on this page |

On a shared cluster, the Helm chart can run the login for you. Both parts are
optional child charts, off by default:

- **Dex** is an OpenID Connect provider. It sits in front of your identity
  system, such as Keycloak, Okta, Microsoft Entra ID, or GitHub, and gives the
  map one standard login, whatever is behind it.
- **oauth2-proxy** sits in front of the map and the API. It sends users to the
  login, and passes only logged-in requests on to the map.

```text
browser ── ingress ── oauth2-proxy ── map ── /api ── API
                           │
                           └── Dex ── your identity system
```

## Choose what to enable

| You have | Enable | Notes |
|---|---|---|
| An identity system, and no OpenID Connect provider for the map | `dex.enabled` and `oauth2-proxy.enabled` | The rest of this page |
| A Dex or another OpenID Connect provider already running | `oauth2-proxy.enabled` only | Point oauth2-proxy at your provider. See [Use a provider you already run](#use-a-provider-you-already-run) |
| A mesh or ingress that already enforces login | Neither | Route your ingress or mesh to the map's Service as usual |

Everyone who logs in can view the map and change its settings. To limit who may
log in at all, see [Limit who can log in](#limit-who-can-log-in).

## Before you start

Your identity system needs a client for Dex. Create it on the identity
system's side, with this redirect URI:

```
https://dex.example.com/callback
```

Dex's own address, `https://dex.example.com` in these examples, must be
reachable by browsers and by oauth2-proxy. The examples expose it with the Dex
chart's ingress.

## 1. Create the secret

oauth2-proxy and Dex share one secret. It holds the OAuth client between them
and oauth2-proxy's cookie secret. Create it in the release namespace:

```bash
kubectl -n kladograph create secret generic kladograph-oauth2-proxy \
  --from-literal=client-id=kladograph \
  --from-literal=client-secret="$(openssl rand -hex 24)" \
  --from-literal=cookie-secret="$(openssl rand -hex 16)"
```

Store the secret of Dex's client in your identity system the same way, for
example as `dex-keycloak` with the key `client-secret`.

## 2. Write the values

These values turn the login on. Replace the hosts with yours.

```yaml
ingress:
  enabled: true
  className: nginx
  hosts:
    - host: kladograph.example.com
      paths:
        - path: /
          pathType: Prefix

dex:
  enabled: true
  config:
    issuer: https://dex.example.com
    staticClients:
      - id: kladograph
        name: kladograph
        secretEnv: OAUTH2_PROXY_CLIENT_SECRET
        redirectURIs:
          - https://kladograph.example.com/oauth2/callback
    connectors: []          # your identity system, see the examples below
  envVars:
    - name: OAUTH2_PROXY_CLIENT_SECRET
      valueFrom:
        secretKeyRef:
          name: kladograph-oauth2-proxy
          key: client-secret
  ingress:
    enabled: true
    className: nginx
    hosts:
      - host: dex.example.com
        paths:
          - path: /
            pathType: ImplementationSpecific

oauth2-proxy:
  enabled: true
  config:
    existingSecret: kladograph-oauth2-proxy
    configFile: |-
      provider = "oidc"
      oidc_issuer_url = "https://dex.example.com"
      redirect_url = "https://kladograph.example.com/oauth2/callback"
      upstreams = [ "http://kladograph:80" ]
      email_domains = [ "*" ]
      scope = "openid email profile groups"
      cookie_secure = true
      reverse_proxy = true
      skip_provider_button = true
```

With `oauth2-proxy.enabled`, the chart's ingress sends every request to
oauth2-proxy instead of the map. The upstream is the map's Service, named
`kladograph` on port 80 for a release named `kladograph`.

`dex.envVars` replaces the chart's default list. So when you add a variable for
a connector, keep `OAUTH2_PROXY_CLIENT_SECRET` in the list too.

## 3. Connect your identity system

Dex reads `$NAME` in its configuration from its environment, so a connector's
secret comes from `dex.envVars` and never sits in the values file. Each example
assumes the named identity system is already set up, with a client for Dex.
Only the Dex side is shown.

### Keycloak

Dex's OpenID Connect connector, with a Keycloak realm:

```yaml
dex:
  config:
    connectors:
      - type: oidc
        id: keycloak
        name: Keycloak
        config:
          issuer: https://keycloak.example.com/realms/example
          clientID: dex
          clientSecret: $KEYCLOAK_CLIENT_SECRET
          redirectURI: https://dex.example.com/callback
          scopes: [openid, profile, email, groups]
          insecureEnableGroups: true
  envVars:
    - name: OAUTH2_PROXY_CLIENT_SECRET
      valueFrom:
        secretKeyRef:
          name: kladograph-oauth2-proxy
          key: client-secret
    - name: KEYCLOAK_CLIENT_SECRET
      valueFrom:
        secretKeyRef:
          name: dex-keycloak
          key: client-secret
```

`insecureEnableGroups` passes Keycloak's groups on, so you can limit the login
to a group. Keycloak sends them only when the client has a group mapper.

### Okta

Okta is also an OpenID Connect provider, so the connector is the same type:

```yaml
dex:
  config:
    connectors:
      - type: oidc
        id: okta
        name: Okta
        config:
          issuer: https://example.okta.com
          clientID: $OKTA_CLIENT_ID
          clientSecret: $OKTA_CLIENT_SECRET
          redirectURI: https://dex.example.com/callback
          scopes: [openid, profile, email, groups]
          insecureEnableGroups: true
```

### Microsoft Entra ID

Dex's Microsoft connector:

```yaml
dex:
  config:
    connectors:
      - type: microsoft
        id: microsoft
        name: Microsoft
        config:
          tenant: 00000000-0000-0000-0000-000000000000
          clientID: $ENTRA_CLIENT_ID
          clientSecret: $ENTRA_CLIENT_SECRET
          redirectURI: https://dex.example.com/callback
```

### GitHub

Dex's GitHub connector, limited to one team of one organization:

```yaml
dex:
  config:
    connectors:
      - type: github
        id: github
        name: GitHub
        config:
          clientID: $GITHUB_CLIENT_ID
          clientSecret: $GITHUB_CLIENT_SECRET
          redirectURI: https://dex.example.com/callback
          orgs:
            - name: example-org
              teams: [network]
```

Dex has connectors for other systems too, such as LDAP, SAML, and GitLab. The
Dex documentation lists them.

## Limit who can log in

oauth2-proxy decides who may pass. Add one of these lines to
`oauth2-proxy.config.configFile`:

| Allow | Line |
|---|---|
| One email domain | `email_domains = [ "example.com" ]` instead of `[ "*" ]` |
| Members of a group | `allowed_groups = [ "network-team" ]` |

A group works when Dex receives groups from your identity system. In the
examples above, that is `insecureEnableGroups` with Keycloak or Okta, and the
team list with GitHub.

## Use a provider you already run

If your cluster already runs Dex, or you use another OpenID Connect provider
directly, leave `dex.enabled` off.

1. On your provider, register a client for the map, with the redirect URI
   `https://kladograph.example.com/oauth2/callback`. With Dex, that is one
   more entry in its `staticClients`.
2. Put that client's id and secret in the `kladograph-oauth2-proxy` secret.
3. Set `oidc_issuer_url` in `oauth2-proxy.config.configFile` to your
   provider's issuer.

## With Istio or your own route

When you route with Istio or another mesh through
[custom resources](helm/README.md#custom-resources), point the route at oauth2-proxy,
not at the map. The oauth2-proxy Service is `<release>-oauth2-proxy` on port
80. A route straight to the map's Service skips the login.

## Check it

Open `https://kladograph.example.com`. The browser goes to your identity
system's login, then back to the map. A request without the login cookie gets
a redirect to the login, the API included.
