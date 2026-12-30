/**
 * patchSettingsSectionWithBackup 校验与合并语义测试（自 settings-backup.test.ts 拆出，§2b.1）
 *
 * 用例内容逐字未动（标题与断言保持），仅按主题内聚搬家：类型校验开关 /
 * undefined 与 null 的 patch 语义 / defaults 嵌套对象校验边界。
 */
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-backup-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup } = await import("../settings-backup");

const { writeTestSettings, readTestSettings, cleanupTestDir } = createBackupTestkit({
	testDir: TEST_DIR,
	settingsPath: TEST_SETTINGS,
	backupDir: TEST_BACKUP_DIR,
});

describe("settings-backup", () => {
	beforeEach(() => {
		cleanupTestDir();
		mkdirSync(TEST_DIR, { recursive: true });
	});
	afterEach(() => {
		cleanupTestDir();
	});

	// ── patchSettingsSectionWithBackup：校验与合并语义 ─────

	describe("patchSettingsSectionWithBackup", () => {
		it("类型校验不通过时返回错误但不写入", () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });

			const result = patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: "wrong-type" as any },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: true },
			);

			expect(result.errors.length).toBeGreaterThan(0);
			expect(result.errors[0].key).toBe("distillThreshold");
			// settings.json 不应该被修改
			expect(readTestSettings().context.distillThreshold).toBe(5000);
		});

		it("validate: false 跳过类型校验", () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });

			const result = patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: "skip-validation" as any },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
			);

			expect(result.errors).toEqual([]);
			expect(readTestSettings().context.distillThreshold).toBe("skip-validation");
		});

		it("patch 值为 undefined 时跳过该 key", () => {
			writeTestSettings({ context: { distillThreshold: 5000, agingThreshold: 20 } });

			patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: undefined },
				{ distillThreshold: 5000, agingThreshold: 20 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			// undefined 不应该覆盖现有值
			const settings = readTestSettings();
			expect(settings.context.distillThreshold).toBe(5000);
			expect(settings.context.agingThreshold).toBe(20);
		});

		it("patch 值为 null 时被类型校验拦截（null !== number）", () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });

			const result = patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: null as any },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			// null 被校验拦截 — 类型不匹配（null vs number）
			expect(result.errors.length).toBeGreaterThan(0);
			expect(readTestSettings().context.distillThreshold).toBe(5000);
		});

		it("patch 值为 null 且 validate:false 时正常写入 null", () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });

			patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: null as any },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
			);

			expect(readTestSettings().context.distillThreshold).toBeNull();
		});

		it("defaults 中有嵌套对象时不深度校验", () => {
			writeTestSettings({});

			const result = patchSettingsSectionWithBackup(
				"mcp",
				{ disabled: ["server-a"] },
				{ disabled: [] as string[] },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			expect(result.errors).toEqual([]);
			expect(result.config.disabled).toEqual(["server-a"]);
		});
	});
});
