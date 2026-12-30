/**
 * rollbackSettings 基础行为测试（恢复 / 无备份抛错 / 备份保留 / 轮转边界）
 *
 * settings-backup-integrity §2b.1：新契约四用例拆至 settings-backup-rollback-contract.test.ts，
 * 本文件保留基础 7 用例（用例内容逐字未动，标题与断言保持，仅主题内聚整理）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-rollback-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup, rollbackSettings, listBackups } = await import("../settings-backup");

const { writeTestSettings, readTestSettings, cleanupTestDir, countBackups } = createBackupTestkit({
	testDir: TEST_DIR,
	settingsPath: TEST_SETTINGS,
	backupDir: TEST_BACKUP_DIR,
});

// ── rollbackSettings（自 settings-backup.test.ts 拆入）──────────

describe("rollbackSettings", () => {
	beforeEach(() => {
		cleanupTestDir();
		mkdirSync(TEST_DIR, { recursive: true });
	});
	afterEach(() => {
		cleanupTestDir();
	});

	it("恢复到最近一次备份", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		expect(readTestSettings().context.distillThreshold).toBe(8000);

		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		expect(readTestSettings().context.distillThreshold).toBe(5000);
	});

	it("无备份时抛错", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });
		expect(() => rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR })).toThrow(/无可用备份/);
	});

	it("回滚后备份仍在（已恢复的备份不销毁）", async () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		// 备份文件名毫秒级（formatTimestamp = toISOString）：与上一次 createBackup 隔开，防同毫秒同名覆盖（全量并发时曾复现 expected 3 to be 2）
		await new Promise((r) => setTimeout(r, 10));
		expect(countBackups()).toBe(1);

		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		// 被恢复的备份（5000 那份）不销毁；恢复前当前态（8000）自动入备份 → 共 2 份
		expect(countBackups()).toBe(2);
		const restoredBackup = listBackups({ backupDir: TEST_BACKUP_DIR })[1];
		expect(existsSync(restoredBackup.path)).toBe(true);
		expect(JSON.parse(readFileSync(restoredBackup.path, "utf-8")).context.distillThreshold).toBe(5000);
	});

	it("同一 index 连续两次回滚结果确定且快照数不减", async () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 6000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		await new Promise((r) => setTimeout(r, 10));
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 7000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		// 备份文件名毫秒级（formatTimestamp = toISOString）：与上一次 createBackup 隔开，防同毫秒同名覆盖（全量并发时曾复现 expected 3 to be 2）
		await new Promise((r) => setTimeout(r, 10));

		// 第一次回滚（index 0）：7000 → 6000，恢复前当前态 7000 自动入备份
		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		expect(readTestSettings().context.distillThreshold).toBe(6000);
		const countAfterFirst = countBackups();
		expect(countAfterFirst).toBe(3);

		await new Promise((r) => setTimeout(r, 10));
		// 第二次回滚（同 index 0）：恢复第一次恢复前自动备份的当前态 → 回到 7000，快照数不减
		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		expect(readTestSettings().context.distillThreshold).toBe(7000);
		expect(countBackups()).toBeGreaterThanOrEqual(countAfterFirst);
	});

	it("传 maxBackups 时恢复前备份触发轮转、目录保持上限份数", async () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		// 预置 3 份备份（5000→6000→7000→8000 的三次 patch，每次创建 1 份）
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 6000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		await new Promise((r) => setTimeout(r, 10));
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 7000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		await new Promise((r) => setTimeout(r, 10));
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		// 备份文件名毫秒级（formatTimestamp = toISOString）：与上一次 createBackup 隔开，防同毫秒同名覆盖（全量并发时曾复现 expected 3 to be 2）
		await new Promise((r) => setTimeout(r, 10));
		expect(countBackups()).toBe(3);

		// 恢复前备份当前态 → 4 份，rotateBackups 轮转到上限 2 份（删 2 份最旧）
		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, maxBackups: 2 });
		expect(countBackups()).toBe(2);
	});

	it("被恢复份为最旧且超限时被轮转清掉但本次恢复成功", async () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		// 预置 3 份备份（同上），目标 = index 2（最旧份）
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 6000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		await new Promise((r) => setTimeout(r, 10));
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 7000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		await new Promise((r) => setTimeout(r, 10));
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		// 备份文件名毫秒级（formatTimestamp = toISOString）：与上一次 createBackup 隔开，防同毫秒同名覆盖（全量并发时曾复现 expected 3 to be 2）
		await new Promise((r) => setTimeout(r, 10));
		expect(countBackups()).toBe(3);
		const oldestBackup = listBackups({ backupDir: TEST_BACKUP_DIR })[2];
		const oldestContent = readFileSync(oldestBackup.path, "utf-8");

		// 目标份内容先读入内存（readFileSync :75），恢复前备份 + 轮转（createBackup :80 / rotateBackups :81）
		// 删掉它不影响本次恢复——锁定 Design Note §5 回滚行的轮转边界注记
		const result = rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, index: 2, maxBackups: 2 });
		expect(readFileSync(TEST_SETTINGS, "utf-8")).toBe(oldestContent);
		expect(result.restoredFrom).toBe(oldestBackup.path);
		expect(existsSync(oldestBackup.path)).toBe(false);
		expect(countBackups()).toBe(2);
	});

	it("回滚不影响备份目录外的文件", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });
		// 在备份目录外创建一个文件
		const extraFile = join(TEST_DIR, "other-file.json");
		writeFileSync(extraFile, '{"test": true}');

		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);

		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });

		expect(existsSync(extraFile)).toBe(true);
		expect(JSON.parse(readFileSync(extraFile, "utf-8")).test).toBe(true);
	});
});
