import type { ToolDescriptor } from "@ulai/shared";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

export interface ModelAdapterConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

/**
 * Works with OpenAI, DeepSeek API, Gemini OpenAI-compatible endpoint,
 * OpenRouter, Ollama, and any OpenAI-compatible provider.
 */
export class OpenAiCompatibleAdapter {
  constructor(private config: ModelAdapterConfig) {}

  async chat(
    messages: ChatMessage[],
    tools: ToolDescriptor[]
  ): Promise<ChatMessage> {
    const endpoint = `${this.config.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const body = {
      model: this.config.model,
      messages,
      tools: tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        },
      })),
    };

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Model API error (${res.status}): ${errText}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: ChatMessage }>;
    };
    const msg = json.choices?.[0]?.message;
    if (!msg) {
      throw new Error("Model API tidak mengembalikan message.");
    }
    return msg;
  }
}
