import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// 真实文件系统回归（不 mock node:fs）——守一条本机实测的 Windows + Node 行为：
// 直接传给 rmSync 的路径，叶名含非 ASCII 字符时失效，且分两档（本机 Node v24.11.0 / win32，
// .pi/tmp/mwfl-probe/rm-sync-nonascii-v4~v6.log 实测 226 次；机制未定、未报上游）：
//   短名（如「中文.lock」，6 个 UTF-16 单元）→ 返回成功但目标仍在（静默不删）
//   长名（如「残留锁.lock」，7+）→ 进程原生崩溃 0xC0000409，不可捕获、无 JS 栈
// rmdirSync / unlinkSync 对全部形态正常。记忆文件名 kw 段格式要求含中文且普遍较长，
// 锁路径落在崩溃档——这正是 memory_update 期间 pi 进程退出的根因。mock 测试守不住这类缺陷。

import { acquireLock, releaseLock, withFileLock } from "../file-lock";

let baseDir: string;

beforeEach(() => {
	baseDir = mkdtempSync(join(tmpdir(), "file-lock-real-"));
});

afterEach(() => {
	rmSync(baseDir, { recursive: true, force: true });
});

describe("file-lock on real filesystem", () => {
	it("releases lock after withFileLock returns (ASCII path)", () => {
		const target = join(baseDir, "memory.md");
		withFileLock(target, () => 1);
		expect(existsSync(`${target}.lock`)).toBe(false);
	});

	it("releases lock after withFileLock returns (CJK path)", () => {
		// 修复前：该叶名落在原生崩溃档，vitest worker 直接死（ERR_IPC_CHANNEL_CLOSED），非断言失败
		const target = join(baseDir, "topic--domain-估算回退,pitfall-虚高压缩.md");
		withFileLock(target, () => 1);
		expect(existsSync(`${target}.lock`)).toBe(false);
	});

	it("releaseLock removes a pre-existing lock dir (CJK path)", () => {
		const target = join(baseDir, "backlog-pool--domain-挂账池.md");
		acquireLock(target);
		expect(existsSync(`${target}.lock`)).toBe(true);
		releaseLock(target);
		expect(existsSync(`${target}.lock`)).toBe(false);
	});

	it("acquireLock clears a stale CJK lock and acquires", () => {
		// 模拟过时残留锁：手工建锁目录，mtime 设为过去
		const target = join(baseDir, "smoke--domain-记忆写入.md");
		const lockDir = `${target}.lock`;
		mkdirSync(lockDir);
		const past = new Date(Date.now() - 60_000);
		utimesSync(lockDir, past, past);

		expect(() => acquireLock(target)).not.toThrow();
		expect(existsSync(lockDir)).toBe(true);
		releaseLock(target);
		expect(existsSync(lockDir)).toBe(false);
	});

	it("releaseLock is a no-op when lock dir is absent", () => {
		const target = join(baseDir, "absent.md");
		expect(() => releaseLock(target)).not.toThrow();
	});

	it("withFileLock releases lock even when fn throws (CJK path)", () => {
		const target = join(baseDir, "throwing--domain-异常.md");
		expect(() =>
			withFileLock(target, () => {
				throw new Error("boom");
			}),
		).toThrow("boom");
		expect(existsSync(`${target}.lock`)).toBe(false);
	});
});
