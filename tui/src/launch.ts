/**
 * What a command line asks for, checked before anything starts. `mcp` is a mode of its own and
 * takes no flags; `--agent` lets an agent drive only the synthetic demo.
 */
export function launchMode(argv: readonly string[]): { mode: "mcp" | "agent" | "app"; error: string } {
  if (argv.includes("mcp")) {
    if (argv[0] !== "mcp" || argv.length !== 1) return { mode: "mcp", error: "`omawhatsapp tui mcp` takes no other arguments." }
    return { mode: "mcp", error: "" }
  }
  if (argv.includes("--agent")) {
    if (!argv.includes("--demo")) return { mode: "agent", error: "--agent only works with --demo: agents never drive real chats." }
    return { mode: "agent", error: "" }
  }
  return { mode: "app", error: "" }
}
