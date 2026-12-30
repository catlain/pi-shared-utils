/**
 * 并发写入与冲突检测测试（自 settings-backup-advanced.test.ts 拆出，settings-backup-integrity §2b.1）
 *
 * 用例内容逐字未动（标题与断言保持），仅按主题内聚搬家：快速连续 patch 的
 * 加锁保护 / 等锁期间外部修改保留 / detectConfigConflicts 集成。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-adv-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup } = await import("../settings-backup");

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

	// ── 并发写入与竞态保护 ────────────────────────

	describe("并发写入与竞态保护", () => {
		it("快速连续 patch 不同 section 不丢数据", () => {
			writeTestSettings({ context: { threshold: 100 }, shepherd: { maxWarnings: 5 } });

			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 200 },
				{ threshold: 100 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);
			patchSettingsSectionWithBackup(
				"shepherd",
				{ maxWarnings: 10 },
				{ maxWarnings: 5 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);

			const settings = readTestSettings();
			expect(settings.context.threshold).toBe(200);
			expect(settings.shepherd.maxWarnings).toBe(10);
		});

		it("加锁后重读最新数据 — 保留等锁期间外部修改", () => {
			writeTestSettings({ context: { threshold: 100 } });

			// 第一次 patch
			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 200 },
				{ threshold: 100 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);

			// 模拟外部进程修改：直接写文件加一个新 section
			const externalData = { ...readTestSettings(), externalSection: { addedByOther: true } };
			writeFileSync(TEST_SETTINGS, JSON.stringify(externalData, null, 2));

			// 第二次 patch 应该保留外部添加的 section
			patchSettingsSectionWithBackup(
				"shepherd",
				{ maxWarnings: 3 },
				{ maxWarnings: 5 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);

			const settings = readTestSettings();
			expect(settings.context.threshold).toBe(200);
			expect(settings.shepherd.maxWarnings).toBe(3);
			expect(settings.externalSection.addedByOther).toBe(true);
		});

		it("3 个 section 快速连续 patch 全部保留", () => {
			writeTestSettings({
				context: { threshold: 100 },
				shepherd: { maxWarnings: 5 },
				mcp: { disabled: [] },
			});

			patchSettingsSectionWithBackup(
				"context",
				{ threshold: 200 },
				{ threshold: 100 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);
			patchSettingsSectionWithBackup(
				"shepherd",
				{ maxWarnings: 10 },
				{ maxWarnings: 5 },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);
			patchSettingsSectionWithBackup(
				"mcp",
				{ disabled: ["server-a"] },
				{ disabled: [] as string[] },
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, backup: false },
			);

			const settings = readTestSettings();
			expect(settings.context.threshold).toBe(200);
			expect(settings.shepherd.maxWarnings).toBe(10);
			expect(settings.mcp.disabled).toEqual(["server-a"]);
		});
	});

	// ── detectConflicts 集成 ──────────────────────

	describe("detectConflicts 集成", () => {
		it("返回全局与项目级冲突列表", async () => {
			const { detectConfigConflicts } = await import("../project-config");

			// 创建一个临时项目级配置
			const projectDir = join(TEST_DIR, "project");
			const projectSettingsDir = join(projectDir, ".pi");
			mkdirSync(projectSettingsDir, { recursive: true });

			// 项目级覆盖全局配置（同 key 不同值）
			writeFileSync(join(projectSettingsDir, "settings.json"), JSON.stringify({ context: { threshold: 999 } }));

			// detectConfigConflicts 读全局 SETTINGS_PATH，项目级 threshold=999 和全局不同
			const conflicts = detectConfigConflicts(projectDir);

			// 可能检测到项目级的 context.threshold (999) 和全局不同
			// 注意：这个测试依赖真实全局配置内容，所以只验证 API 不崩溃
			expect(Array.isArray(conflicts)).toBe(true);
		});
	});
});
