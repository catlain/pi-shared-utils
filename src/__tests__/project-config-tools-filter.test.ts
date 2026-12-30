import { existsSync, writeFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_PATH } from "../paths";

// ── 沙箱隔离（vi.hoisted 在模块 import 前执行）──────────
vi.hoisted(() => {
	// 每个测试文件独立沙箱（uuid 对每个文件的模块实例唯一），
	// 防止消费方并行 vitest 时多文件并发写同一沙箱 settings.json 竞态
	const uniq = require("node:crypto").randomUUID().slice(0, 8);
	process.env.PI_AGENT_DIR = require("node:path").join(require("node:os").tmpdir(), `pi-shared-utils-sandbox-${uniq}`);
});
import { getDisabledMcpServers, getEnabledTools } from "../project-tools";
import { createProjectTestkit } from "./project-config-testkit";

const { TEST_DIR, createProjectSettings, mockGlobalSettings, assertSandbox, resetTestDir, cleanupTestDir, removeSandbox } = createProjectTestkit({
	testDirName: "pi-shared-utils-tools-filter-test",
});

// ── 测试 ─────────────────────────────────────────────────

afterAll(() => {
	removeSandbox();
});

describe("project-config", () => {
	beforeEach(() => {
		resetTestDir();
		// 确保沙箱内全局 settings.json 存在（此前依赖上一轮运行遗留的共享沙箱文件，隐性依赖）
		assertSandbox();
		if (!existsSync(SETTINGS_PATH)) writeFileSync(SETTINGS_PATH, "{}");
	});
	afterEach(() => {
		cleanupTestDir();
	});

	describe("getEnabledTools", () => {
		it("无项目配置时返回全部工具", () => {
			const tools = getEnabledTools(["vision_analyze", "payload_analyze", "code_search"], TEST_DIR);
			expect(tools).toEqual(["vision_analyze", "payload_analyze", "code_search"]);
		});

		it("禁用指定工具", () => {
			createProjectSettings(TEST_DIR, {
				tools: { disabled: ["payload_analyze"] },
			});

			const tools = getEnabledTools(["vision_analyze", "payload_analyze", "code_search"], TEST_DIR);
			expect(tools).toEqual(["vision_analyze", "code_search"]);
		});

		it("额外启用工具", () => {
			createProjectSettings(TEST_DIR, {
				tools: { enabled: ["custom_tool"] },
			});

			const tools = getEnabledTools(["vision_analyze"], TEST_DIR);
			expect(tools).toContain("vision_analyze");
			expect(tools).toContain("custom_tool");
		});

		it("同时禁用和启用", () => {
			createProjectSettings(TEST_DIR, {
				tools: { disabled: ["payload_analyze"], enabled: ["custom_tool"] },
			});

			const tools = getEnabledTools(["vision_analyze", "payload_analyze"], TEST_DIR);
			expect(tools).toEqual(["vision_analyze", "custom_tool"]);
		});
	});

	describe("getDisabledMcpServers", () => {
		it("无配置时返回空", () => {
			const restore = mockGlobalSettings({});
			try {
				const disabled = getDisabledMcpServers(TEST_DIR);
				expect(disabled).toEqual([]);
			} finally {
				restore();
			}
		});

		it("返回禁用的 MCP 服务器", () => {
			const restore = mockGlobalSettings({});
			try {
				createProjectSettings(TEST_DIR, {
					mcp: { disabled: ["code-graph", "glm-web-search"] },
				});

				const disabled = getDisabledMcpServers(TEST_DIR);
				expect(disabled).toEqual(["code-graph", "glm-web-search"]);
			} finally {
				restore();
			}
		});
	});
});
