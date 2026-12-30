/**
 * 备份内容与写入格式测试（自 settings-backup-advanced.test.ts 拆出，settings-backup-integrity §2b.1）
 *
 * 用例内容逐字未动（标题与断言保持），仅按主题内聚搬家：备份 JSON 与修改前
 * 深度一致 / 写入格式合法性与换行结尾。
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-adv-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup, listBackups } = await import("../settings-backup");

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

	// ── 备份内容完整性 ──────────────────────────

	describe("备份内容完整性", () => {
		it("备份的 JSON 与修改前深度一致", () => {
			const original = {
				context: { threshold: 100, name: "test" },
				deep: { nested: { value: [1, 2, 3] } },
			};
			writeTestSettings(original);

			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 200 },
				{ threshold: 100 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			const backupFiles = readdirSync(TEST_BACKUP_DIR).filter((f) => f.endsWith(".json"));
			const backupContent = JSON.parse(readFileSync(join(TEST_BACKUP_DIR, backupFiles[0]), "utf-8"));

			expect(backupContent).toEqual(original);
		});

		it("两次备份内容分别对应各自修改前的状态", async () => {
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

			// 最新备份（index 0）应该是第二次修改前的状态
			const backup0 = JSON.parse(readFileSync(backups[0].path, "utf-8"));
			expect(backup0.context.threshold).toBe(200);

			// 旧备份（index 1）应该是第一次修改前的状态
			const backup1 = JSON.parse(readFileSync(backups[1].path, "utf-8"));
			expect(backup1.context.threshold).toBe(100);
		});
	});

	// ── 写入格式验证 ──────────────────────────────

	describe("写入格式验证", () => {
		it("写入的 JSON 格式合法且包含所有字段", () => {
			writeTestSettings({ context: { threshold: 100 } });

			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 200, name: "测试" },
				{ threshold: 100, name: "" },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);

			const raw = readFileSync(TEST_SETTINGS, "utf-8");
			const parsed = JSON.parse(raw);
			expect(parsed.context.threshold).toBe(200);
			expect(parsed.context.name).toBe("测试");
		});

		it("写入后 settings.json 以换行结尾", () => {
			writeTestSettings({ context: { threshold: 100 } });

			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 200 },
				{ threshold: 100 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);

			const raw = readFileSync(TEST_SETTINGS, "utf-8");
			expect(raw.endsWith("\n")).toBe(true);
		});
	});
});
