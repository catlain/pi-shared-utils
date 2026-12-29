/**
 * settings.json 写入唯一入口回归测试（change: settings-write-single-entry）
 *
 * ① 旧写入接口（patchSettingsSection / setSettingsValue）经 barrel 仍按签名导出（@deprecated 仅 JSDoc 标注，运行时无痕迹，故无行为断言）
 * ② 锁路径回归：对象 patch 命中 withFileLock 且写入生效
 * ③ else 拉平回归：数组 patch 与对象 patch 各命中 withFileLock 一次——settingsPath 单点解析恒经锁，无缺省直写分支
 * ④ 静态断言（防回归，同型 env-and-status 测试⑤）：settings-backup.ts 源码无 falsy else 直写分支——
 *    spy 行为断言对 else 分支重现无检出力（else 直写不经过 withFileLock，spy 计数不减），故读源码文本直接断言
 *
 * 纪律：所有 patchSettingsSectionWithBackup 调用显式传 { settingsPath } 指向临时目录，
 * 纪律：所有 patchSettingsSectionWithBackup 调用显式传 { settingsPath } 指向临时目录，
 * backupDir 缺省由 settingsPath 目录派生（同样落在临时目录），不触碰真实 ~/.pi/agent/settings.json。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

		// ── ④ 静态断言：无 falsy else 直写分支（防回归） ────

		it("settings-backup.ts 源码无 falsy else 直写分支（读源码文本，同型 env-and-status 测试⑤）", () => {
			const src = readFileSync(resolve(__dirname, "../settings-backup.ts"), "utf-8");

			// 特征一：else 直写语句原文签名（151468e 已删的两处死代码——直写整个旧读对象 settings，
			// 现态锁内写回只允许写重读的 latest）
			expect(src).not.toMatch(/writeFull\(settingsPath,\s*settings\)/);

			// 特征二：falsy 守卫分支特征——settingsPath 单点解析恒有值
			// （options?.settingsPath ?? DEFAULT_SETTINGS_PATH），不应再有 if (settingsPath) 条件分支
			expect(src).not.toMatch(/if\s*\(\s*settingsPath\s*\)/);

			// 结构断言：withFileLock 恰 2 处（数组分支 + 对象分支），writeFull 恰 2 处，
			// 且每处 writeFull 都落在某个 withFileLock 之后（锁内重读→写回的回调体）
			const lockIdx = [...src.matchAll(/withFileLock\(/g)].map((m) => m.index);
			const writeIdx = [...src.matchAll(/writeFull\(/g)].map((m) => m.index);
			expect(lockIdx).toHaveLength(2);
			expect(writeIdx).toHaveLength(2);
			for (const wi of writeIdx) {
				expect(lockIdx.some((li) => li < wi)).toBe(true);
			}
		});
	});
});
