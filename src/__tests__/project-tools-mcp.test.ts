import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── 沙箱隔离（vi.hoisted 在模块 import 前执行）──────────
vi.hoisted(() => {
	// 每个测试文件独立沙箱（uuid 对每个文件的模块实例唯一），
	// 防止消费方并行 vitest 时多文件并发写同一沙箱 settings.json 竞态
	const uniq = require("node:crypto").randomUUID().slice(0, 8);
	process.env.PI_AGENT_DIR = require("node:path").join(require("node:os").tmpdir(), `pi-shared-utils-sandbox-${uniq}`);
});
import { getDisabledTools, isToolDisabled } from "../project-tools";
import { createProjectTestkit } from "./project-config-testkit";

const { TEST_DIR, createProjectSettings, mockGlobalSettings, resetTestDir, cleanupTestDir, removeSandbox } = createProjectTestkit({
	testDirName: "pi-shared-utils-mcp-tools-test",
});

// ── getDisabledTools ────────────────────────────────────

afterAll(() => {
	removeSandbox();
});

describe("getDisabledTools — 工具级禁用", () => {
	beforeEach(() => {
		resetTestDir();
	});
	afterEach(() => {
		cleanupTestDir();
	});

	it("无配置时返回空数组", () => {
		const restore = mockGlobalSettings({});
		try {
			const result = getDisabledTools(TEST_DIR);
			expect(result).toEqual([]);
		} finally {
			restore();
		}
	});

	it("全局工具级禁用", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["godot_export_build"] } } });
		try {
			const result = getDisabledTools(TEST_DIR);
			expect(result).toEqual(["godot_export_build"]);
		} finally {
			restore();
		}
	});

	it("全局 + 项目 concat", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["godot_export_build"] } } });
		try {
			createProjectSettings(TEST_DIR, { mcp: { tools: { disabled: ["godot_launch_editor"] } } });
			const result = getDisabledTools(TEST_DIR);
			expect(result).toEqual(["godot_export_build", "godot_launch_editor"]);
		} finally {
			restore();
		}
	});

	it("项目 enabled 白名单覆盖", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["godot_export_build", "godot_launch_editor"] } } });
		try {
			createProjectSettings(TEST_DIR, { mcp: { tools: { enabled: ["godot_launch_editor"] } } });
			const result = getDisabledTools(TEST_DIR);
			expect(result).toEqual(["godot_export_build"]);
		} finally {
			restore();
		}
	});

	it("去重", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["godot_export_build"] } } });
		try {
			createProjectSettings(TEST_DIR, { mcp: { tools: { disabled: ["godot_export_build"] } } });
			const result = getDisabledTools(TEST_DIR);
			expect(result).toEqual(["godot_export_build"]);
		} finally {
			restore();
		}
	});

	it("与 server 级 disabled 独立", () => {
		const restore = mockGlobalSettings({ mcp: { disabled: ["godot"], tools: { disabled: ["glm_web_search"] } } });
		try {
			const result = getDisabledTools(TEST_DIR);
			expect(result).toEqual(["glm_web_search"]);
		} finally {
			restore();
		}
	});
});

// ── isToolDisabled — glob 匹配 ──────────────────────────

describe("isToolDisabled — glob 匹配", () => {
	beforeEach(() => {
		resetTestDir();
	});
	afterEach(() => {
		cleanupTestDir();
	});

	it("精确匹配", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["godot_launch_editor"] } } });
		try {
			expect(isToolDisabled("godot_launch_editor", TEST_DIR)).toBe(true);
			expect(isToolDisabled("godot_run_project", TEST_DIR)).toBe(false);
		} finally {
			restore();
		}
	});

	it("glob * 匹配", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["godot_export_*"] } } });
		try {
			expect(isToolDisabled("godot_export_build", TEST_DIR)).toBe(true);
			expect(isToolDisabled("godot_export_list_presets", TEST_DIR)).toBe(true);
			expect(isToolDisabled("godot_run_project", TEST_DIR)).toBe(false);
		} finally {
			restore();
		}
	});

	it("多个 * 通配符", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["godot_*_editor"] } } });
		try {
			expect(isToolDisabled("godot_launch_editor", TEST_DIR)).toBe(true);
			expect(isToolDisabled("godot_game_bridge_uninstall", TEST_DIR)).toBe(false);
		} finally {
			restore();
		}
	});

	it("混合精确和 glob", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["godot_export_*", "godot_launch_editor"] } } });
		try {
			expect(isToolDisabled("godot_export_build", TEST_DIR)).toBe(true);
			expect(isToolDisabled("godot_launch_editor", TEST_DIR)).toBe(true);
			expect(isToolDisabled("godot_run_project", TEST_DIR)).toBe(false);
		} finally {
			restore();
		}
	});

	it("无禁用时全部通过", () => {
		const restore = mockGlobalSettings({});
		try {
			expect(isToolDisabled("godot_anything", TEST_DIR)).toBe(false);
		} finally {
			restore();
		}
	});

	it("项目级 enabled 覆盖全局 disabled", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["godot_export_*"] } } });
		try {
			createProjectSettings(TEST_DIR, { mcp: { tools: { enabled: ["godot_export_*"] } } });
			expect(isToolDisabled("godot_export_build", TEST_DIR)).toBe(false);
		} finally {
			restore();
		}
	});

	it("特殊字符在模式中被正确转义", () => {
		const restore = mockGlobalSettings({ mcp: { tools: { disabled: ["code_graph_pi-core_*"] } } });
		try {
			// "-" 不是 glob 特殊字符，应该精确匹配
			expect(isToolDisabled("code_graph_pi-core_semantic_code_search", TEST_DIR)).toBe(true);
			expect(isToolDisabled("code_graph_pi_core_semantic_code_search", TEST_DIR)).toBe(false);
		} finally {
			restore();
		}
	});
});
