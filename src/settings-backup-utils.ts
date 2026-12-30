/**
 * settings-backup 内部工具函数
 *
 * 备份目录管理、时间戳格式化、文件读写等。
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// ── 常量 ─────────────────────────────────────────────────

/** 默认备份子目录名 */
export const DEFAULT_BACKUP_DIR_SUFFIX = "settings-backup";

// ── 内部工具 ─────────────────────────────────────────────

/** 格式化时间戳为文件名安全字符串（与原版行为一致） */
export function formatTimestamp(date: Date): string {
	return date.toISOString().replace(/[.:]/g, "-");
}

/** 从备份文件名解析时间戳（兼容同毫秒碰撞序号后缀：剥离尾部 -<纯数字> 序号段，序号不参与时间还原） */
export function parseTimestamp(filename: string): Date | null {
	const match = filename.match(/^settings\.(.+)\.json$/);
	if (!match) return null;
	let segment = match[1];
	// 定长时间戳段 24 字符（YYYY-MM-DDTHH:MM:SS.mmmZ 含 Z，:/. 替换为 - 后长度不变）；
	// 超长且尾部为 -<纯数字> 时剥离序号段（非数字不剥离，维持既有解析行为）
	if (segment.length > 24) {
		const seqMatch = segment.match(/-(\d+)$/);
		if (seqMatch) segment = segment.slice(0, -seqMatch[1].length - 1);
	}
	const isoStr = segment.replace(/-/g, (_m, offset) => {
		const _chars = match[1];
		if (offset === 4 || offset === 7) return "-";
		if (offset === 10) return "T";
		if (offset === 13 || offset === 16) return ":";
		if (offset === 19) return ".";
		return "-";
	});
	const d = new Date(isoStr);
	return Number.isNaN(d.getTime()) ? null : d;
}

/** 获取默认备份目录 */
export function getDefaultBackupDir(settingsPath: string): string {
	return settingsPath ? join(settingsPath, "..", DEFAULT_BACKUP_DIR_SUFFIX) : "";
}

/** 创建备份（同毫秒碰撞时以序号后缀派生唯一文件名：首选无后缀，已存在则 -<n> 自 2 递增至可用名） */
export function createBackup(settingsPath: string, backupDir: string): string {
	mkdirSync(backupDir, { recursive: true });
	const content = readFileSync(settingsPath, "utf-8");
	const ts = formatTimestamp(new Date());
	let backupPath = join(backupDir, `settings.${ts}.json`);
	for (let n = 2; existsSync(backupPath); n++) {
		backupPath = join(backupDir, `settings.${ts}-${n}.json`);
	}
	writeFileSync(backupPath, content);
	return backupPath;
}

/** 读取完整 settings.json */
export function readFull(settingsPath: string): Record<string, any> {
	try {
		if (!existsSync(settingsPath)) return {};
		return JSON.parse(readFileSync(settingsPath, "utf-8"));
	} catch {
		return {};
	}
}

/** 写入完整 settings.json */
export function writeFull(settingsPath: string, settings: Record<string, any>): void {
	writeFileSync(settingsPath, `${JSON.stringify(settings, null, "\t")}\n`);
}
