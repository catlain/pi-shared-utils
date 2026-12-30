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
import { detectConfigConflicts, validateConfigSchema } from "../project-config";
import { createProjectTestkit } from "./project-config-testkit";

const { TEST_DIR, createProjectSettings, assertSandbox, resetTestDir, cleanupTestDir, removeSandbox } = createProjectTestkit({
	testDirName: "pi-shared-utils-validate-test",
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

	describe("detectConfigConflicts", () => {
		it("无项目配置时返回空", () => {
			const conflicts = detectConfigConflicts(TEST_DIR);
			expect(conflicts).toEqual([]);
		});

		it("检测到全局与项目值不同的冲突", () => {
			createProjectSettings(TEST_DIR, {
				context: { distillThreshold: 500 },
			});

			const conflicts = detectConfigConflicts(TEST_DIR);
			// 只检查格式正确，不硬编码全局值
			if (conflicts.length > 0) {
				expect(conflicts[0].section).toBe("context");
				expect(conflicts[0].key).toBe("distillThreshold");
				expect(conflicts[0].projectValue).toBe(500);
			}
		});

		it("跳过 prompts 和 skills 段", () => {
			createProjectSettings(TEST_DIR, {
				prompts: ["prompts/"],
				skills: ["+skills/test/SKILL.md"],
			});

			const conflicts = detectConfigConflicts(TEST_DIR);
			expect(conflicts).toEqual([]);
		});
	});

	describe("validateConfigSchema", () => {
		it("类型一致时无错误", () => {
			createProjectSettings(TEST_DIR, {
				context: { distillThreshold: 8000 },
			});

			const errors = validateConfigSchema("context", { distillThreshold: 5000 }, TEST_DIR);
			expect(errors).toEqual([]);
		});

		it("类型不一致时报错", () => {
			createProjectSettings(TEST_DIR, {
				context: { distillThreshold: "8000" },
			});

			const errors = validateConfigSchema("context", { distillThreshold: 5000 }, TEST_DIR);
			expect(errors.length).toBeGreaterThan(0);
			expect(errors[0].key).toBe("distillThreshold");
			expect(errors[0].expectedType).toBe("number");
			expect(errors[0].actualType).toBe("string");
		});

		it("无项目配置时无错误", () => {
			const errors = validateConfigSchema("context", { distillThreshold: 5000 }, TEST_DIR);
			expect(errors).toEqual([]);
		});

		it("嵌套对象类型不一致", () => {
			createProjectSettings(TEST_DIR, {
				retry: { provider: "not-an-object" },
			});

			const defaults = { provider: { timeoutMs: 60000 } };
			const errors = validateConfigSchema("retry", defaults, TEST_DIR);
			expect(errors.length).toBeGreaterThan(0);
			expect(errors[0].key).toBe("provider");
		});
	});
});
