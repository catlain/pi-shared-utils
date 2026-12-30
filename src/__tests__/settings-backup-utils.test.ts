/**
 * createBackup 同毫秒碰撞保护 + parseTimestamp 序号后缀兼容测试
 *
 * 对应 change settings-backup-integrity §2（2.2）：
 *   - ① 同毫秒两次 createBackup 产生两份快照（时钟锁定，碰撞分支确定执行）
 *   - ② 序号后缀解析（-2 / -10 两位数序号档与无后缀同款时间）
 *   - ③ 混合目录排序（listBackups 时间倒序、序号不参与时间还原）
 *   - ④ 序号递增语义（同一时刻三次调用，第三份 -3）
 *
 * 时钟锁定：只 fake Date（vi.useFakeTimers({ toFake: ["Date"] })），
 * SHALL NOT fake setTimeout——测试目录既有 await new Promise(setTimeout) 时序
 * 保护点，fake 定时器会使其挂起。全部用例显式传临时目录，不触真实 ~/.pi/agent/**。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TEST_DIR = join(tmpdir(), `pi-settings-utils-test-${process.pid}`);
const TEST_SETTINGS = join(TEST_DIR, "settings.json");
const TEST_BACKUP_DIR = join(TEST_DIR, "settings-backup");

const { createBackup, parseTimestamp } = await import("../settings-backup-utils");
const { listBackups } = await import("../settings-backup-rollback");

// ── 测试辅助 ────────────────────────────────────────────

function writeTestSettings(content: Record<string, any>) {
	mkdirSync(TEST_DIR, { recursive: true });
	writeFileSync(TEST_SETTINGS, JSON.stringify(content, null, 2));
}

function cleanupTestDir() {
	if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

/** 锁定系统时钟到固定时刻（只 fake Date，不 fake setTimeout） */
function lockClock(iso: string) {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date(iso));
}

const TS_ISO = "2026-12-30T12:00:00.123Z";
const TS_NAME = "2026-12-30T12-00-00-123Z"; // formatTimestamp 后形态（24 字符）

// ── 测试 ─────────────────────────────────────────────────

describe("createBackup 同毫秒碰撞保护（settings-backup-integrity §2）", () => {
	beforeEach(() => {
		cleanupTestDir();
		mkdirSync(TEST_DIR, { recursive: true });
	});

	afterEach(() => {
		vi.useRealTimers();
		cleanupTestDir();
	});

	it("①同毫秒两次 createBackup：两份文件名不同、内容一致、均被 listBackups 列出", () => {
		lockClock(TS_ISO);
		writeTestSettings({ theme: "dark" });

		const first = createBackup(TEST_SETTINGS, TEST_BACKUP_DIR);
		const second = createBackup(TEST_SETTINGS, TEST_BACKUP_DIR);

		// 文件名形态：先写入者无后缀、后写入者 -2 序号后缀（碰撞分支确被执行的判据）
		expect(first).toContain(`settings.${TS_NAME}.json`);
		expect(second).toContain(`settings.${TS_NAME}-2.json`);
		expect(first).not.toBe(second);

		// 内容一致
		expect(readFileSync(first, "utf-8")).toBe(readFileSync(second, "utf-8"));

		// 均被 listBackups 列出
		const backups = listBackups({ backupDir: TEST_BACKUP_DIR });
		expect(backups.map((b) => b.path).sort()).toEqual([first, second].sort());
	});

	it("②parseTimestamp 序号后缀：-2 / -10 解析出与无后缀同款时间", () => {
		const plain = parseTimestamp(`settings.${TS_NAME}.json`);
		const seq2 = parseTimestamp(`settings.${TS_NAME}-2.json`);
		const seq10 = parseTimestamp(`settings.${TS_NAME}-10.json`);

		expect(plain).not.toBeNull();
		expect(plain!.toISOString()).toBe(TS_ISO);
		expect(seq2?.getTime()).toBe(plain!.getTime());
		expect(seq10?.getTime()).toBe(plain!.getTime());
	});

	it("③混合目录排序：存量无后缀 + 序号后缀混存按时间倒序、序号不参与时间还原", () => {
		mkdirSync(TEST_BACKUP_DIR, { recursive: true });
		const oldName = "settings.2026-12-29T08-00-00-000Z.json";
		writeFileSync(join(TEST_BACKUP_DIR, oldName), "{}");
		writeFileSync(join(TEST_BACKUP_DIR, `settings.${TS_NAME}.json`), "{}");
		writeFileSync(join(TEST_BACKUP_DIR, `settings.${TS_NAME}-2.json`), "{}");
		writeFileSync(join(TEST_BACKUP_DIR, `settings.${TS_NAME}-10.json`), "{}");

		const backups = listBackups({ backupDir: TEST_BACKUP_DIR });
		const names = backups.map((b) => b.filename);

		// 同毫秒三份（无后缀 / -2 / -10）时间并列在前，旧无后缀最旧在最后（倒序正确）
		expect(names.slice(0, 3).sort()).toEqual(
			[`settings.${TS_NAME}.json`, `settings.${TS_NAME}-2.json`, `settings.${TS_NAME}-10.json`].sort(),
		);
		expect(names[3]).toBe(oldName);

		// 序号不参与时间还原：前三份 timestamp 均为真实时间
		for (const b of backups.slice(0, 3)) {
			expect(b.timestamp.getTime()).toBe(new Date(TS_ISO).getTime());
		}
		expect(backups[3].timestamp.getTime()).toBe(new Date("2026-12-29T08:00:00.000Z").getTime());
	});

	it("④序号递增语义：同一时刻三次调用，第三份用最小可用 n（-3）", () => {
		lockClock(TS_ISO);
		writeTestSettings({ theme: "dark" });

		const p1 = createBackup(TEST_SETTINGS, TEST_BACKUP_DIR);
		const p2 = createBackup(TEST_SETTINGS, TEST_BACKUP_DIR);
		const p3 = createBackup(TEST_SETTINGS, TEST_BACKUP_DIR);

		expect(p1).toContain(`settings.${TS_NAME}.json`);
		expect(p2).toContain(`settings.${TS_NAME}-2.json`);
		expect(p3).toContain(`settings.${TS_NAME}-3.json`);
	});
});
