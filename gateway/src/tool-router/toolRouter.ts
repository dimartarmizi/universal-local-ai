import type { ToolCallResult, ToolDescriptor } from "@ulai/shared";

export class ToolRouter {
  constructor(
    private agentUrl: string,
    private authToken: string
  ) {}

  private headers(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      "X-ULAI-Token": this.authToken,
    };
  }

  async listTools(): Promise<ToolDescriptor[]> {
    const res = await fetch(`${this.agentUrl}/api/tools`, {
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`Gagal memuat daftar tool dari Local Agent (${res.status})`);
    }
    const data = (await res.json()) as { tools?: ToolDescriptor[] };
    return data.tools ?? [];
  }

  async executeTool(
    id: string,
    tool: string,
    args: Record<string, unknown>
  ): Promise<ToolCallResult> {
    const res = await fetch(`${this.agentUrl}/api/tools/execute`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        id,
        tool,
        arguments: args,
        source: "gateway",
      }),
    });
    return (await res.json()) as ToolCallResult;
  }
}
