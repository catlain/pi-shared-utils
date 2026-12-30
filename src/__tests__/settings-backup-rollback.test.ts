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

	it("恢复前备份当前态（回滚本身可回滚）", async () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		// 备份文件名毫秒级：与上一次 createBackup 隔开，防同毫秒同名覆盖
		await new Promise((r) => setTimeout(r, 10));

		// 当前态 = 8000；回滚到 5000
		const result = rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		expect(readTestSettings().context.distillThreshold).toBe(5000);

		// 最新快照 = 恢复前的当前态（8000），与返回值 previousBackupPath 一致
		const latest = listBackups({ backupDir: TEST_BACKUP_DIR })[0];
		expect(JSON.parse(readFileSync(latest.path, "utf-8")).context.distillThreshold).toBe(8000);
		expect(result.previousBackupPath).toBe(latest.path);
		expect(result.restoredFrom).not.toBe(latest.path);
	});

	it("恒经文件锁（回滚写回发生在锁回调内）", async () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		// 备份文件名毫秒级：与上一次 createBackup 隔开，防同毫秒同名覆盖
		await new Promise((r) => setTimeout(r, 10));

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

// ── rollbackSettings（自 settings-backup.test.ts 拆入）──────────

describe("rollbackSettings", () => {
	beforeEach(() => {
		cleanupTestDir();
		mkdirSync(TEST_DIR, { recursive: true });
	});
	afterEach(() => {
		cleanupTestDir();
	});

	it("恢复到最近一次备份", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		expect(readTestSettings().context.distillThreshold).toBe(8000);

		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		expect(readTestSettings().context.distillThreshold).toBe(5000);
	});

	it("无备份时抛错", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });
		expect(() => rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR })).toThrow(/无可用备份/);
	});

	it("回滚后备份仍在（已恢复的备份不销毁）", async () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		// 备份文件名毫秒级（formatTimestamp = toISOString）：与上一次 createBackup 隔开，防同毫秒同名覆盖（全量并发时曾复现 expected 3 to be 2）
		await new Promise((r) => setTimeout(r, 10));
		expect(countBackups()).toBe(1);

		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		// 被恢复的备份（5000 那份）不销毁；恢复前当前态（8000）自动入备份 → 共 2 份
		expect(countBackups()).toBe(2);
		const restoredBackup = listBackups({ backupDir: TEST_BACKUP_DIR })[1];
		expect(existsSync(restoredBackup.path)).toBe(true);
		expect(JSON.parse(readFileSync(restoredBackup.path, "utf-8")).context.distillThreshold).toBe(5000);
	});

	it("同一 index 连续两次回滚结果确定且快照数不减", async () => {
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
		// 备份文件名毫秒级（formatTimestamp = toISOString）：与上一次 createBackup 隔开，防同毫秒同名覆盖（全量并发时曾复现 expected 3 to be 2）
		await new Promise((r) => setTimeout(r, 10));

		// 第一次回滚（index 0）：7000 → 6000，恢复前当前态 7000 自动入备份
		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		expect(readTestSettings().context.distillThreshold).toBe(6000);
		const countAfterFirst = countBackups();
		expect(countAfterFirst).toBe(3);

		await new Promise((r) => setTimeout(r, 10));
		// 第二次回滚（同 index 0）：恢复第一次恢复前自动备份的当前态 → 回到 7000，快照数不减
		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });
		expect(readTestSettings().context.distillThreshold).toBe(7000);
		expect(countBackups()).toBeGreaterThanOrEqual(countAfterFirst);
	});

	it("传 maxBackups 时恢复前备份触发轮转、目录保持上限份数", async () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		// 预置 3 份备份（5000→6000→7000→8000 的三次 patch，每次创建 1 份）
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
		await new Promise((r) => setTimeout(r, 10));
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		// 备份文件名毫秒级（formatTimestamp = toISOString）：与上一次 createBackup 隔开，防同毫秒同名覆盖（全量并发时曾复现 expected 3 to be 2）
		await new Promise((r) => setTimeout(r, 10));
		expect(countBackups()).toBe(3);

		// 恢复前备份当前态 → 4 份，rotateBackups 轮转到上限 2 份（删 2 份最旧）
		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, maxBackups: 2 });
		expect(countBackups()).toBe(2);
	});

	it("被恢复份为最旧且超限时被轮转清掉但本次恢复成功", async () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });

		// 预置 3 份备份（同上），目标 = index 2（最旧份）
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
		await new Promise((r) => setTimeout(r, 10));
		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);
		// 备份文件名毫秒级（formatTimestamp = toISOString）：与上一次 createBackup 隔开，防同毫秒同名覆盖（全量并发时曾复现 expected 3 to be 2）
		await new Promise((r) => setTimeout(r, 10));
		expect(countBackups()).toBe(3);
		const oldestBackup = listBackups({ backupDir: TEST_BACKUP_DIR })[2];
		const oldestContent = readFileSync(oldestBackup.path, "utf-8");

		// 目标份内容先读入内存（readFileSync :75），恢复前备份 + 轮转（createBackup :80 / rotateBackups :81）
		// 删掉它不影响本次恢复——锁定 Design Note §5 回滚行的轮转边界注记
		const result = rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR, index: 2, maxBackups: 2 });
		expect(readFileSync(TEST_SETTINGS, "utf-8")).toBe(oldestContent);
		expect(result.restoredFrom).toBe(oldestBackup.path);
		expect(existsSync(oldestBackup.path)).toBe(false);
		expect(countBackups()).toBe(2);
	});

	it("回滚不影响备份目录外的文件", () => {
		writeTestSettings({ context: { distillThreshold: 5000 } });
		// 在备份目录外创建一个文件
		const extraFile = join(TEST_DIR, "other-file.json");
		writeFileSync(extraFile, '{"test": true}');

		patchSettingsSectionWithBackup(
			"context",
			{ distillThreshold: 8000 },
			{ distillThreshold: 5000 },
			{ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR },
		);

		rollbackSettings({ settingsPath: TEST_SETTINGS, backupDir: TEST_BACKUP_DIR });

		expect(existsSync(extraFile)).toBe(true);
		expect(JSON.parse(readFileSync(extraFile, "utf-8")).test).toBe(true);
	});
});
