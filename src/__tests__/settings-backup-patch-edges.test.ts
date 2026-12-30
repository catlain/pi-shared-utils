/**
 * patchSettingsSectionWithBackup 文件与 section 边缘测试（自 settings-backup.test.ts 拆出，§2b.1）
 *
 * 用例内容逐字未动（标题与断言保持），仅按主题内聚搬家：settings.json 不存在 /
 * 非法 JSON / section 增补与其他 section 隔离。
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-backup-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup } = await import("../settings-backup");

const { writeTestSettings, readTestSettings, cleanupTestDir, countBackups } = createBackupTestkit({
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

	// ── patchSettingsSectionWithBackup：文件与 section 边缘 ─

	describe("patchSettingsSectionWithBackup", () => {
		it("settings.json 不存在时创建新文件", () => {
			// 不写 settings.json，让它不存在
			expect(existsSync(TEST_SETTINGS)).toBe(false);

			const result = patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: 8000 },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			expect(result.config.distillThreshold).toBe(8000);
			expect(existsSync(TEST_SETTINGS)).toBe(true);
			expect(readTestSettings().context.distillThreshold).toBe(8000);
			// 不存在时不创建备份（没有东西可备份）
			expect(countBackups()).toBe(0);
		});

		it("settings.json 内容是非法 JSON 时当作空对象处理", () => {
			mkdirSync(TEST_DIR, { recursive: true });
			writeFileSync(TEST_SETTINGS, "{ broken json !!!");

			const result = patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: 8000 },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			// 不崩溃，当作空对象处理
			expect(result.config.distillThreshold).toBe(8000);
		});

		it("section 不存在时新增 section", () => {
			writeTestSettings({ other: { foo: 1 } });

			const result = patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: 8000 },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			expect(result.config.distillThreshold).toBe(8000);
			const settings = readTestSettings();
			expect(settings.context.distillThreshold).toBe(8000);
			expect(settings.other.foo).toBe(1); // 其他 section 不受影响
		});

		it("保留其他 section 不受影响", () => {
			writeTestSettings({
				other: { foo: 1 },
				context: { distillThreshold: 5000 },
			});

			patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: 8000 },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			expect(readTestSettings().other.foo).toBe(1);
		});
	});
});
