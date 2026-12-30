/**
 * patchSettingsSectionWithBackup 数组 removeItem / replaceItem 测试
 *
 * 覆盖「按匹配改数组」的两个操作键正例：对象按 source 匹配 / 字符串精确匹配 / 匹配不到不动。
 * addItem 见 settings-backup-array-add.test.ts；
 * 备份创建、对象分支不受影响、错误形态拒绝见 settings-backup-array.test.ts 与 -guard.test.ts。
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-array-remove-replace-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup } = await import("../settings-backup");

// 测试辅助（单源化：settings-backup-testkit，§2b.1；tab 缩进为 array 系原行为）
const { writeTestSettings } = createBackupTestkit({
	testDir: TEST_DIR,
	settingsPath: TEST_SETTINGS,
	backupDir: TEST_BACKUP_DIR,
	writeIndent: "\t",
});

beforeEach(() => {
	mkdirSync(TEST_DIR, { recursive: true });
	mkdirSync(TEST_BACKUP_DIR, { recursive: true });
});

afterEach(() => {
	rmSync(TEST_DIR, { recursive: true, force: true });
});

// ── removeItem：从数组删除元素 ─────────────────────────────

describe("patchSettingsSectionWithBackup — 数组 removeItem", () => {
	it("应按 source 字段匹配删除对象元素", () => {
		writeTestSettings({
			packages: [{ source: "git:github.com/catlain/pi-shepherd" }, { source: "git:github.com/catlain/pi-foo" }],
		});

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ removeItem: { source: "git:github.com/catlain/pi-foo" } },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.config).toEqual([{ source: "git:github.com/catlain/pi-shepherd" }]);
	});

	it("应按字符串精确匹配删除", () => {
		writeTestSettings({
			packages: ["npm:pi-tool-display", "npm:pi-foo"],
		});

		const result = patchSettingsSectionWithBackup("packages", { removeItem: "npm:pi-foo" }, [] as unknown as Record<string, unknown>, {
			settingsPath: TEST_SETTINGS,
			backupDir: TEST_BACKUP_DIR,
			validate: false,
		});

		expect(result.config).toEqual(["npm:pi-tool-display"]);
	});

	it("removeItem 匹配不到时不应修改数组", () => {
		writeTestSettings({
			packages: [{ source: "git:github.com/catlain/pi-shepherd" }],
		});

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ removeItem: { source: "git:github.com/catlain/nonexistent" } },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.config).toHaveLength(1);
	});
});

// ── replaceItem：替换数组中匹配的元素 ─────────────────────────

describe("patchSettingsSectionWithBackup — 数组 replaceItem", () => {
	it("应按 source 匹配并替换整个对象元素", () => {
		writeTestSettings({
			packages: [
				{ source: "git:github.com/catlain/pi-usage-stats" }, // 旧格式（字符串被修前）
			],
		});

		const result = patchSettingsSectionWithBackup(
			"packages",
			{
				replaceItem: {
					match: { source: "git:github.com/catlain/pi-usage-stats" },
					replacement: { source: "git:github.com/catlain/pi-usage-stats", extensions: ["+index.ts"] },
				},
			},
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.config).toEqual([{ source: "git:github.com/catlain/pi-usage-stats", extensions: ["+index.ts"] }]);
	});

	it("应按字符串精确匹配并替换", () => {
		writeTestSettings({
			packages: ["npm:old-package"],
		});

		const result = patchSettingsSectionWithBackup(
			"packages",
			{
				replaceItem: {
					match: "npm:old-package",
					replacement: { source: "npm:new-package" },
				},
			},
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.config).toEqual([{ source: "npm:new-package" }]);
	});

	it("replaceItem 匹配不到时不应修改数组", () => {
		writeTestSettings({
			packages: [{ source: "git:github.com/catlain/pi-shepherd" }],
		});

		const result = patchSettingsSectionWithBackup(
			"packages",
			{
				replaceItem: {
					match: { source: "git:github.com/catlain/nonexistent" },
					replacement: { source: "git:github.com/catlain/something" },
				},
			},
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.config).toEqual([{ source: "git:github.com/catlain/pi-shepherd" }]);
	});
});
