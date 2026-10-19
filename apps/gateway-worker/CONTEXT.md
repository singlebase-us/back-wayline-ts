# Gateway Context

The Gateway context is the only public backend entry point. It establishes trusted caller identity and selects the context that owns a request.

## Language

**Trusted Identity**:
A verified User or Admin identity represented by an internal header that public input cannot supply.
_Avoid_: Session, Supabase User

**Anonymous Request**:
A request without an accepted Access JWT; invalid JWTs and Refresh JWTs deliberately become anonymous requests.
_Avoid_: Guest User

**Route**:
An owned public path prefix mapped to one private Worker through a Service Binding.
_Avoid_: Upstream URL, proxy rule
