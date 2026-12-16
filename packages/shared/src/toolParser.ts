import {
  ToolCallRequest,
  ToolCallRequestSchema,
  ToolCallResult,
  ToolDescriptor,
} from "./protocol.js";

const FENCED_TOOL_REGEX = /```ulai-tool\s*([\s\S]*?)```/gi;

export interface ParsedToolBlock {
  raw: string;
  request: ToolCallRequest;
}

/**
 * Extracts valid `ulai-tool` fenced JSON blocks from AI chat responses
 * (ChatGPT Web, Gemini Web, DeepSeek Web).
 */
export function extractToolCalls(
  text: string,
  source: ToolCallRequest["source"] = "unknown"
): ParsedToolBlock[] {
  const results: ParsedToolBlock[] = [];
  let match: RegExpExecArray | null;
  let index = 0;

  FENCED_TOOL_REGEX.lastIndex = 0;
  while ((match = FENCED_TOOL_REGEX.exec(text)) !== null) {
    const raw = match[1].trim();
    index += 1;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const candidate = {
        id:
          typeof parsed.id === "string" && parsed.id.length > 0
            ? parsed.id
            : `call_${Date.now()}_${index}`,
        tool: parsed.tool,
        arguments:
          parsed.arguments && typeof parsed.arguments === "object"
            ? parsed.arguments
            : {},
        source,
        reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
      };
      const validated = ToolCallRequestSchema.safeParse(candidate);
      if (validated.success) {
        results.push({ raw, request: validated.data });
      }
    } catch {
      // Ignore malformed JSON blocks (e.g., while AI is still streaming)
    }
  }

  return results;
}

/**
 * Formats a tool execution result so it can be pasted / injected back into
 * ChatGPT Web, Gemini Web, or DeepSeek Web.
 */
export function formatToolResultForChat(result: ToolCallResult): string {
  const payload = JSON.stringify(result, null, 2);
  return [
    "Hasil eksekusi Local AI Agent:",
    "```ulai-tool-result",
    payload,
    "```",
    "Lanjutkan tugas pengguna. Jika masih ada file yang perlu dibuat/diedit atau perintah terminal yang perlu dijalankan, LANGSUNG tulis blok markdown `ulai-tool` berikutnya (JANGAN hanya memberi blueprint atau instruksi manual).",
  ].join("\n");
}

/**
 * Builds a universal System Prompt that teaches ChatGPT Web, Gemini Web, or
 * DeepSeek Web how to invoke local MCP tools through the Chrome Extension.
 */
export function buildWebAiSystemPrompt(tools: ToolDescriptor[]): string {
  const toolLines = tools.map(
    (t) =>
      `- ${t.name}: ${t.description}\n  Schema: ${JSON.stringify(t.inputSchema)}`
  );

  return [
    "Kamu terhubung dengan Universal Local AI Agent di komputer pengguna melalui Chrome Extension.",
    "ATURAN PENTING (WAJIB DIIKUTI):",
    "1. JANGAN PERNAH mencoba memanggil tool lewat native function-calling / tool API bawaan model (karena itu bukan native tool server dan akan menghasilkan error INVALID_ARGUMENT).",
    "2. Untuk menjalankan perintah di komputer pengguna, cukup TULIS teks markdown biasa berupa SATU blok kode dengan bahasa `ulai-tool` berisi JSON valid:",
    "",
    "```ulai-tool",
    "{",
    '  "tool": "nama_tool",',
    '  "arguments": { "param": "nilai" },',
    '  "reason": "Penjelasan singkat"',
    "}",
    "```",
    "",
    "3. Chrome Extension di browser pengguna akan otomatis membaca blok kode markdown tersebut, menjalankannya di komputer lokal, lalu mengirim balik hasilnya sebagai blok `ulai-tool-result`.",
    "4. JANGAN mengarang hasil atau menyuruh pengguna menyalin kode manual jika tool tersedia. Tulis saja blok markdown `ulai-tool` lalu tunggu balasan `ulai-tool-result`.",
    "",
    "Daftar perintah (nama `tool`) yang dikenali oleh Local AI Agent:",
    ...toolLines,
    "",
    "Jika pesan ini adalah inisialisasi awal tanpa tugas spesifik, cukup balas singkat: 'Siap, terhubung ke Universal Local AI Agent.' lalu tunggu perintah pengguna.",
  ].join("\n");
}
