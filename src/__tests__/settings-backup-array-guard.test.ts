/**
 * patchSettingsSectionWithBackup 结构设防负例测试
 *
 * 覆盖 design D1/D2 的两向结构判定（fix-settings-array-patch）：
 *   判定①：section 是数组 ∧ patch 无操作键（对象 merge 会展开成 {"0": …}）→ 拒绝
 *   判定②：section 存在且非数组 ∧ patch 含操作键（数组操作会以 [] 为基线覆盖）→ 拒绝
 * 设防恒生效、不受 validate 开关控制；正确用法的正例见 settings-backup-array.test.ts。
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupTestkit } from "./settings-backup-testkit";

const TEST_DIR = join(tmpdir(), `pi-settings-array-guard-test-${process.pid}`);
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

// ── 结构设防：数组/对象互污染拒绝 ─────────────────────────────

describe("patchSettingsSectionWithBackup — 结构设防负例", () => {
	it("形态 A：单键数组值 patch（无操作键）→ 拒绝、不写盘、无备份", () => {
		writeTestSettings({ packages: ["npm:a", "npm:b"] });

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ packages: ["npm:new"] },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.errors.length).toBeGreaterThan(0);
		expect(result.backupPath).toBeUndefined();
		expect(readTestSettings()).toEqual({ packages: ["npm:a", "npm:b"] });
		expect(readdirSync(TEST_BACKUP_DIR)).toHaveLength(0);
	});

	it("形态 B：混合键 patch（无操作键）→ 拒绝、不写盘、无备份", () => {
		writeTestSettings({ extensions: ["npm:existing"] });

		const result = patchSettingsSectionWithBackup(
			"extensions",
			{ source: "x", extensions: ["+index.ts"] },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.errors.length).toBeGreaterThan(0);
		expect(result.backupPath).toBeUndefined();
		expect(readTestSettings()).toEqual({ extensions: ["npm:existing"] });
		expect(readdirSync(TEST_BACKUP_DIR)).toHaveLength(0);
	});

	it("形态 D：section 已污染成对象形态 + addItem → 拒绝、不写盘、原值不变", () => {
		const polluted = { "0": { source: "npm:x" }, "1": { source: "npm:y" } };
		writeTestSettings({ packages: polluted });

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ addItem: { source: "npm:z" } },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.errors.length).toBeGreaterThan(0);
		expect(result.backupPath).toBeUndefined();
		expect(readTestSettings()).toEqual({ packages: polluted });
		expect(readdirSync(TEST_BACKUP_DIR)).toHaveLength(0);
	});

	it("validate 关闭 + defaults 传 undefined：判定①（数组 section + 无操作键 patch）设防仍生效", () => {
		writeTestSettings({ packages: ["npm:a"] });

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ packages: ["npm:b"] },
			undefined as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.errors.length).toBeGreaterThan(0);
		expect(result.backupPath).toBeUndefined();
		expect(readTestSettings()).toEqual({ packages: ["npm:a"] });
		expect(readdirSync(TEST_BACKUP_DIR)).toHaveLength(0);
	});

	it("validate 关闭 + defaults 传 undefined：判定②（污染 section + addItem）设防仍生效", () => {
		const polluted = { "0": { source: "npm:x" } };
		writeTestSettings({ skills: polluted });

		const result = patchSettingsSectionWithBackup(
			"skills",
			{ addItem: { source: "npm:z" } },
			undefined as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		expect(result.errors.length).toBeGreaterThan(0);
		expect(result.backupPath).toBeUndefined();
		expect(readTestSettings()).toEqual({ skills: polluted });
		expect(readdirSync(TEST_BACKUP_DIR)).toHaveLength(0);
	});

	it("报错文案含四要素关键词（当前形态/拒绝原因/正确姿势/污染恢复）", () => {
		writeTestSettings({ packages: ["npm:a", "npm:b"] });

		const result = patchSettingsSectionWithBackup(
			"packages",
			{ packages: ["npm:new"] },
			[] as unknown as Record<string, unknown>,
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, validate: false },
		);

		const desc = result.errors[0]?.description ?? "";
		expect(desc).toContain("当前形态");
		expect(desc).toContain("拒绝原因");
		expect(desc).toContain("正确姿势");
		expect(desc).toContain("addItem");
		expect(desc).toContain("污染恢复");
		expect(desc).toContain("settings_rollback");
	});
});
