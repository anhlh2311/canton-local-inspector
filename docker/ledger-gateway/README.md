# Jump-host gateway (ledger, validator, Keycloak)

HTTPS reverse proxy for VPN-only Canton JSON Ledger API, validator API, and the OAuth token URL. Run this on a machine already allowlisted by those services. Local inspector (`yarn dev` / Docker) and Vercel both call the public hostnames; the VPN services never see Vercel or laptop IPs.

```
Browser
  → inspector (Vite / Express / Vercel)
    → https://inspector-ledger.madeintoilet.com[/kairo]      → LEDGER_UPSTREAM or KAIRO_LEDGER_UPSTREAM
    → https://inspector-validator.madeintoilet.com[/kairo]   → VALIDATOR_UPSTREAM or KAIRO_VALIDATOR_UPSTREAM
    → https://inspector-auth.madeintoilet.com[/kairo]/auth/… → AUTH_UPSTREAM or KAIRO_AUTH_UPSTREAM
```

Nginx Proxy Manager terminates TLS and forwards all three hosts to this Caddy container. Caddy requires `X-Ledger-Gateway-Secret`, then routes on `Host`. The inspector attaches that header only for hosts listed in `LEDGER_GATEWAY_HOSTS`. The browser never sees the secret.

The auth site only proxies `POST /auth/realms/*/protocol/openid-connect/token`. Keycloak still issues tokens with the original `iss` (set `Host` to the real Keycloak hostname). Canton audiences stay unchanged.

## Why a shared secret (not Vercel IPs)

Vercel function IPs are not stable unless you buy Static IPs. The gateway authenticates inspector proxies with a shared secret instead of an IP allowlist.

## Run on the whitelist host

The Canton JSON API, validator, and token URL must still be reachable from this machine (VPN / allowlist), same as the existing jump host.

### Existing Nginx Proxy Manager

```bash
cd docker/ledger-gateway
cp .env.example .env
# set LEDGER_GATEWAY_SECRET, public hostnames, and VPN upstreams
docker compose up -d
```

Compose joins NPM’s Docker network (`nginx-proxy_canton-network`) as `ledger-gateway`, so recreates keep the Proxy Hosts working. Override the name with `LEDGER_GATEWAY_NPM_NETWORK` if NPM uses a different network.

In NPM, add three Proxy Hosts (Let’s Encrypt, Force SSL, Websockets on), all forwarding to `http://ledger-gateway:8080`. Do not override Host.

### New server (no nginx yet)

Point DNS A records for the three public hostnames at this server, then create the edge network and NPM in the same compose project:

```bash
cd docker/ledger-gateway
cp .env.example .env
# set LEDGER_GATEWAY_SECRET, public hostnames, and VPN upstreams
docker compose -f docker-compose.yml -f docker-compose.standalone.yml up -d
```

That overlay **creates** `nginx-proxy_canton-network` and starts Nginx Proxy Manager on ports 80, 443, and 81. Do not use it on a host that already binds 80/443.

1. Open `http://<server-ip>:81`. First login is `admin@example.com` / `changeme` — change it immediately.
2. Add three Proxy Hosts, each forwarding to `http://ledger-gateway:8080` (Websockets on, Scheme http). Do not override Host.
3. On each host, request a Let’s Encrypt certificate and enable Force SSL.

| Domain | Forward to |
|---|---|
| `inspector-ledger.madeintoilet.com` | Caddy → `LEDGER_UPSTREAM` |
| `inspector-validator.madeintoilet.com` | Caddy → `VALIDATOR_UPSTREAM` |
| `inspector-auth.madeintoilet.com` | Caddy → `AUTH_UPSTREAM` (token path only) |

Restrict port 81 after setup. Caddy itself is only published on `127.0.0.1:8080` in standalone mode.

## Inspector env (local `.env.local` and Vercel)

```bash
LEDGER_GATEWAY_HOSTS=inspector-ledger.madeintoilet.com,inspector-validator.madeintoilet.com,inspector-auth.madeintoilet.com
LEDGER_GATEWAY_SECRET=<same secret as the gateway>
CANTON_ALLOWED_TARGETS=https://inspector-ledger.madeintoilet.com,https://inspector-validator.madeintoilet.com,https://inspector-auth.madeintoilet.com
```

Point the node at the gateway hostnames, not the VPN hostnames. Keep the original path on the token URL:

```json
{
  "id": "mainnet",
  "jsonApiUrl": "https://inspector-ledger.madeintoilet.com",
  "validatorApiUrl": "https://inspector-validator.madeintoilet.com"
}
```

```bash
CANTON_NODES_AUTH='{"mainnet":{"tokenUrl":"https://inspector-auth.madeintoilet.com/auth/realms/catalyst-canton/protocol/openid-connect/token","clientId":"...","clientSecret":"...","audience":"...","validatorAudience":"..."}}'
```

Audiences stay the real Canton/Keycloak values. Use server-side `CANTON_NODES_AUTH` (not browser-owned client secrets).

## Extra nodes on path prefixes

The same three public hostnames can front many VPN ledgers. Caddy strips the first path segment and proxies to that tenant. Unprefixed URLs still use `LEDGER_UPSTREAM` / `VALIDATOR_UPSTREAM` / `AUTH_UPSTREAM` (the current Angelhack node).

