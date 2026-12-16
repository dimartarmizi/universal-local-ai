import { z } from "zod";

export const PermissionPolicySchema = z.enum(["allow", "ask", "deny"]);
export type PermissionPolicy = z.infer<typeof PermissionPolicySchema>;

export const ToolCallRequestSchema = z.object({
  id: z.string().min(1),
  tool: z.string().min(1),
  arguments: z.record(z.unknown()).default({}),
  source: z
    .enum([
      "chatgpt",
      "gemini",
      "deepseek",
      "meta",
      "claude",
      "grok",
      "qwen",
      "zai",
      "gateway",
      "extension",
      "unknown",
    ])
    .default("unknown"),
  reason: z.string().optional(),
});
export type ToolCallRequest = z.infer<typeof ToolCallRequestSchema>;

export const ToolCallResultSchema = z.object({
  id: z.string().min(1),
  tool: z.string().min(1),
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
});
export type ToolCallResult = z.infer<typeof ToolCallResultSchema>;

export const ApprovalStatusSchema = z.enum([
  "pending",
  "approved",
  "denied",
  "expired",
]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const PendingApprovalSchema = z.object({
  id: z.string(),
  tool: z.string(),
  arguments: z.record(z.unknown()),
  source: z.string(),
  reason: z.string().optional(),
  createdAt: z.string(),
  status: ApprovalStatusSchema,
});
export type PendingApproval = z.infer<typeof PendingApprovalSchema>;

export const NativeMessageRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ping"),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal("list_tools"),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal("execute_tool"),
    requestId: z.string(),
    payload: ToolCallRequestSchema,
  }),
  z.object({
    type: z.literal("list_approvals"),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal("decide_approval"),
    requestId: z.string(),
    approvalId: z.string(),
    approved: z.boolean(),
  }),
  z.object({
    type: z.literal("get_settings"),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal("set_auto_approve"),
    requestId: z.string(),
    autoApproveAll: z.boolean(),
  }),
  z.object({
    type: z.literal("start_agent"),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal("stop_agent"),
    requestId: z.string(),
  }),
]);
export type NativeMessageRequest = z.infer<typeof NativeMessageRequestSchema>;

export const NativeMessageResponseSchema = z.object({
  requestId: z.string(),
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().optional(),
});
export type NativeMessageResponse = z.infer<typeof NativeMessageResponseSchema>;

export interface ToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  defaultPolicy: PermissionPolicy;
  serverName?: string;
}
