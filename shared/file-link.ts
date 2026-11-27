import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const revealFileRpc = defineRpc({
  name: "file.reveal",
  input: z.object({ path: z.string().min(1).max(32768), agentId: z.string().nullable(), workspaceId: z.string().nullable() }),
  output: z.object({ error: z.string().nullable() }),
});
