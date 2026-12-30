/**
 * 备份与轮转 / listBackups 测试（自 settings-backup.test.ts 拆出，settings-backup-integrity §2b.1）
 *
 * 用例内容逐字未动（标题与断言保持），仅按主题内聚搬家：patchSettingsSectionWithBackup
 * 的备份创建 / 轮转 / 时间戳行为 + listBackups 列表读取。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-backup-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup, listBackups } = await import("../settings-backup");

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

	// ── patchSettingsSectionWithBackup：备份与轮转 ─────────

	describe("patchSettingsSectionWithBackup", () => {
		it("修改后自动创建备份", () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });

			const result = patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: 8000 },
				{ distillThreshold: 5000, agingThreshold: 20 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			expect(result.config.distillThreshold).toBe(8000);
			expect(result.config.agingThreshold).toBe(20); // defaults 填充
			expect(existsSync(TEST_BACKUP_DIR)).toBe(true);
			expect(countBackups()).toBe(1);

			// 备份内容应该是修改前的值
			const backupFiles = readdirSync(TEST_BACKUP_DIR).filter((f) => f.endsWith(".json"));
			const backupContent = JSON.parse(readFileSync(join(TEST_BACKUP_DIR, backupFiles[0]), "utf-8"));
			expect(backupContent.context.distillThreshold).toBe(5000);
		});

		it("多次修改产生多个备份", async () => {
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

			expect(countBackups()).toBe(2);
		});

		it("超过 maxBackups 时清理旧备份", async () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });

			for (let i = 0; i < 5; i++) {
				patchSettingsSectionWithBackup(
					"context",
					{ distillThreshold: 5000 + i },
					{ distillThreshold: 5000 },
					{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, maxBackups: 3 },
				);
				await new Promise((r) => setTimeout(r, 10));
			}

			expect(countBackups()).toBe(3);
		});

		it("备份目录不存在时自动创建", () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });
			expect(existsSync(TEST_BACKUP_DIR)).toBe(false);

			patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: 8000 },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			expect(existsSync(TEST_BACKUP_DIR)).toBe(true);
		});

		it("备份文件名包含时间戳", () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });

			patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: 8000 },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			const files = readdirSync(TEST_BACKUP_DIR).filter((f) => f.endsWith(".json"));
			expect(files.length).toBe(1);
			expect(files[0]).toMatch(/^settings\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}/);
		});

		it("backup: false 跳过备份创建", () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });

			patchSettingsSectionWithBackup(
				"context",
				{ distillThreshold: 8000 },
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);

			expect(countBackups()).toBe(0);
			expect(readTestSettings().context.distillThreshold).toBe(8000);
		});

		it("空 patch 不修改配置值但正常写入", () => {
			writeTestSettings({ context: { distillThreshold: 5000 } });

			const result = patchSettingsSectionWithBackup(
				"context",
				{},
				{ distillThreshold: 5000 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			expect(result.config.distillThreshold).toBe(5000);
			expect(readTestSettings().context.distillThreshold).toBe(5000);
			// 空修改也会备份（安全起见）
			expect(countBackups()).toBe(1);
		});
	});

	// ── listBackups ──────────────────────────────────

	describe("listBackups", () => {
		it("返回备份列表（按时间倒序）", async () => {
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

			const backups = listBackups({ backupDir: TEST_BACKUP_DIR });
			expect(backups.length).toBe(2);
			// 最新的在前
			expect(backups[0].timestamp > backups[1].timestamp).toBe(true);
		});

		it("无备份时返回空数组", () => {
			const backups = listBackups({ backupDir: TEST_BACKUP_DIR });
			expect(backups).toEqual([]);
		});

		it("备份目录不存在时返回空数组", () => {
			const backups = listBackups({ backupDir: "/nonexistent/path" });
			expect(backups).toEqual([]);
		});
	});
});
