/**
 * 文件锁（与 pi 的 proper-lockfile 兼容）
 *
 * proper-lockfile 用 mkdir 创建 .lock 目录做互斥，我们复用同一机制。
 * 锁文件路径 = `${filePath}.lock`（目录），过时判断 = mtime > 10s。
 *
 * 这样 shared-utils 的写入和 pi 的 SettingsManager 不会竞态覆盖。
 */

import { mkdirSync, rmdirSync, statSync } from "node:fs";

/**
 * 删除锁目录（恒为空目录，mkdirSync 创建后无写入）。
 *
 * 用 rmdirSync 而非 rmSync(recursive)：Windows 上 rmSync(recursive) 对含非 ASCII 字符
 * （如中文）的目录名会返回成功却不删除——锁目录因此永久残留，后续同路径取锁全部超时。
 * 记忆文件名的 kw 段格式要求含中文，该路径 100% 触发。rmdirSync 对同一目录正常。
 * 锁不存在时 rmdirSync 抛 ENOENT，按「已被清理」吞掉（与原 releaseLock 语义一致）。
 */
function removeLockDir(lockDir: string): void {
	try {
		rmdirSync(lockDir);
	} catch {
		// 锁已不存在（ENOENT）或暂时删不掉（EBUSY / ENOTEMPTY：目录被占用）——均不抛。
		// 删不掉的锁会成为过时锁，由下次 acquireLock 的过时分支重试清除。
		// releaseLock 在 withFileLock 的 finally 内执行，此处抛出会吞掉 fn() 的返回值或异常。
	}
}

const LOCK_STALE_MS = 10_000;
const LOCK_MAX_ATTEMPTS = 50;
const LOCK_RETRY_DELAY_MS = 20;

export function acquireLock(filePath: string): void {
	const lockDir = `${filePath}.lock`;
	for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
		try {
			mkdirSync(lockDir);
			return; // 获锁成功
		} catch (err: unknown) {
			if (!(err instanceof Error) || (err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
			// 锁被占 — 检查是否过时
			try {
				const stat = statSync(lockDir);
				if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
					// 过时锁，强制删除后重试（删除失败走下方 catch：视为仍被占用，继续重试）
					removeLockDir(lockDir);
					continue;
				}
			} catch {
				// 锁刚好被释放，重试
				continue;
			}
			// 锁仍有效，等待后重试
			const start = Date.now();
			while (Date.now() - start < LOCK_RETRY_DELAY_MS) {
				// 同步等待（和 pi 的 SettingsManager 一致）
			}
		}
	}
	// 结构化标识 name: "FileLockTimeoutError"：供消费方按 name 精确判定（跨副本免疫，
	// class 子类的 instanceof 在多副本环境会失效）。message 逐字符保持既有整句——
	// 既有断言面与消费方的文案判定（includes 兜底）都锚在它上面。
	throw Object.assign(new Error(`无法获取文件锁: ${lockDir}（尝试 ${LOCK_MAX_ATTEMPTS} 次后超时）`), {
		name: "FileLockTimeoutError",
	});
}

export function releaseLock(filePath: string): void {
	removeLockDir(`${filePath}.lock`);
}

export function withFileLock<T>(filePath: string, fn: () => T): T {
	acquireLock(filePath);
	try {
		return fn();
	} finally {
		releaseLock(filePath);
	}
}

/**
 * 判定一个错误是否为文件锁超时错误（单源 helper，双通道判定）。
 *
 * ① 精确通道：`name === "FileLockTimeoutError"` —— 本模块 1.13.0+ 抛出的超时错误带此结构化标识；
 * ② 兜底通道：message 含既有文案「无法获取文件锁」 —— 兼容簇内残留的旧版副本抛出的
 *    无 name 同文案错误（旧副本消费新判定时仍命中，行为与升级前一致）。
 *
 * 非 Error 输入（字符串 / null 等）一律返回 false。
 */
export function isLockTimeoutError(err: unknown): boolean {
	return err instanceof Error && (err.name === "FileLockTimeoutError" || err.message.includes("无法获取文件锁"));
}
