function tool(_name: string, _run: () => unknown) {}

tool("list_things", () => []);
tool(
  "add_thing",
  () => null,
);
