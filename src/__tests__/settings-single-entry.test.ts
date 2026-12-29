/**
 * settings.json 写入唯一入口回归测试（change: settings-write-single-entry）
 *
 * ① 旧写入接口（patchSettingsSection / setSettingsValue）经 barrel 仍按签名导出（@deprecated 仅 JSDoc 标注，运行时无痕迹，故无行为断言）
 * ② 锁路径回归：对象 patch 命中 withFileLock 且写入生效
 * ③ else 拉平回归：数组 patch 与对象 patch 各命中 withFileLock 一次——settingsPath 单点解析恒经锁，无缺省直写分支
 *
 * 纪律：所有 patchSettingsSectionWithBackup 调用显式传 { settingsPath } 指向临时目录，
 * backupDir 缺省由 settingsPath 目录派生（同样落在临时目录），不触碰真实 ~/.pi/agent/settings.json。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as barrel from "../index";
import * as fileLock from "../file-lock";

const TEST_DIR = join(tmpdir(), `pi-settings-single-entry-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup } = await import("../settings-backup");

// ── 测试辅助 ────────────────────────────────────────────

interface X {
	a: number;
}

function writeTestSettings(content: Record<string, unknown>): void {
	mkdirSync(TEST_DIR, { recursive: true });
	writeFileSync(TEST_SETTINGS, JSON.stringify(content, null, 2));
}

function readTestSettings(): Record<string, any> {
	if (!existsSync(TEST_SETTINGS)) return {};
	return JSON.parse(readFileSync(TEST_SETTINGS, "utf-8"));
}

function cleanupTestDir(): void {
	if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

// ── 测试 ─────────────────────────────────────────────────

describe("settings-single-entry", () => {
	beforeEach(() => {
		cleanupTestDir();
		mkdirSync(TEST_DIR, { recursive: true });
	});
	afterEach(() => {
		cleanupTestDir();
		vi.restoreAllMocks();
	});

	// ── ① 旧写入接口经 barrel 的 @deprecated 宣示 ────────

	describe("deprecated exports via barrel", () => {
		it("patchSettingsSection / setSettingsValue 依签名函数对象存在（无行为断言）", () => {
			expect(barrel.patchSettingsSection).toBeTypeOf("function");
			expect(barrel.setSettingsValue).toBeTypeOf("function");
			expect(barrel.patchSettingsSection.name).toBe("patchSettingsSection");
			expect(barrel.setSettingsValue.name).toBe("setSettingsValue");
		});
	});

	// ── ② 锁路径回归 ─────────────────────────────────────

	describe("lock path", () => {
		it("对象 patch 命中 withFileLock 且写入生效", () => {
			writeTestSettings({});
			const spy = vi.spyOn(fileLock, "withFileLock");

			const result = patchSettingsSectionWithBackup<X>(
				"x",
				{ a: 1 },
				{ a: 0 } as X,
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);

			expect(spy).toHaveBeenCalledTimes(1);
			expect(spy).toHaveBeenCalledWith(TEST_SETTINGS, expect.any(Function));
			expect(result.config.a).toBe(1);
			expect(readTestSettings().x).toEqual({ a: 1 });
		});
	});

	// ── ③ else 拉平回归（恒经锁，无缺省直写分支） ────────

	describe("else-flattened regression", () => {
		it("数组 patch 与对象 patch 各命中 withFileLock 一次（spy 恒为 real 实现）", () => {
			writeTestSettings({ pkgs: [{ source: "a" }, { source: "b" }] });

			// spy 恒为 real：先存原始引用，mockImplementation 调原始实现
			const realWithFileLock = fileLock.withFileLock;
			const spy = vi
				.spyOn(fileLock, "withFileLock")
				.mockImplementation((filePath: string, fn: () => any) => realWithFileLock(filePath, fn));

			// 第一次：数组 patch（带操作键 addItem，section 当前值为数组；defaults = section 内容缺省值，照现有 settings-backup-array-add.test.ts 形态）
			patchSettingsSectionWithBackup(
				"pkgs",
				{ addItem: { source: "c" } },
				[] as unknown as Record<string, unknown>,
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);
			expect(spy).toHaveBeenCalledTimes(1);
			expect(readTestSettings().pkgs).toEqual([{ source: "a" }, { source: "b" }, { source: "c" }]);

			// 第二次：对象 patch（defaults = section 内容缺省值）
			patchSettingsSectionWithBackup<X>(
				"y",
				{ a: 2 },
				{ a: 0 } as X,
				{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
			);
			expect(spy).toHaveBeenCalledTimes(2);
			expect(readTestSettings().y).toEqual({ a: 2 });
		});
	});
});
