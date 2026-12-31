export const name = "dsh-plugin-greeting";

export function apply(ctx) {
  ctx.logger(name).info("Greeting enabled");
}
