# Gateway Context

The Gateway context is the only public backend entry point. It establishes trusted caller identity and selects the context that owns a request.

## Language

**Trusted Identity**:
A verified User or Admin identity represented by an internal header that public input cannot supply.
_Avoid_: Session, Supabase User

**Trusted CLI Authorization**:
The verified `azp` and `sid` claims of a CLI Access JWT. The Gateway confines it to Agent API and current CLI Session routes, strips matching public headers, and rebuilds them for downstream authorization; this context augments a Hub User identity and never replaces it.
_Avoid_: Agent identity, client-supplied permissions, Organization membership

**Anonymous Request**:
A request without an accepted Access JWT; invalid JWTs and Refresh JWTs deliberately become anonymous requests.
_Avoid_: Guest User

**Route**:
An owned public path prefix mapped to one private Worker through a Service Binding.
_Avoid_: Upstream URL, proxy rule
