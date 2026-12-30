/**
 * listBackups 备份目录读取错误显式化测试（BackupDirReadError）
 *
 * 对应 change settings-backup-integrity §1（1.2 / 1.3）：
 *   - 1.2 三用例：EACCES 显式抛错 / 目录真空维持「无可用备份」/ ENOENT 竞态返回空数组
 *   - 1.3 两用例：rotateBackups 上抛 / patchSettingsSectionWithBackup 显式失败且目标文件不写
 *
 * 独立成文件原因：settings-backup-rollback.test.ts 已 334 行，本文件纯新增会触
 * shepherd 300 行编辑阈值（先例：settings-rollback-doc-truth 批 C 5.4 同款处理）。
 *
 * EACCES 注入形态：Windows 下 chmod 不产生 EACCES，经 vi.mock("node:fs") 部分替换
 * readdirSync（ESM namespace 不可 spyOn，透传包装 + 用例内 mockImplementation 定向
 * 注入 + finally 恢复透传）。全部用例显式传临时目录，不触真实 ~/.pi/agent/**。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// readdirSync 透传包装（真实实现不变），供备份目录读失败用例定向注入
vi.mock("node:fs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs")>();
	return { ...actual, readdirSync: vi.fn(actual.readdirSync) };
});

const TEST_DIR = join(tmpdir(), `pi-settings-readerr-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup, rollbackSettings, listBackups } = await import("../settings-backup");
const { rotateBackups } = await import("../settings-backup-rollback");

// ── 测试辅助 ────────────────────────────────────────────

function writeTestSettings(content: Record<string, any>) {
	mkdirSync(TEST_DIR, { recursive: true });
	writeFileSync(TEST_SETTINGS, JSON.stringify(content, null, 2));
}

function cleanupTestDir() {
	if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

/** 定向注入 readdirSync 失败（指定 errno code），返回恢复透传的清理函数（finally 调用） */
function injectReaddirFailure(code: string, message: string): () => void {
	vi.mocked(readdirSync).mockImplementation(() => {
		throw Object.assign(new Error(message), { code });
	});
	return () => {
		vi.mocked(readdirSync).mockRestore();
	};
}

// ── 测试 ─────────────────────────────────────────────────

describe("listBackups 读取错误显式化（settings-backup-integrity §1）", () => {
	beforeEach(() => {
		cleanupTestDir();
		mkdirSync(TEST_DIR, { recursive: true });
	});
	afterEach(() => {
		cleanupTestDir();
	});

	it("readdirSync 抛 EACCES 时 rollbackSettings 显式抛 BackupDirReadError（非「无可用备份」）", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });
		mkdirSync(TEST_BACKUP_DIR, { recursive: true }); // 目录存在 → existsSync 守卫通过 → 进入 readdirSync
		const restore = injectReaddirFailure("EACCES", "EACCES: permission denied");
		try {
			let caught: unknown;
			try {
				rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
			} catch (e) {
				caught = e;
			}
			const err = caught as Error & { name?: string };
			expect(err).toBeInstanceOf(Error);
			expect(err.name).toBe("BackupDirReadError");
			expect(err.message).toContain(TEST_BACKUP_DIR);
			expect(err.message).toContain("EACCES");
			expect(err.message).not.toContain("无可用备份");
		} finally {
			restore();
		}
	});

	it("目录真空维持抛「无可用备份」（既有行为回归锁定）", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });
		// TEST_BACKUP_DIR 不存在（beforeEach 只建 TEST_DIR）
		expect(() => rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR })).toThrow(
			`无可用备份：${TEST_BACKUP_DIR}`,
		);
	});

	it("ENOENT 竞态：listBackups 返回空数组不抛、rollbackSettings 抛「无可用备份」", () => {
		mkdirSync(TEST_BACKUP_DIR, { recursive: true }); // existsSync 通过后 readdirSync 才被注入 ENOENT
		writeTestSettings({ context: { distillThreshold: 5000 } });
		const restore = injectReaddirFailure("ENOENT", "ENOENT: no such file or directory");
		try {
			expect(listBackups({ backupDir: TEST_BACKUP_DIR })).toEqual([]);
			expect(() => rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR })).toThrow(
				`无可用备份：${TEST_BACKUP_DIR}`,
			);
		} finally {
			restore();
		}
	});

	it("备份目录读失败时 rotateBackups 上抛 BackupDirReadError（listBackups 透传）", () => {
		mkdirSync(TEST_BACKUP_DIR, { recursive: true });
		const restore = injectReaddirFailure("EACCES", "EACCES: permission denied");
		try {
			let caught: unknown;
			try {
				rotateBackups(TEST_BACKUP_DIR, 10);
			} catch (e) {
				caught = e;
			}
			const err = caught as Error & { name?: string };
			expect(err).toBeInstanceOf(Error);
			expect(err.name).toBe("BackupDirReadError");
			expect(err.message).toContain(TEST_BACKUP_DIR);
		} finally {
			restore();
		}
	});

	it("备份目录读失败时 patchSettingsSectionWithBackup 显式失败且目标文件不被写入", () => {
		// 前提：目标 settings.json 已存在且备份未禁用（走备份步才读备份目录）
		writeTestSettings({ context: { distillThreshold: 5000 } });
		const before = readFileSync(TEST_SETTINGS, "utf-8");
		const restore = injectReaddirFailure("EACCES", "EACCES: permission denied");
		try {
			let caught: unknown;
			try {
				patchSettingsSectionWithBackup(
					"context",
					{ distillThreshold: 8000 },
					{ distillThreshold: 5000 },
					{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
				);
			} catch (e) {
				caught = e;
			}
			const err = caught as Error & { name?: string };
			expect(err).toBeInstanceOf(Error);
			expect(err.name).toBe("BackupDirReadError");
			expect(err.message).toContain(TEST_BACKUP_DIR);
			// 目标文件不被写入（备份步抛错 → 锁内写回不执行）
			expect(readFileSync(TEST_SETTINGS, "utf-8")).toBe(before);
		} finally {
			restore();
		}
	});
});
