/**
 * patchSettingsSectionWithBackup 数组 addItem 测试
 *
 * 覆盖 addItem 正例：向空数组添加 / 向已有数组追加 / 对象按 source 去重 / 字符串精确去重。
 * removeItem / replaceItem 见 settings-backup-array-remove-replace.test.ts；
 * 备份创建、对象分支不受影响、错误形态拒绝见 settings-backup-array.test.ts 与 -guard.test.ts。
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-array-add-test-${process.pid}`);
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

describe("patchSettingsSectionWithBackup — 数组 addItem", () => {
	it("应向空数组添加元素", () => {
		writeTestSettings({ packages: [] });

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ addItem: { source: "git:github.com/catlain/pi-foo" } },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.config).toEqual([{ source: "git:github.com/catlain/pi-foo" }]);
		const written = readTestSettings();
		expect(written.packages).toEqual([{ source: "git:github.com/catlain/pi-foo" }]);
	});

	it("应向已有数组追加元素", () => {
		writeTestSettings({
			packages: [{ source: "git:github.com/catlain/pi-shepherd" }],
		});

		patchSettingsSectionWithBackup("packages", { addItem: { source: "git:github.com/catlain/pi-foo" } }, [] as unknown as Record<string, unknown>, {
			settingsPath: TEST_SETTINGS,
			backupDir: TEST_BACKUP_DIR,
			validate: false,
		});

		const written = readTestSettings();
		expect(written.packages).toHaveLength(2);
		expect(written.packages[1]).toEqual({ source: "git:github.com/catlain/pi-foo" });
	});

	it("addItem 为对象时用 source 字段去重，已存在则不重复添加", () => {
		writeTestSettings({
			packages: [{ source: "git:github.com/catlain/pi-shepherd" }],
		});

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ addItem: { source: "git:github.com/catlain/pi-shepherd" } },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.config).toHaveLength(1);
	});

	it("addItem 为字符串时精确去重", () => {
		writeTestSettings({
			packages: ["npm:pi-tool-display"],
		});

		const result = patchSettingsSectionWithBackup("packages", { addItem: "npm:pi-tool-display" }, [] as unknown as Record<string, unknown>, {
			settingsPath: TEST_SETTINGS,
			backupDir: TEST_BACKUP_DIR,
			validate: false,
		});

		expect(result.config).toHaveLength(1);
	});
});
