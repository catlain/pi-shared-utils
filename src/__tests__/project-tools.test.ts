import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── 沙箱隔离（vi.hoisted 在模块 import 前执行）──────────
vi.hoisted(() => {
	// 每个测试文件独立沙箱（uuid 对每个文件的模块实例唯一），
	// 防止消费方并行 vitest 时多文件并发写同一沙箱 settings.json 竞态
	const uniq = require("node:crypto").randomUUID().slice(0, 8);
	process.env.PI_AGENT_DIR = require("node:path").join(require("node:os").tmpdir(), `pi-shared-utils-sandbox-${uniq}`);
});
import { getDisabledMcpServers, getEffectiveToolFilter, getEnabledTools } from "../project-tools";
import { createProjectTestkit } from "./project-config-testkit";

const { TEST_DIR, createProjectSettings, mockGlobalSettings, resetTestDir, cleanupTestDir, removeSandbox } = createProjectTestkit({
	testDirName: "pi-shared-utils-tools-test",
});

// ── 测试 ─────────────────────────────────────────────────

afterAll(() => {
	removeSandbox();
});

describe("getDisabledMcpServers — 三层合并", () => {
	beforeEach(() => {
		resetTestDir();
	});
	afterEach(() => {
		cleanupTestDir();
	});

	it("无项目配置时，只返回全局禁用列表", () => {
		const restore = mockGlobalSettings({ mcp: { disabled: ["global-server"] } });
		try {
			const result = getDisabledMcpServers(TEST_DIR);
			expect(result).toEqual(["global-server"]);
		} finally {
			restore();
		}
	});

	it("无全局无项目配置时，返回空数组", () => {
		const restore = mockGlobalSettings({});
		try {
			const result = getDisabledMcpServers(TEST_DIR);
			expect(result).toEqual([]);
		} finally {
			restore();
		}
	});

	it("全局 + 项目 concat 合并", () => {
		const restore = mockGlobalSettings({ mcp: { disabled: ["unstable"] } });
		try {
			createProjectSettings(TEST_DIR, { mcp: { disabled: ["godot"] } });
			const result = getDisabledMcpServers(TEST_DIR);
			expect(result).toEqual(["unstable", "godot"]);
		} finally {
			restore();
		}
	});

	it("全局和项目有重复时去重", () => {
		const restore = mockGlobalSettings({ mcp: { disabled: ["shared-server"] } });
		try {
			createProjectSettings(TEST_DIR, { mcp: { disabled: ["shared-server", "extra"] } });
			const result = getDisabledMcpServers(TEST_DIR);
			expect(result).toEqual(["shared-server", "extra"]);
		} finally {
			restore();
		}
	});

	it("只有项目级配置时", () => {
		const restore = mockGlobalSettings({});
		try {
			createProjectSettings(TEST_DIR, { mcp: { disabled: ["godot", "glm"] } });
			const result = getDisabledMcpServers(TEST_DIR);
			expect(result).toEqual(["godot", "glm"]);
		} finally {
			restore();
		}
	});

	it("全局禁用 + 项目 enabled 白名单覆盖", () => {
		const restore = mockGlobalSettings({ mcp: { disabled: ["godot", "code-graph", "glm-web-search"] } });
		try {
			// 项目启用 godot，其他保持禁用
			createProjectSettings(TEST_DIR, { mcp: { enabled: ["godot"] } });
			const result = getDisabledMcpServers(TEST_DIR);
			expect(result).toEqual(["code-graph", "glm-web-search"]);
			expect(result).not.toContain("godot");
		} finally {
			restore();
		}
	});

	it("全局禁用 + 项目 enabled + 项目 disabled 同时生效", () => {
		const restore = mockGlobalSettings({ mcp: { disabled: ["godot", "code-graph"] } });
		try {
			createProjectSettings(TEST_DIR, {
				mcp: {
					enabled: ["godot"], // 启用 godot（从 disabled 中移除）
					disabled: ["glm-web-search"], // 额外禁用
				},
			});
			const result = getDisabledMcpServers(TEST_DIR);
			expect(result).toEqual(["code-graph", "glm-web-search"]);
			expect(result).not.toContain("godot");
		} finally {
			restore();
		}
	});
});

describe("getEffectiveToolFilter — 三层合并", () => {
	beforeEach(() => {
		resetTestDir();
	});
	afterEach(() => {
		cleanupTestDir();
	});

	it("无配置时返回空 filter", () => {
		const filter = getEffectiveToolFilter(TEST_DIR);
		expect(filter.disabled).toBeUndefined();
		expect(filter.enabled).toBeUndefined();
	});

	it("全局 + 项目 concat", () => {
		const restore = mockGlobalSettings({ tools: { disabled: ["global-tool"] } });
		try {
			createProjectSettings(TEST_DIR, { tools: { disabled: ["project-tool"] } });
			const filter = getEffectiveToolFilter(TEST_DIR);
			expect(filter.disabled).toEqual(["global-tool", "project-tool"]);
		} finally {
			restore();
		}
	});
});

describe("getEnabledTools — 三层合并", () => {
	beforeEach(() => {
		resetTestDir();
	});
	afterEach(() => {
		cleanupTestDir();
	});

	const ALL_TOOLS = ["read", "write", "edit", "bash", "grep", "find"];

	it("无过滤时返回全部工具", () => {
		const result = getEnabledTools(ALL_TOOLS, TEST_DIR);
		expect(result).toEqual(ALL_TOOLS);
	});

	it("全局禁用 + 项目禁用 concat", () => {
		const restore = mockGlobalSettings({ tools: { disabled: ["bash"] } });
		try {
			createProjectSettings(TEST_DIR, { tools: { disabled: ["grep"] } });
			const result = getEnabledTools(ALL_TOOLS, TEST_DIR);
			expect(result).toEqual(["read", "write", "edit", "find"]);
		} finally {
			restore();
		}
	});

	it("全局和项目都禁用同一个工具时去重", () => {
		const restore = mockGlobalSettings({ tools: { disabled: ["bash"] } });
		try {
			createProjectSettings(TEST_DIR, { tools: { disabled: ["bash", "edit"] } });
			const result = getEnabledTools(ALL_TOOLS, TEST_DIR);
			expect(result).toEqual(["read", "write", "grep", "find"]);
		} finally {
			restore();
		}
	});

	it("enabled 补充不在 allTools 里的工具", () => {
		createProjectSettings(TEST_DIR, { tools: { enabled: ["custom-tool"] } });
		const result = getEnabledTools(ALL_TOOLS, TEST_DIR);
		expect(result).toContain("custom-tool");
	});
});
