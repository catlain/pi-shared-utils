/**
 * 泛型约束放宽回归测试（10.2）
 *
 * 配置 API 的泛型 T 已从 Record<string, any|unknown> 放宽为 object，
 * 使 interface 形配置类型（无 index signature）可以直通四个公开函数。
 *
 * 本文件以 interface 直传的方式调用这些函数：
 *   - T extends object（当前签名）→ tsc 通过
 *   - T extends Record<string, unknown|any>（旧签名）→ tsc 报错（interface 缺 index signature）
 * 由此证明本测试真的卡在约束上：改回旧约束时 tsc 必须失败，且错误落在本文件。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── 沙箱隔离（vi.hoisted 在模块 import 前执行，与 project-config.test.ts 同形态）──
vi.hoisted(() => {
	// 每个测试文件独立沙箱（uuid 对每个文件的模块实例唯一），
	// 防止消费方并行 vitest 时多文件并发写同一沙箱 settings.json 竞态
	const uniq = require("node:crypto").randomUUID().slice(0, 8);
	process.env.PI_AGENT_DIR = require("node:path").join(require("node:os").tmpdir(), `pi-shared-utils-generic-${uniq}`);
});

import { SETTINGS_PATH } from "../paths";
import { getSettingsSection, patchSettingsSection } from "../settings";
import { getEffectiveConfig } from "../project-config";
import { patchSettingsSectionWithBackup } from "../settings-backup";

// ── interface 形配置类型（关键：interface 不能赋给 Record<string, unknown>，缺 index signature）──

interface AppConfig {
	threshold: number;
	name: string;
	tags: string[];
}

interface BackupConfig {
	maxSize: number;
	rotate: boolean;
}

const APP_DEFAULTS: AppConfig = { threshold: 100, name: "app", tags: ["a"] };
const BACKUP_DEFAULTS: BackupConfig = { maxSize: 10, rotate: true };

// ── 沙箱路径 ────────────────────────────────────────────

const SANDBOX_AGENT_DIR = process.env.PI_AGENT_DIR as string;
const REAL_AGENT_DIR = join(homedir(), ".pi", "agent");
const TEST_DIR = join(SANDBOX_AGENT_DIR, "generic-test");
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "backups");

// ── 测试辅助 ────────────────────────────────────────────

function assertSandbox() {
	mkdirSync(SANDBOX_AGENT_DIR, { recursive: true });
	if (!SETTINGS_PATH.startsWith(SANDBOX_AGENT_DIR) || SETTINGS_PATH.startsWith(REAL_AGENT_DIR)) {
		throw new Error(
			`沙箱失效：SETTINGS_PATH=${SETTINGS_PATH} 未落在沙箱 ${SANDBOX_AGENT_DIR} 内（真实全局目录=${REAL_AGENT_DIR}）。测试已中止以防覆写真实 settings.json`,
		);
	}
}

function writeGlobalSettings(content: Record<string, unknown>) {
	assertSandbox();
	writeFileSync(SETTINGS_PATH, JSON.stringify(content, null, 2));
}

function readGlobalSettings(): Record<string, any> {
	if (!existsSync(SETTINGS_PATH)) return {};
	return JSON.parse(readFileSync(SETTINGS_PATH, "utf-8"));
}

function createProjectSettings(dir: string, content: Record<string, unknown>) {
	const piDir = join(dir, ".pi");
	mkdirSync(piDir, { recursive: true });
	writeFileSync(join(piDir, "settings.json"), JSON.stringify(content, null, 2));
}

function cleanupTestDir() {
	if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

// ── 测试 ─────────────────────────────────────────────────

afterAll(() => {
	rmSync(SANDBOX_AGENT_DIR, { recursive: true, force: true });
});

beforeEach(() => {
	cleanupTestDir();
	// 清残留的沙箱全局 settings.json：上一用例写入的 section（如 app.threshold=200）
	// 不在 TEST_DIR 下，会污染「section 不存在时全取 defaults」的断言
	rmSync(SETTINGS_PATH, { force: true });
	mkdirSync(TEST_DIR, { recursive: true });
});
afterEach(() => {
	cleanupTestDir();
});

describe("interface 形配置类型直通配置 API（泛型约束放宽回归）", () => {
	describe("getSettingsSection", () => {
		it("interface 直传：全局覆盖 defaults，缺失字段回填", () => {
			writeGlobalSettings({ app: { threshold: 200 } });

			const cfg = getSettingsSection<AppConfig>("app", APP_DEFAULTS);

			expect(cfg.threshold).toBe(200);
			expect(cfg.name).toBe("app"); // defaults 回填
			expect(cfg.tags).toEqual(["a"]);
		});

		it("interface 直传：section 不存在时全取 defaults", () => {
			assertSandbox();
			const cfg = getSettingsSection<AppConfig>("app", APP_DEFAULTS);
			expect(cfg).toEqual(APP_DEFAULTS);
		});
	});

	describe("patchSettingsSection", () => {
		it("interface 直传：patch 写入文件并返回合并结果", () => {
			writeGlobalSettings({ app: { threshold: 100, name: "app", tags: ["a"] } });

			const result = patchSettingsSection<AppConfig>("app", { threshold: 300 }, APP_DEFAULTS);

			expect(result.threshold).toBe(300);
			expect(result.name).toBe("app");
			// 持久化到沙箱 settings.json
			expect(readGlobalSettings().app.threshold).toBe(300);
			expect(readGlobalSettings().app.name).toBe("app");
		});
	});

	describe("getEffectiveConfig", () => {
		it("interface 直传：defaults → 全局 → 项目级三层合并 + sources", () => {
			writeGlobalSettings({ app: { threshold: 200 } });
			const projectDir = join(TEST_DIR, "proj");
			createProjectSettings(projectDir, { app: { threshold: 400 } });

			const { config, sources } = getEffectiveConfig<AppConfig>("app", APP_DEFAULTS, projectDir);

			expect(config.threshold).toBe(400); // 项目级最优先
			expect(config.name).toBe("app"); // defaults 填充
			expect(sources.threshold).toBe("project");
			expect(sources.name).toBe("default");
		});
	});

	describe("patchSettingsSectionWithBackup", () => {
		it("interface 直传：显式路径 patch + 备份 + defaults 合并", () => {
			writeFileSync(TEST_SETTINGS, JSON.stringify({ backup: { maxSize: 10 } }));

			const result = patchSettingsSectionWithBackup<BackupConfig>(
				"backup",
				{ maxSize: 20 },
				BACKUP_DEFAULTS,
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			expect(result.config.maxSize).toBe(20);
			expect(result.config.rotate).toBe(true); // defaults 填充
			expect(result.errors).toEqual([]);
			expect(existsSync(TEST_BACKUP_DIR)).toBe(true);
			// 备份内容是修改前的值
			const backupFile = require("node:fs").readdirSync(TEST_BACKUP_DIR).find((f: string) => f.endsWith(".json"));
			const backup = JSON.parse(readFileSync(join(TEST_BACKUP_DIR, backupFile), "utf-8"));
			expect(backup.backup.maxSize).toBe(10);
		});
	});
});
