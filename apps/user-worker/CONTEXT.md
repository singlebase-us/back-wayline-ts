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

**Wayline JWT**:
An RS256 token issued by the User context and verified by the Gateway through JWKS.
_Avoid_: Supabase token, session token
