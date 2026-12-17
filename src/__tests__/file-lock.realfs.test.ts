import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// 真实文件系统回归（不 mock node:fs）——守一条 Windows + Node 的实际行为：
// rmSync(recursive) 对含非 ASCII 字符的空目录返回成功却不删除；rmdirSync 正常。
// 记忆文件名 kw 段格式要求含中文，锁路径 100% 落入该情形。mock 测试守不住这类缺陷。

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
		// 修复前必红：rmSync(recursive) 对该路径静默无效，锁目录残留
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
