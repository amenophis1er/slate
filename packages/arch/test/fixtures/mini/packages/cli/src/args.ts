export type Command =
  | { name: "start"; port?: string }
  | { name: "stop" };

export function parse(argv: string[]): Command {
  return argv[0] === "stop" ? { name: "stop" } : { name: "start" };
}
