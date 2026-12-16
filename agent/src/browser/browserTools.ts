import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { chromium, type Browser, type Page } from "playwright";
import type { ToolDescriptor } from "@ulai/shared";

export class BrowserTools {
  private browser: Browser | null = null;
  private page: Page | null = null;

  constructor(private screenshotDir: string) {}

  getDescriptors(): ToolDescriptor[] {
    return [
      {
        name: "browser_open_url",
        description: "Membuka URL di browser Playwright (http/https saja).",
        defaultPolicy: "ask",
        inputSchema: {
          type: "object",
          required: ["url"],
          properties: {
            url: { type: "string" },
            headless: { type: "boolean", default: false },
          },
        },
      },
      {
        name: "browser_click",
        description: "Mengklik elemen pada halaman browser berdasarkan CSS selector.",
        defaultPolicy: "ask",
        inputSchema: {
          type: "object",
          required: ["selector"],
          properties: {
            selector: { type: "string" },
          },
        },
      },
      {
        name: "browser_type",
        description: "Mengisi input/form pada halaman browser berdasarkan CSS selector.",
        defaultPolicy: "ask",
        inputSchema: {
          type: "object",
          required: ["selector", "text"],
          properties: {
            selector: { type: "string" },
            text: { type: "string" },
            pressEnter: { type: "boolean", default: false },
          },
        },
      },
      {
        name: "browser_get_text",
        description: "Mengambil judul, URL aktif, dan ringkasan teks dari halaman browser.",
        defaultPolicy: "allow",
        inputSchema: {
          type: "object",
          properties: {
            selector: { type: "string", default: "body" },
            maxChars: { type: "number", default: 12000 },
          },
        },
      },
      {
        name: "browser_screenshot",
        description: "Mengambil screenshot halaman browser dan menyimpannya ke folder screenshots.",
        defaultPolicy: "allow",
        inputSchema: {
          type: "object",
          properties: {
            fullPage: { type: "boolean", default: false },
          },
        },
      },
      {
        name: "browser_close",
        description: "Menutup sesi browser Playwright.",
        defaultPolicy: "allow",
        inputSchema: { type: "object", properties: {} },
      },
    ];
  }

  private async ensurePage(headless = false): Promise<Page> {
    if (!this.browser || !this.browser.isConnected()) {
      try {
        this.browser = await chromium.launch({ headless });
      } catch {
        // Fallback to system-installed Google Chrome / Edge if Playwright Chromium is not downloaded
        try {
          this.browser = await chromium.launch({ headless, channel: "chrome" });
        } catch {
          this.browser = await chromium.launch({ headless, channel: "msedge" });
        }
      }
      this.page = await this.browser.newPage();
    }
    if (!this.page || this.page.isClosed()) {
      this.page = await this.browser.newPage();
    }
    return this.page;
  }

  async execute(name: string, args: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case "browser_open_url": {
        const parsed = z
          .object({
            url: z.string().url(),
            headless: z.boolean().default(false),
          })
          .parse(args);
        const u = new URL(parsed.url);
        if (u.protocol !== "http:" && u.protocol !== "https:") {
          throw new Error("Hanya protokol http dan https yang diizinkan.");
        }
        const page = await this.ensurePage(parsed.headless);
        await page.goto(parsed.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
        return { url: page.url(), title: await page.title() };
      }

      case "browser_click": {
        const parsed = z.object({ selector: z.string().min(1) }).parse(args);
        const page = await this.ensurePage();
        await page.locator(parsed.selector).first().click({ timeout: 15_000 });
        return { clicked: parsed.selector, url: page.url() };
      }

      case "browser_type": {
        const parsed = z
          .object({
            selector: z.string().min(1),
            text: z.string(),
            pressEnter: z.boolean().default(false),
          })
          .parse(args);
        const page = await this.ensurePage();
        const locator = page.locator(parsed.selector).first();
        await locator.fill(parsed.text, { timeout: 15_000 });
        if (parsed.pressEnter) {
          await locator.press("Enter");
        }
        return { typed: parsed.selector, length: parsed.text.length };
      }

      case "browser_get_text": {
        const parsed = z
          .object({
            selector: z.string().default("body"),
            maxChars: z.number().int().positive().max(100_000).default(12_000),
          })
          .parse(args);
        const page = await this.ensurePage();
        const text = (await page.locator(parsed.selector).first().innerText({ timeout: 10_000 })) ?? "";
        return {
          url: page.url(),
          title: await page.title(),
          truncated: text.length > parsed.maxChars,
          text: text.slice(0, parsed.maxChars),
        };
      }

      case "browser_screenshot": {
        const parsed = z.object({ fullPage: z.boolean().default(false) }).parse(args);
        const page = await this.ensurePage();
        await fs.mkdir(this.screenshotDir, { recursive: true });
        const fileName = `shot_${Date.now()}.png`;
        const filePath = path.join(this.screenshotDir, fileName);
        await page.screenshot({ path: filePath, fullPage: parsed.fullPage });
        return { path: filePath, url: page.url() };
      }

      case "browser_close": {
        await this.close();
        return { closed: true };
      }

      default:
        throw new Error(`Unknown browser tool: ${name}`);
    }
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.page = null;
    }
  }
}
