# Hub Context

The Hub context owns organizations and future collaboration capabilities. It references User identities logically without sharing User persistence.

## Language

**Organization**:
A Hub-owned collaboration space with one owning Hub User and an active, suspended or archived status.
_Avoid_: Tenant, workspace

**Owner Hub User ID**:
A logical reference to the User context; it is intentionally not a cross-schema foreign key.
_Avoid_: User foreign key, account owner

**Organization Membership**:
The sole basis for organization access, holding a role of owner or collaborator. Owners are created with the
organization; collaborators are created only by accepting an invitation.
_Avoid_: Organization member column, access flag

**Organization Invitation**:
A single-use, email-addressed offer to join one organization as a collaborator. The delivery address chooses
who receives the mail, not who is authorized; the token is the credential. Accepting consumes it.
_Avoid_: Invite link, referral code, join request

**Invitation Token**:
A high-entropy secret stored only as a SHA-256 digest and carried in a query or request body, never in a path.
_Avoid_: Invite ID, bearer token, API key

**Developer Profile**:
An independently managed description of a person available for task assignment and AI estimation. It is not linked to a Hub User or Admin User and never grants access.
_Avoid_: Developer account, Admin User, assignee identity

**Delivery Request**:
A Hub User-owned, versioned statement of delivery need. The row is the current snapshot; immutable Delivery Request Revisions preserve history.
_Avoid_: Task, ticket

**Task Graph**:
The Admin-maintained execution plan for one Delivery Request. Its public JSON uses stable node and edge refs, never database UUIDs.
_Avoid_: Project, workflow definition

**Graph Mutation**:
An atomic, revision-checked and idempotent batch of explicit task-graph operations. It is validated against the final in-memory graph before persistence.
_Avoid_: JSON Patch, full graph replacement
