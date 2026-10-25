# User Context

The User context owns Wayline credentials, authentication and the two deliberately separate identity populations.

## Language

**Hub User**:
A customer-side representative who signs in to use Hub capabilities. A Hub User is stored independently from every Admin User and never represents Wayline delivery staff.
_Avoid_: Developer, operator, Admin User, Supabase User

**Admin User**:
An internally provisioned operator identity with a separate credential store and JWT actor type. It is not a Developer Profile and cannot be registered publicly.
_Avoid_: Hub User with a role, Developer Profile, self-registered admin, superuser

**Actor Type**:
The JWT claim distinguishing a Hub User (`user`) from an Admin User (`admin`).
_Avoid_: Role, account type

**Access JWT**:
A short-lived RS256 token issued by the User context and verified by the Gateway through JWKS. It carries `token_use=access` and the Gateway audience.
_Avoid_: Refresh JWT, Supabase token, session token

**Refresh JWT**:
A long-lived pilot-stage RS256 token accepted only by the User context to issue a new Access JWT. It carries `token_use=refresh` and a distinct audience; it is not a server-side Session, but an individual Hub User or Admin User Refresh JWT can be revoked by its `jti` on logout.
_Avoid_: Access JWT, rotating refresh token, session token

**CLI Session**:
A server-side authorization session created only after a Hub User approves a registered public CLI client. It belongs to the Hub User and never makes the Agent a third identity type or an Organization Member.
_Avoid_: Agent User, Organization Agent, Refresh JWT

**CLI Refresh Token**:
A rotating opaque secret bound to one CLI Session. The database stores only its keyed HMAC; reuse of an older generation revokes the Session.
_Avoid_: Refresh JWT, API key, access token

**Password Reset Token**:
A single-use, 30-minute opaque credential delivered to an active password-based Hub User by email. Only its SHA-256 digest is persisted. Consuming it atomically replaces the password and revokes existing long-lived sessions. It never authenticates an Admin User.
_Avoid_: Temporary password, login token, email verification code

**Session Watermark**:
A per-actor cutoff stored in the refresh revocation table under `sessions:<actor-type>:<actor-id>`. Refresh JWTs issued at or before it are rejected. Each password reset advances it; fresh login issuance must be strictly later. Existing Access JWTs expire naturally.
_Avoid_: Credential version, rotating refresh token, immediate Access JWT revocation
