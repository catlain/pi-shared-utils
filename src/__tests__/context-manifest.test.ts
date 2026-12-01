/**
 * context-manifest — 路径契约 — 单元测试
 *
 * 测试场景：
 * 1) 非空 sid 路径形态：AGENT_DIR/distill/<sid>/manifest.json
 * 2) 空 sid 归并 anon/：AGENT_DIR/distill/anon/manifest.json
 * 3) PI_AGENT_DIR 环境变量覆盖时根段跟随覆盖值（动态 import）
 * 4) 无文件系统副作用：纯函数不创建目录
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
afterAll,
afterEach,
beforeEach,
describe,
expect,
it,
vi,
} from "vitest";

import { getContextManifestPath } from "../context-manifest";
import { AGENT_DIR } from "../paths";

// 跨平台路径构建：测试期望值用 path.join，在 Windows/WSL 下都能通过
const pjoin = (...segments: string[]) => path.join(...segments);

const ORIG_ENV = process.env.PI_AGENT_DIR;

beforeEach(() => {
	delete process.env.PI_AGENT_DIR;
});

afterEach(() => {
	if (ORIG_ENV !== undefined) {
		process.env.PI_AGENT_DIR = ORIG_ENV;
	} else {
		delete process.env.PI_AGENT_DIR;
	}
});

// ── 静态实例（无 PI_AGENT_DIR 时）：路径形态 ──────────────

describe("getContextManifestPath 路径形态", () => {
	it("非空 sid：AGENT_DIR/distill/<sid>/manifest.json", () => {
		const p = getContextManifestPath("sess-abc-123");
		expect(p).toBe(pjoin(AGENT_DIR, "distill", "sess-abc-123", "manifest.json"));
		expect(p.endsWith(pjoin("distill", "sess-abc-123", "manifest.json"))).toBe(true);
	});

	it("空 sid：归并 anon/ 目录（沿 ADR-010，不落 distill 根）", () => {
		const p = getContextManifestPath("");
		expect(p).toBe(pjoin(AGENT_DIR, "distill", "anon", "manifest.json"));
		expect(p).toContain("anon");
	});

	it("ANON_DIR_NAME 常量为 anon（与消费方 pi-context-manager 对齐）", async () => {
		const { ANON_DIR_NAME } = await import("../context-manifest");
		expect(ANON_DIR_NAME).toBe("anon");
	});

	it("同 sid 多次调用结果一致（纯函数确定性）", () => {
		expect(getContextManifestPath("dup-sid")).toBe(getContextManifestPath("dup-sid"));
	});
});

// ── PI_AGENT_DIR 覆盖语义 ────────────────────────────────

describe("PI_AGENT_DIR 覆盖（动态 import，继承 paths 模块语义）", () => {
	it("设置 PI_AGENT_DIR 时根段跟随覆盖值", async () => {
		process.env.PI_AGENT_DIR = "/custom/pi-agent";
		vi.resetModules();
		const { getContextManifestPath: overridden } = await import("../context-manifest");
		expect(overridden("sess-1")).toBe(
			pjoin("/custom/pi-agent", "distill", "sess-1", "manifest.json"),
		);
		delete process.env.PI_AGENT_DIR;
		vi.resetModules();
	});

	it("PI_AGENT_DIR 为空字符串时回退默认值（|| 语义随 paths 继承）", async () => {
		process.env.PI_AGENT_DIR = "";
		vi.resetModules();
		const { getContextManifestPath: fallback } = await import("../context-manifest");
		expect(fallback("")).toBe(pjoin(AGENT_DIR, "distill", "anon", "manifest.json"));
		delete process.env.PI_AGENT_DIR;
		vi.resetModules();
	});
});

// ── 无文件系统副作用 ─────────────────────────────────────

describe("纯函数无副作用", () => {
	// 每测试文件独立沙箱（uuid 唯一），防止与消费方并行 vitest 竞态
	const uniq = randomUUID().slice(0, 8);
	const SANDBOX_AGENT_DIR = pjoin(tmpdir(), `pi-shared-utils-manifest-${uniq}`);

	afterAll(() => {
		rmSync(SANDBOX_AGENT_DIR, { recursive: true, force: true });
	});

	it("调用后不创建 distill 目录（目录创建由写入方负责）", async () => {
		mkdirSync(SANDBOX_AGENT_DIR, { recursive: true });
		expect(existsSync(pjoin(SANDBOX_AGENT_DIR, "distill"))).toBe(false);

		process.env.PI_AGENT_DIR = SANDBOX_AGENT_DIR;
		vi.resetModules();
		const { getContextManifestPath: sandboxed } = await import("../context-manifest");

		const p1 = sandboxed("no-io-sid");
		const p2 = sandboxed("");
		expect(p1).toBe(pjoin(SANDBOX_AGENT_DIR, "distill", "no-io-sid", "manifest.json"));
		expect(p2).toBe(pjoin(SANDBOX_AGENT_DIR, "distill", "anon", "manifest.json"));
		// 调用前后均无目录创建
		expect(existsSync(pjoin(SANDBOX_AGENT_DIR, "distill"))).toBe(false);

		delete process.env.PI_AGENT_DIR;
		vi.resetModules();
	});
});
