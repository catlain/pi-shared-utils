/**
 * rollbackSettings 新契约测试（默认路径 / index 越界 / 恢复前备份 / 恒经锁）
 *
 * 从 settings-backup.test.ts 拆分（该文件超 shepherd 500 行阈值），
 * 对应 change settings-rollback-doc-truth §5.4 的 ②③④⑥ 四条新增用例。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// withFileLock 透传包装（真实实现不变，行为零影响），供「恒经锁」用例断言写入时机
vi.mock("../file-lock", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../file-lock")>();
	return { ...actual, withFileLock: vi.fn(actual.withFileLock) };
});

const TEST_DIR = join(tmpdir(), `pi-settings-rollback-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { patchSettingsSectionWithBackup, rollbackSettings, listBackups } = await import("../settings-backup");
const { withFileLock } = await import("../file-lock");

// ── 测试辅助 ────────────────────────────────────────────

function writeTestSettings(content: Record<string, any>) {
	mkdirSync(TEST_DIR, { recursive: true });
	writeFileSync(TEST_SETTINGS, JSON.stringify(content, null, 2));
}

function readTestSettings(): Record<string, any> {
	if (!existsSync(TEST_SETTINGS)) return {};
	return JSON.parse(readFileSync(TEST_SETTINGS, "utf-8"));
}

function cleanupTestDir() {
	if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

function countBackups(): number {
	if (!existsSync(TEST_BACKUP_DIR)) return 0;
	return readdirSync(TEST_BACKUP_DIR).filter((f) => f.endsWith(".json")).length;
}

// ── 测试 ─────────────────────────────────────────────────

describe("rollbackSettings 新契约（settings-rollback-capability）", () => {
	beforeEach(() => {
		cleanupTestDir();
		mkdirSync(TEST_DIR, { recursive: true });
	});
	afterEach(() => {
		cleanupTestDir();
	});

	it("不传参走默认路径（PI_AGENT_DIR 覆盖语义）", async () => {
		const origEnv = process.env.PI_AGENT_DIR;
		vi.resetModules();
		process.env.PI_AGENT_DIR = TEST_DIR;
		try {
			// env 先行再 resetModules + 动态 import：paths 常量模块加载时固化，
			// 新实例的默认 settingsPath = TEST_DIR/settings.json、backupDir = TEST_DIR/settings-backup
			const mod = await import("../settings-backup");
			writeTestSettings({ context: { distillThreshold: 5000 } });

			mod.patchSettingsSectionWithBackup("context", { distillThreshold: 8000 }, { distillThreshold: 5000 }, {});
			expect(existsSync(TEST_BACKUP_DIR)).toBe(true);

			mod.rollbackSettings();
			expect(readTestSettings().context.distillThreshold).toBe(5000);
		} finally {
			if (origEnv === undefined) delete process.env.PI_AGENT_DIR;
			else process.env.PI_AGENT_DIR = origEnv;
			vi.resetModules();
		}
	});

	it("index 越界抛错含请求索引与可用总数", async () => {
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

		// 共 2 份快照，请求 index 5
		expect(() =>
			rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, index: 5 }),
		).toThrow(/备份索引 5 不存在，共 2 个/);
	});

	it("恢复前备份当前态（回滚本身可回滚）", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);

		// 当前态 = 8000；回滚到 5000
		const result = rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		expect(readTestSettings().context.distillThreshold).toBe(5000);

		// 最新快照 = 恢复前的当前态（8000），与返回值 previousBackupPath 一致
		const latest = listBackups({ backupDir: TEST_BACKUP_DIR })[0];
		expect(JSON.parse(readFileSync(latest.path, "utf-8")).context.distillThreshold).toBe(8000);
		expect(result.previousBackupPath).toBe(latest.path);
		expect(result.restoredFrom).not.toBe(latest.path);
	});

	it("恒经文件锁（回滚写回发生在锁回调内）", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);

		let wroteInsideLock = false;
		// 先 patch（走透传真实锁）再注册 Once → 只拦截 rollback 的那次锁调用
		vi.mocked(withFileLock).mockImplementationOnce((path, fn) => {
			expect(path).toBe(TEST_SETTINGS);
			// 回调执行前文件仍是当前态 8000；执行后已写回备份内容 5000 → 写入发生在回调内
			expect(readFileSync(TEST_SETTINGS, "utf-8")).toContain("8000");
			fn();
			expect(readFileSync(TEST_SETTINGS, "utf-8")).toContain("5000");
			wroteInsideLock = true;
		});

		try {
			rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		} finally {
			vi.mocked(withFileLock).mockRestore();
		}

		expect(wroteInsideLock).toBe(true);
		expect(readTestSettings().context.distillThreshold).toBe(5000);
		// 锁已释放，无残留
		expect(existsSync(`${TEST_SETTINGS}.lock`)).toBe(false);
	});
});
