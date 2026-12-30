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
import { getEffectiveConfig } from "../project-config";
import { createProjectTestkit } from "./project-config-testkit";

const { TEST_DIR, createProjectSettings, assertSandbox, resetTestDir, cleanupTestDir, removeSandbox } = createProjectTestkit({
	testDirName: "pi-shared-utils-test",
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

	describe("getEffectiveConfig", () => {
		it("无项目配置时返回默认值", () => {
			const defaults = { threshold: 5000, enabled: true };
			const result = getEffectiveConfig("nonexistent-section", defaults, TEST_DIR);
			expect(result.config.threshold).toBe(5000);
			expect(result.config.enabled).toBe(true);
		});

		it("项目配置覆盖默认值", () => {
			createProjectSettings(TEST_DIR, {
				"test-cfg-override": { distillThreshold: 8000 },
			});

			const defaults = { distillThreshold: 5000, agingThreshold: 20 };
			const result = getEffectiveConfig("test-cfg-override", defaults, TEST_DIR);
			expect(result.config.distillThreshold).toBe(8000);
			expect(result.config.agingThreshold).toBe(20);
			expect(result.sources.distillThreshold).toBe("project");
		});

		it("嵌套对象 deep merge", () => {
			createProjectSettings(TEST_DIR, {
				retry: { provider: { timeoutMs: 120000 } },
			});

			const defaults = {
				enabled: true,
				maxRetries: 3,
				provider: { timeoutMs: 600000, maxRetries: 2 },
			};
			const result = getEffectiveConfig("retry", defaults, TEST_DIR);
			expect(result.config.provider.timeoutMs).toBe(120000);
			expect(result.config.provider.maxRetries).toBe(2);
			expect(result.config.enabled).toBe(true);
		});
	});

	describe("数组合并策略", () => {
		it("默认：数组字段被项目级替换", () => {
			createProjectSettings(TEST_DIR, {
				test: { items: [4, 5, 6] },
			});

			const defaults = { items: [1, 2, 3] };
			const result = getEffectiveConfig("test", defaults, TEST_DIR);
			expect(result.config.items).toEqual([4, 5, 6]);
		});

		it("concatMerge 策略：数组字段做追加而非替换", () => {
			createProjectSettings(TEST_DIR, {
				shepherd: {
					rules: [{ comment: "项目规则", hook: "tool_call", tool: "bash", action: "notify", reason: "test" }],
				},
			});

			const defaults = {
				rules: [{ comment: "全局规则", hook: "tool_call", tool: "bash", action: "block", reason: "test" }],
			};
			const result = getEffectiveConfig("shepherd", defaults, TEST_DIR, {
				arrayMerge: "concat",
			});
			// 全局 + 项目 追加
			expect(result.config.rules).toHaveLength(2);
			expect(result.config.rules[0].comment).toBe("全局规则");
			expect(result.config.rules[1].comment).toBe("项目规则");
		});

		it("concatMerge 策略：无项目级配置时不改变数组", () => {
			const defaults = {
				rules: [{ comment: "唯一规则" }],
			};
			const result = getEffectiveConfig("shepherd", defaults, TEST_DIR, {
				arrayMerge: "concat",
			});
			expect(result.config.rules).toHaveLength(1);
			expect(result.config.rules[0].comment).toBe("唯一规则");
		});
	});

	describe("deepMerge 边界情况", () => {
		it("source 中 null 值覆盖 target", () => {
			createProjectSettings(TEST_DIR, {
				test: { enabled: null },
			});

			const defaults = { enabled: true, name: "test" };
			const result = getEffectiveConfig("test", defaults, TEST_DIR);
			expect(result.config.enabled).toBeNull();
			expect(result.config.name).toBe("test");
		});

		it("数组 concat 时 target 无该字段则直接用 source 数组", () => {
			createProjectSettings(TEST_DIR, {
				test: { items: [1, 2] },
			});

			const defaults = { name: "test" } as Record<string, unknown>;
			const result = getEffectiveConfig("test", defaults, TEST_DIR, { arrayMerge: "concat" });
			expect((result.config as Record<string, unknown>).items).toEqual([1, 2]);
		});

		it("深层嵌套三层合并", () => {
			createProjectSettings(TEST_DIR, {
				deep: { level1: { level2: { level3: "deep" } } },
			});

			const defaults = {
				level1: { level2: { level3: "default", extra: true } },
			};
			const result = getEffectiveConfig("deep", defaults, TEST_DIR);
			expect(result.config.level1.level2.level3).toBe("deep");
			expect(result.config.level1.level2.extra).toBe(true);
		});

		it("source 中原始类型值覆盖 target 的对象", () => {
			createProjectSettings(TEST_DIR, {
				test: { config: "simple" },
			});

			const defaults = { config: { nested: true, depth: 3 } };
			const result = getEffectiveConfig("test", defaults, TEST_DIR);
			expect(result.config.config).toBe("simple");
		});
	});
});
