import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import type {
  PendingApproval,
  PermissionPolicy,
  ToolCallRequest,
} from "@ulai/shared";

interface ApprovalEntry {
  record: PendingApproval;
  resolve: (approved: boolean) => void;
  timer: NodeJS.Timeout;
}

export class PermissionManager extends EventEmitter {
  private policies: Map<string, PermissionPolicy>;
  private pending = new Map<string, ApprovalEntry>();
  private timeoutMs: number;
  private autoApproveAll: boolean;

  constructor(
    policies: Record<string, PermissionPolicy>,
    timeoutMs = 120_000,
    autoApproveAll = false
  ) {
    super();
    this.policies = new Map(Object.entries(policies));
    this.timeoutMs = timeoutMs;
    this.autoApproveAll = autoApproveAll;
  }

  isAutoApproveAll(): boolean {
    return this.autoApproveAll;
  }

  setAutoApproveAll(enabled: boolean): void {
    this.autoApproveAll = enabled;
    if (enabled) {
      // Immediately approve any currently waiting requests
      for (const id of Array.from(this.pending.keys())) {
        this.decide(id, true);
      }
    }
  }

  getPolicy(toolName: string): PermissionPolicy {
    // Unknown tools default to "ask" for safety
    return this.policies.get(toolName) ?? "ask";
  }

  setPolicy(toolName: string, policy: PermissionPolicy): void {
    this.policies.set(toolName, policy);
  }

  listPending(): PendingApproval[] {
    return Array.from(this.pending.values()).map((entry) => entry.record);
  }

  async authorize(request: ToolCallRequest): Promise<{
    allowed: boolean;
    reason?: string;
  }> {
    const policy = this.getPolicy(request.tool);

    if (policy === "allow") {
      return { allowed: true };
    }
    if (policy === "deny") {
      return {
        allowed: false,
        reason: `Tool "${request.tool}" diblokir oleh kebijakan keamanan (policy: deny).`,
      };
    }

    if (this.autoApproveAll) {
      return { allowed: true };
    }

    const approvalId = crypto.randomUUID();
    const record: PendingApproval = {
      id: approvalId,
      tool: request.tool,
      arguments: request.arguments,
      source: request.source,
      reason: request.reason,
      createdAt: new Date().toISOString(),
      status: "pending",
    };

    const approved = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        const entry = this.pending.get(approvalId);
        if (entry) {
          entry.record.status = "expired";
          this.pending.delete(approvalId);
          this.emit("approval_updated", entry.record);
          resolve(false);
        }
      }, this.timeoutMs);

      this.pending.set(approvalId, { record, resolve, timer });
      this.emit("approval_requested", record);
    });

    if (!approved) {
      return {
        allowed: false,
        reason: `Eksekusi tool "${request.tool}" ditolak atau kedaluwarsa.`,
      };
    }

    return { allowed: true };
  }

  decide(approvalId: string, approved: boolean): boolean {
    const entry = this.pending.get(approvalId);
    if (!entry) {
      return false;
    }

    clearTimeout(entry.timer);
    entry.record.status = approved ? "approved" : "denied";
    this.pending.delete(approvalId);
    this.emit("approval_updated", entry.record);
    entry.resolve(approved);
    return true;
  }
}
