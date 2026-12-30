/**
 * rollback 到指定备份测试（自 settings-backup-advanced.test.ts 拆出，settings-backup-integrity §2b.1）
 *
 * 用例内容逐字未动（标题与断言保持），仅按主题内聚搬家：默认恢复最近一份 /
 * 手动指定更早备份。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-adv-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup, rollbackSettings, listBackups } = await import("../settings-backup");

const { writeTestSettings, readTestSettings, cleanupTestDir } = createBackupTestkit({
	testDir: TEST_DIR,
	settingsPath: TEST_SETTINGS,
	backupDir: TEST_BACKUP_DIR,
});

describe("settings-backup 高级测试", () => {
	beforeEach(() => {
		cleanupTestDir();
		mkdirSync(TEST_DIR, { recursive: true });
	});
	afterEach(() => {
		cleanupTestDir();
	});

	// ── rollback 到指定备份 ────────────────────────

	describe("rollback 到指定备份", () => {
		it("默认恢复最近一份备份", async () => {
			writeTestSettings({ context: { threshold: 100 } });

			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 200 },
				{ threshold: 100 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);
			await new Promise((r) => setTimeout(r, 10));
			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 300 },
				{ threshold: 100 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			// 当前是 300，回滚应该恢复到 200（最近一份备份）
			rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
			expect(readTestSettings().context.threshold).toBe(200);
		});

		it("手动指定备份文件恢复到更早的状态", async () => {
			writeTestSettings({ context: { threshold: 100 } });

			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 200 },
				{ threshold: 100 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);
			await new Promise((r) => setTimeout(r, 10));
			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 300 },
				{ threshold: 100 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			const backups = listBackups({ backupDir: TEST_BACKUP_DIR });
			expect(backups.length).toBe(2);

			// 手动恢复到最早那份（threshold = 100）
			const oldestBackup = backups[backups.length - 1];
			const content = readFileSync(oldestBackup.path, "utf-8");
			writeFileSync(TEST_SETTINGS, content);

			expect(readTestSettings().context.threshold).toBe(100);
		});
	});
});
