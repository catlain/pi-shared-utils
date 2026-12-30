/**
 * Settings 备份管理 — 回滚与列表
 *
 * 从 settings-backup.ts 拆分出的备份管理 API：
 *   - rollbackSettings: 回滚到指定备份（缺省最新，恢复前自动备份当前态，不销毁备份）
 *   - listBackups: 列出所有备份
 *   - rotateBackups: 清理旧备份（内部函数）
 */

import { existsSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withFileLock } from "./file-lock";
import { SETTINGS_PATH as DEFAULT_SETTINGS_PATH } from "./paths";
import { createBackup, getDefaultBackupDir, parseTimestamp } from "./settings-backup-utils";

export interface BackupEntry {
	filename: string;
	path: string;
	timestamp: Date;
	size: number;
}

export interface RollbackOptions {
	/** 要回滚的 settings.json 路径（默认全局） */
	settingsPath?: string;
	/** 备份目录路径 */
	backupDir?: string;
	/** 恢复第几份快照（0 = 最新，缺省 0） */
	index?: number;
	/** 恢复前备份当前态后的轮转上限（默认 10） */
	maxBackups?: number;
}

export interface RollbackResult {
	/** 被恢复备份的路径 */
	restoredFrom: string;
	/** 恢复前当前态备份的路径（目标文件不存在时 undefined） */
	previousBackupPath?: string;
}

/**
 * 清理超出 maxBackups 的旧备份
 *
 * @throws 备份目录读取失败时透传 `BackupDirReadError`（经 listBackups）
 */
export function rotateBackups(backupDir: string, maxBackups: number): void {
	if (!existsSync(backupDir)) return;
	const backups = listBackups({ backupDir });
	while (backups.length > maxBackups) {
		const oldest = backups.pop();
		if (oldest) unlinkSync(oldest.path);
	}
}

/**
 * 回滚 settings.json 到指定备份（缺省最新一份）
 *
 * 契约：恢复前自动备份当前态（回滚本身可回滚）；已恢复的备份不销毁（可反复恢复）；
 * 写回恒经文件锁（无缺省直写分支）。
 *
 * @param options - 路径与选份选项
 * @returns 被恢复备份路径 + 恢复前当前态备份路径
 * @throws 无备份时抛 `无可用备份`；index 越界时抛含请求索引与可用总数的错误
 * @throws 备份目录读取失败时透传 `BackupDirReadError`（listBackups）
 */
export function rollbackSettings(options?: RollbackOptions): RollbackResult {
	const settingsPath = options?.settingsPath ?? DEFAULT_SETTINGS_PATH;
	const backupDir = options?.backupDir ?? getDefaultBackupDir(settingsPath);

	const backups = listBackups({ backupDir });
	if (backups.length === 0) {
		throw new Error(`无可用备份：${backupDir}`);
	}

	const index = options?.index ?? 0;
	if (index < 0 || index >= backups.length) {
		throw new Error(`备份索引 ${index} 不存在，共 ${backups.length} 个`);
	}
	const targetBackup = backups[index];
	const content = readFileSync(targetBackup.path, "utf-8");

	// 恢复前备份当前态（目标文件不存在时跳过；回滚本身可回滚）
	let previousBackupPath: string | undefined;
	if (existsSync(settingsPath)) {
		previousBackupPath = createBackup(settingsPath, backupDir);
		rotateBackups(backupDir, options?.maxBackups ?? 10);
	}

	// 恒经锁写回（settingsPath 单点解析恒有值，无缺省直写分支）
	withFileLock(settingsPath, () => {
		writeFileSync(settingsPath, content);
	});

	return { restoredFrom: targetBackup.path, previousBackupPath };
}

/**
 * 列出所有备份（按时间倒序，最新的在前）
 *
 * @throws 目录读取失败（ENOENT 以外，如 EACCES / EBUSY）时抛 `BackupDirReadError`；
 *   目录不存在与 ENOENT 竞态返回空数组、不抛
 */
export function listBackups(options?: RollbackOptions): BackupEntry[] {
	const settingsPath = options?.settingsPath ?? DEFAULT_SETTINGS_PATH;
	const backupDir = options?.backupDir ?? getDefaultBackupDir(settingsPath);

	if (!existsSync(backupDir)) return [];

	try {
		const files = readdirSync(backupDir)
			.filter((f) => f.startsWith("settings.") && f.endsWith(".json"))
			.map((f) => {
				const fullPath = join(backupDir, f);
				try {
					const s = statSync(fullPath);
					return {
						filename: f,
						path: fullPath,
						timestamp: parseTimestamp(f) ?? new Date(0),
						size: s.size,
					};
				} catch {
					return {
						filename: f,
						path: fullPath,
						timestamp: parseTimestamp(f) ?? new Date(0),
						size: 0,
					};
				}
			})
			.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

		return files;
	} catch (err) {
		// ENOENT（existsSync 后目录被并发删除的竞态）吞掉返回空；其余显式抛错（fail-loud，ADR-0056）
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw Object.assign(
			new Error(`备份目录读取失败：${backupDir}（${err instanceof Error ? err.message : String(err)}）`),
			{ name: "BackupDirReadError" },
		);
	}
}
