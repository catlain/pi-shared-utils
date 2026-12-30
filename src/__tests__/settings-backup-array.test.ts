/**
 * patchSettingsSectionWithBackup 数组操作的不变量测试
 *
 * 覆盖跨操作键的不变量：数组操作必建备份 / 对象分支不受数组契约影响。
 * 操作键正例按语义拆到：settings-backup-array-add.test.ts（addItem）、
 * settings-backup-array-remove-replace.test.ts（removeItem / replaceItem）；
 * 错误形态拒绝（两向结构设防）见 settings-backup-array-guard.test.ts。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-array-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup } = await import("../settings-backup");

// 测试辅助（单源化：settings-backup-testkit，§2b.1；tab 缩进 + 无缺省读为 array 系原行为）
const { writeTestSettings, readTestSettings } = createBackupTestkit({
	testDir: TEST_DIR,
	settingsPath: TEST_SETTINGS,
	backupDir: TEST_BACKUP_DIR,
	writeIndent: "\t",
	strictRead: true,
});

beforeEach(() => {
	mkdirSync(TEST_DIR, { recursive: true });
	mkdirSync(TEST_BACKUP_DIR, { recursive: true });
});

afterEach(() => {
	rmSync(TEST_DIR, { recursive: true, force: true });
});

// ── 创建备份 ─────────────────────────────────────────

describe("patchSettingsSectionWithBackup — 数组操作应创建备份", () => {
	it("addItem 应创建备份", () => {
		writeTestSettings({ packages: [] });

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ addItem: { source: "git:github.com/catlain/pi-foo" } },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);

		expect(result.backupPath).toBeDefined();
		expect(existsSync(result.backupPath!)).toBe(true);
	});

	it("removeItem 应创建备份", () => {
		writeTestSettings({ packages: [{ source: "git:github.com/catlain/pi-foo" }] });

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ removeItem: { source: "git:github.com/catlain/pi-foo" } },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);

		expect(result.backupPath).toBeDefined();
	});
});

// ── 对象 section 保持不变 ─────────────────────────────────

describe("patchSettingsSectionWithBackup — 对象操作不受影响", () => {
	it("对象 merge 仍然正常工作", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		const result = patchSettingsSectionWithBackup(
			"context",
			{ processorThreshold: 3000 },
			{ distillThreshold: 8000, processorThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.config).toEqual({ distillThreshold: 5000, processorThreshold: 3000 });
	});
});
