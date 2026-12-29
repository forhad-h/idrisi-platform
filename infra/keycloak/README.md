# Keycloak: development sign-in (Plan 16)

`make up` starts Keycloak on http://localhost:8080 with the `idrisi` realm from
`realm-idrisi.json`. **Development only**: the users and their password are
public, and the admin console's login is `admin` / `admin`.

| User       | Password     | al-Idrisi role |
| ---------- | ------------ | -------------- |
| `analyst`  | `idrisi-dev` | analyst        |
| `operator` | `idrisi-dev` | operator       |
| `admin`    | `idrisi-dev` | admin          |
| `auditor`  | `idrisi-dev` | auditor        |
| `norole`   | `idrisi-dev` | none (refused) |

Clients:

- `idrisi-web`: the map. Public client, authorization code with PKCE, redirects
  to http://localhost:3000. Access tokens name the audience `idrisi-api`.
- `idrisi-cli`: scripts and CI. Public client with the password grant, so
  `scripts/dev-token.sh analyst` prints an access token for curl. Never enable
  this in a real realm.

The API checks tokens against the issuer `http://localhost:8080/realms/idrisi`
(what the browser sees) and fetches the signing keys from inside the compose
network (`OIDC_JWKS_URL`). Any other OIDC provider works the same way: set
`OIDC_ISSUER` (API), `NEXT_PUBLIC_OIDC_ISSUER` and `NEXT_PUBLIC_OIDC_CLIENT_ID`
(map), and give users one of the four role names as a role or group.
