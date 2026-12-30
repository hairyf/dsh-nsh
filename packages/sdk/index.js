/** Wrap a synchronous, device-scoped registration as an NSH extension. */
export function defineExtension(definition) {
  return (host) => host.define(definition);
}
