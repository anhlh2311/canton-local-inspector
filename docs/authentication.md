# Authentication and User Management

Canton Local Inspector uses Google OAuth for user authentication and an invite-only access model with role-based permissions.

## Overview

```mermaid
flowchart TD
    USER["User visits site"] --> CHECK{"Vercel deployment?"}
    CHECK -->|No - local dev| MOCK["Auto-authenticated<br/>as mock admin"]
    CHECK -->|Yes| SESSION{"Session cookie<br/>exists?"}
    SESSION -->|No| LOGIN["Redirect to /login"]
    SESSION -->|Yes| VERIFY["Verify JWT cookie<br/>(GET /api/auth/session)"]
    VERIFY -->|Valid + role assigned| DASHBOARD["Access granted<br/>Role-based UI"]
    VERIFY -->|Valid + denied flag| DENIED["/access-denied page"]
    VERIFY -->|Invalid/expired| LOGIN
    LOGIN -->|Click 'Sign in with Google'| GOOGLE["Google OAuth<br/>consent screen"]
    GOOGLE -->|Authorize| CALLBACK["/api/auth/google-callback"]
    CALLBACK --> LOOKUP{"User authorized?"}
    LOOKUP -->|ADMIN_EMAIL match| CREATE_ADMIN["Create admin user<br/>in Redis"]
    LOOKUP -->|Invite exists| CREATE_INVITED["Create user with<br/>invited role, delete invite"]
    LOOKUP -->|Neither| DENIED_COOKIE["Set denied cookie<br/>Redirect to /access-denied"]
    CREATE_ADMIN --> SET_COOKIE["Set JWT session cookie<br/>(24h, HttpOnly, Secure)"]
    CREATE_INVITED --> SET_COOKIE
    SET_COOKIE --> DASHBOARD
```

## Access Model

**Invite-only**: Only users explicitly invited by an admin (or matching the `ADMIN_EMAIL` env var) can access the application. All others see an "Access Denied" page after Google sign-in.

## Roles

| Role | Browse Pages | Modify Settings | Trigger Indexing | Manage Users |
| ---- | ------------ | --------------- | ---------------- | ------------ |
| Admin | Yes | Yes | Yes | Yes |
| Editor | Yes | Yes | Yes | No |
| Viewer | Yes | No | No | No |

## Authentication Flow

### Google OAuth

```mermaid
sequenceDiagram
    actor User
    participant Browser
    participant Login as /api/auth/google-login
    participant Google
    participant Callback as /api/auth/google-callback
    participant Redis as Upstash Redis

    User->>Browser: Visit protected page
    Browser->>Browser: No session cookie
    Browser->>Browser: Redirect to /login
    User->>Browser: Click "Sign in with Google"
    Browser->>Login: GET /api/auth/google-login
    Login->>Google: Redirect to OAuth consent
    User->>Google: Authorize app
    Google->>Callback: GET /api/auth/google-callback?code=...
    Callback->>Google: Exchange code for tokens
    Google-->>Callback: access_token
    Callback->>Google: GET /oauth2/v3/userinfo
    Google-->>Callback: {sub, email, name, picture}

    alt Email matches ADMIN_EMAIL
        Callback->>Redis: SET canton:users:{sub}
        Callback->>Redis: SET canton:users:by-email:{email}
        Callback->>Redis: SADD canton:users:list
        Callback->>Browser: Set JWT cookie (role=admin)
        Browser->>Browser: Redirect to /
    else Invite exists
        Callback->>Redis: GET canton:invites:{email}
        Redis-->>Callback: {role, invitedBy}
        Callback->>Redis: DEL canton:invites:{email}
        Callback->>Redis: Create user with invited role
        Callback->>Browser: Set JWT cookie (role from invite)
        Browser->>Browser: Redirect to /
    else No invite
        Callback->>Browser: Set JWT cookie (denied=true)
        Browser->>Browser: Redirect to /access-denied
    end
```

