# Hub Context

The Hub context owns organizations and future collaboration capabilities. It references User identities logically without sharing User persistence.

## Language

**Organization**:
A Hub-owned collaboration space with one owning Hub User and an active, suspended or archived status.
_Avoid_: Tenant, workspace

**Owner Hub User ID**:
A logical reference to the User context; it is intentionally not a cross-schema foreign key.
_Avoid_: User foreign key, account owner