```bash
GATEWAY_TENANTS=kairo,sanctum,mcph
KAIRO_LEDGER_UPSTREAM=https://kairo-participant.example
KAIRO_LEDGER_UPSTREAM_HOST=kairo-participant.example
KAIRO_VALIDATOR_UPSTREAM=https://kairo-validator.example
KAIRO_VALIDATOR_UPSTREAM_HOST=kairo-validator.example
KAIRO_AUTH_UPSTREAM=https://kairo-keycloak.example
KAIRO_AUTH_UPSTREAM_HOST=kairo-keycloak.example
# SANCTUM_* and MCPH_* the same six variables
```

Inspector node (path is preserved on the proxy):

```json
{
  "jsonApiUrl": "https://inspector-ledger.madeintoilet.com/kairo",
  "validatorApiUrl": "https://inspector-validator.madeintoilet.com/kairo"
}
```

```bash
tokenUrl=https://inspector-auth.madeintoilet.com/kairo/auth/realms/catalyst-canton/protocol/openid-connect/token
```

`LEDGER_GATEWAY_HOSTS` stays the three hostnames. Do not add a fourth NPM site.

`*_UPSTREAM` may include a path such as `/api/json-api`. Caddy `reverse_proxy` cannot take a path; the generator uses scheme/host/port and rewrites that path onto the request. Set inspector `jsonApiUrl` to `https://inspector-ledger.madeintoilet.com/mcph` (tenant only), not `.../mcph/api/json-api`.

If NPM returns HTML `502 Bad Gateway` (OpenResty page), either Caddy is not listening (generator exited — `docker compose logs ledger-gateway`) or Caddy is not on `nginx-proxy_canton-network` so NPM cannot resolve `ledger-gateway`. Incomplete tenants are skipped; the unprefixed Angelhack routes should still start.

## Load All (WebSocket)

`streamActiveContractsWs` connects from the **browser** to `jsonApiUrl` as `wss://…`. Browsers cannot send `X-Ledger-Gateway-Secret`.

Caddy allows that hop **without** the secret only when all of these are true:

- Host is `LEDGER_GATEWAY_HOSTNAME` (`inspector-ledger.madeintoilet.com`)
- `Upgrade: websocket`
- `Sec-WebSocket-Protocol` contains `jwt.token.` (Canton JSON API auth)
- Path is `/v2/state/active-contracts` or `/{tenant}/v2/state/active-contracts`

HTTP ledger/validator/Keycloak calls still need the secret. Cron and the local indexer send the secret on Node `ws` clients as well.

NPM Proxy Hosts must have Websockets enabled (they already do if HTTP through the gateway works).

## Write denial

HTTP requests that present `X-Ledger-Gateway-Secret` are still limited by path:

- Ledger host: `GET` and `HEAD` under any path that contains `/v2/`, plus `POST` to `active-contracts`, `events-by-contract-id`, and `/v2/users/{id}/rights`. Prefixes such as `/mpch/api/json-api` are included. Other methods, including command submission and party allocation, return 403. Caddy cannot read the rights body, so a rights POST that grants `CanActAs` is still a Canton-side denial.
- Validator host: `GET` and `HEAD` under `/api/validator/v0/scan-proxy/`. Other validator calls return 403.
- Auth host: unchanged. Only the OAuth token `POST` is proxied.

The active-contract WebSocket upgrade remains outside this check. Regenerating this Caddyfile on the jump host is required before the 403s take effect.

## 502 from `/api/auth/token`

`{"error":"Token exchange failed"}` with an empty body means Vercel reached the gateway and Caddy accepted the secret, then **Caddy could not complete the hop to Keycloak**. A missing secret is `401 Unauthorized`, not 502.

On the jump host:

```bash
docker logs ledger-gateway-ledger-gateway-1 --tail 80
docker exec ledger-gateway-ledger-gateway-1 wget -S -O- \
  --header='Host: keycloak.catalyst.angelhack.com' \
  --post-data='grant_type=client_credentials&client_id=x&client_secret=y' \
  https://keycloak.catalyst.angelhack.com/auth/realms/catalyst-canton/protocol/openid-connect/token
```

- wget fails inside Caddy, but `curl` to Keycloak **on the host** works → attach the VPN network: `docker network connect wireguard_default ledger-gateway-ledger-gateway-1`
- wget returns `403 Forbidden` → the jump host (or Docker SNAT IP) is not on Keycloak’s allowlist
- wget returns Keycloak JSON (`invalid_client`, etc.) → routing is fine; fix client id/secret/audience in Redis
- `tls: either ServerName or InsecureSkipVerify must be specified` → do not use `{upstream_host}` in TLS config. `https://` on `*_UPSTREAM` sets SNI.
- `http2: invalid Host header` → `{upstream_host}` was empty (or included `:443`). Set `*_UPSTREAM_HOST` to the hostname only and reload Caddy.

## Do not

- Expose Caddy without TLS in front (NPM on 443)
- Put `LEDGER_GATEWAY_SECRET` in any `VITE_*` variable
- Allowlist Vercel IPs on the ledger, validator, or Keycloak — allowlist this gateway host only
- Proxy Keycloak admin; only the token path is enabled