### Session Management

- **JWT cookie**: `canton-session`, signed with `AUTH_SECRET` via HS256 (jose library)
- **HttpOnly + Secure + SameSite=Lax**: Cannot be read by JavaScript, HTTPS only
- **24-hour expiry**: User re-authenticates daily
- **Role refresh**: `GET /api/auth/session` reads the JWT and refreshes the role from Redis when that user record is present, so an admin role change shows up on the next poll. When the Redis user is gone, the route returns 200 `{ user: null }`. When Redis throws, the route can keep the role from the JWT.
- **Polling**: Client polls `/api/auth/session` every 5 minutes to detect role changes or session expiry

### Local Development Bypass

When `VITE_DEPLOY_ENV !== 'vercel'`:

- `AuthProvider` returns a mock admin user immediately
- No session fetch, no Google OAuth credentials needed
- All pages accessible, all features enabled
- `ProtectedRoute` always renders children

## User Management

### Admin Panel (`/admin/users`)

Accessible only to users with the `admin` role. Provides:

**Invite New User:**

- Enter email + select role (viewer or editor)
- Creates `canton:invites:{email}` in Redis
- Sends invitation email via Resend (if `RESEND_API_KEY` is configured)
- Email includes a link to the login page and the invited role
- Best-effort: email failure does not block invite creation
- User activates by signing in with Google (invite is consumed on first login)

**Active Users List:**

- Shows all registered users with avatar, name, email, role, last login
- Admin can change any user's role via dropdown
- Admin can revoke access (deletes user from Redis)
- Admin cannot demote or remove themselves

**Pending Invites:**

- Shows unaccepted invitations
- Admin can revoke pending invites

### Admin API Endpoints

All endpoints verify the caller is an admin by checking the JWT session cookie.

| Method | Path | Purpose |
| ------ | ---- | ------- |
| GET | `/api/admin/users` | List all registered users |
| PATCH | `/api/admin/users` | Change user role `{userId, role}` |
| DELETE | `/api/admin/users` | Revoke user access `{userId}` |
| GET | `/api/admin/invites` | List pending invites |
| POST | `/api/admin/invites` | Create invite `{email, role}` |
| DELETE | `/api/admin/invites` | Revoke invite `{email}` |

## Redis Schema

All user data is stored in Upstash Redis alongside existing Canton data:

```text
canton:users:{googleId}           JSON {email, name, image, role, createdAt, lastLoginAt}
canton:users:by-email:{email}     String (googleId lookup index)
canton:users:list                 Set of googleIds (for listing all users)
canton:invites:{email}            JSON {role, invitedBy, createdAt}
canton:invites:list               Set of emails (for listing pending invites)
```

## Environment Variables

| Variable | Required | Description |
| -------- | -------- | ----------- |
| `GOOGLE_CLIENT_ID` | Yes (Vercel) | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Yes (Vercel) | Google OAuth client secret |
| `AUTH_SECRET` | Yes (Vercel) | Secret for signing JWT session cookies |
| `ADMIN_EMAIL` | Yes (first deploy) | Email of the initial admin user |
| `RESEND_API_KEY` | No (optional) | Resend API key for sending invite emails |
| `RESEND_FROM_EMAIL` | No (optional) | Sender address for invite emails |

### Google OAuth Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
2. Create OAuth 2.0 Client ID (Web application)
3. Add authorized redirect URI: `https://your-domain.com/api/auth/google-callback`
4. Copy Client ID and Client Secret to Vercel env vars

## Canton Node Credential Ownership

Canton nodes require OAuth2 credentials to query the JSON API. The credential storage model differs by role to balance security and trust:

```mermaid
flowchart LR
    subgraph Admin["Admin-Owned Nodes"]
        A_SECRET["Client Secret"] -->|Stored in| REDIS["Upstash Redis<br/>(server-side)"]
        REDIS -->|Used by| SERVER_FN["/api/auth/token<br/>(serverless function)"]
        SERVER_FN -->|Exchanges for| A_TOKEN["Access Token"]
    end

    subgraph Editor["Editor-Owned Nodes"]
        E_SECRET["Client Secret"] -->|Stored in| LOCAL["Browser localStorage<br/>(client-side only)"]
        LOCAL -->|Browser exchanges directly| OAUTH["OAuth Provider<br/>(Keycloak, Auth0)"]
        OAUTH -->|Returns| E_TOKEN["Access Token"]
    end

    A_TOKEN -->|Proxied via /api/proxy| CANTON["Canton Node"]
    E_TOKEN -->|Proxied via /api/proxy| CANTON
```

| Aspect | Admin nodes | Editor nodes |
| ------ | ----------- | ------------ |
| Secret storage | Upstash Redis (server) | Browser localStorage |
| Token exchange | Server-side (`/api/auth/token`) | Browser-direct to OAuth provider |
| Secret visibility to backend | Yes (server has it) | No (never sent to backend) |
| Shared across users | Yes | No (per-browser) |
| Survives browser clear | Yes | No |

### Why two models?

The Canton OAuth2 client secret is a **master key** — it can authorize any ledger operation including fund transfers. Editors should not need to trust the backend operator with their validator's credentials. By exchanging tokens directly with the OAuth provider from the browser, the client secret never touches our server.

### CORS Fallback

If the OAuth provider blocks browser-direct requests (CORS), the system falls back to proxying the token exchange through the server — with a console warning. Editors should ensure their OAuth provider allows browser CORS (Auth0 and Keycloak both support this).

### Security Recommendation

Editors should create a **separate read-only OAuth client** for the inspector, not reuse their validator's admin credentials. This limits the blast radius if the access token (which does pass through the proxy) is compromised.

## Security Considerations

- **No client-side secrets for Google auth**: Google OAuth client secret is server-side only
- **Canton secrets separated by role**: Admin secrets in Redis, editor secrets in browser only
- **HttpOnly cookies**: Session token cannot be stolen via XSS
- **Role verification**: The token, proxy, nodes, credentials, admin, and template handlers load the user from Redis on each call. A deleted user receives 401. A demoted admin receives 403 on admin routes. Those handlers return 503 when Redis is missing or throws. `GET /api/auth/session` returns 200 `{ user: null }` when the Redis user is gone, and if Redis throws it can keep the role from the JWT. The React app still polls `/api/auth/session` every 5 minutes for what the UI shows.
- **Invite consumption**: Invites are deleted from Redis on first use (one-time activation)
- **Admin self-protection**: Admin cannot demote or remove themselves
- **CSRF protection**: SameSite=Lax cookie attribute prevents cross-site request forgery
- **Authenticated API endpoints**: Canton token exchange, proxy, and credentials endpoints require a valid session cookie when `AUTH_SECRET` is set
- **Proxy write denial**: `/api/proxy` rejects Ledger API writes (`POST /v2/commands`, interactive submission, party allocation, user creation, package upload) and Validator API calls other than `GET /api/validator/v0/scan-proxy/*`. `POST /v2/state/active-contracts`, `POST /v2/events/events-by-contract-id`, and a user-rights POST that grants only `CanReadAsAnyParty` stay allowed. Prefixes such as `/mpch/api/json-api` are included.
- **Proxy hosts**: `/api/proxy` forwards only to `CANTON_ALLOWED_TARGETS`, `CANTON_JSON_API_URL`, `CANTON_VALIDATOR_API_URL`, origins saved on server-stored nodes, `lighthouse.xyz`, and `lighthouse.devnet.cantonloop.com`
- **Read-only node credential**: the proxy denial is not a substitute for a Canton user that lacks `CanActAs`, `ParticipantAdmin`, and party-allocation rights. Operators should still give the inspector its own read-only OAuth client
- **Admin-only credentials endpoint**: Only admins can store/modify server-side Canton node credentials
