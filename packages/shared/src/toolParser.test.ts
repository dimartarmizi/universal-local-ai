import test from "node:test";
import assert from "node:assert/strict";
import {
  extractToolCalls,
  formatToolResultForChat,
  buildWebAiSystemPrompt,
} from "./toolParser.js";

test("extractToolCalls parses valid ulai-tool blocks and ignores invalid ones", () => {
  const sample = `
Baik, saya akan membaca file tersebut dulu.

\`\`\`ulai-tool
{
  "id": "req-1",
  "tool": "fs_read_file",
  "arguments": { "path": "README.md" },
  "reason": "Membaca dokumentasi proyek"
}
\`\`\`

\`\`\`ulai-tool
{ invalid json while streaming...
\`\`\`
`;

  const calls = extractToolCalls(sample, "chatgpt");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].request.id, "req-1");
  assert.equal(calls[0].request.tool, "fs_read_file");
  assert.equal(calls[0].request.source, "chatgpt");
  assert.deepEqual(calls[0].request.arguments, { path: "README.md" });
});

test("formatToolResultForChat wraps JSON in ulai-tool-result fence", () => {
  const formatted = formatToolResultForChat({
    id: "req-1",
    tool: "fs_list_dir",
    ok: true,
    data: { entries: ["a.txt"] },
  });
  assert.match(formatted, /```ulai-tool-result/);
  assert.match(formatted, /"fs_list_dir"/);
});

test("buildWebAiSystemPrompt includes provided tools", () => {
  const prompt = buildWebAiSystemPrompt([
    {
      name: "fs_read_file",
      description: "Read a file",
      inputSchema: { type: "object" },
      defaultPolicy: "allow",
    },
  ]);
  assert.match(prompt, /fs_read_file/);
  assert.match(prompt, /ulai-tool/);
});
