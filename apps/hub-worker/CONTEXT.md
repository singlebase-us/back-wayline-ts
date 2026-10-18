# Hub Context

The Hub context owns organizations and future collaboration capabilities. It references User identities logically without sharing User persistence.

## Language

**Organization**:
A Hub-owned collaboration space with one owning Hub User and an active, suspended or archived status.
_Avoid_: Tenant, workspace

**Owner Hub User ID**:
A logical reference to the User context; it is intentionally not a cross-schema foreign key.
_Avoid_: User foreign key, account owner

**Developer Profile**:
An independently managed description of a person available for task assignment and AI estimation. It is not linked to a Hub User or Admin User and never grants access.
_Avoid_: Developer account, Admin User, assignee identity
