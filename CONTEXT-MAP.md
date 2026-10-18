# Wayline Context Map

## Contexts

- [Gateway](./apps/gateway-worker/CONTEXT.md) — authenticates caller identity and routes traffic to an owning context.
- [User](./apps/user-worker/CONTEXT.md) — owns Hub User and Admin User identities and credentials.
- [Hub](./apps/hub-worker/CONTEXT.md) — owns organizations and future Hub collaboration concepts.
- AI — reserved deployable context; excluded from the first MVP and has no confirmed business language yet.

## Relationships

- **Gateway → User**: reads User JWKS through a Service Binding and forwards a trusted User or Admin identity.
- **Gateway → Hub / AI**: forwards public requests through private Service Bindings.
- **Hub → User**: stores `owner_hub_user_id` as a logical reference; it does not read or write User tables.
- Contexts share wire-level trusted header names only; they do not share entities or repositories.
