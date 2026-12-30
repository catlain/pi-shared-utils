/**
 * settings-backup 测试 helper 单源（change settings-backup-integrity §2b.1）
 *
 * 四个 helper（writeTestSettings / readTestSettings / cleanupTestDir / countBackups）
 * 原于 9 个 settings-backup*.test.ts 内各带本地副本（合计 22 处定义），本模块单源化；
 * 目录身份（TEST_DIR / TEST_SETTINGS / TEST_BACKUP_DIR）仍由各测试文件持有——
 * 目录名由调用方传入（createBackupTestkit），保持各文件沙箱目录互不相扰。
 *
 * 22 处副本合并前逐份比对的语义差异（§2b.1，详见 apply-log 批 D）：
 *   - writeTestSettings 缩进：backup / rollback / advanced / read-error / utils 五文件
 *     为 JSON.stringify(content, null, 2)；array-add / array-guard / array /
 *     array-remove-replace 四文件为 JSON.stringify(content, null, "\t")
 *     → 以 writeIndent 参数保留（默认 2，tab 系显式传 "\t"，写盘字节不变）
 *   - readTestSettings 缺省：backup / rollback / advanced 三文件在 settings.json
 *     不存在时返回 {}；array-add / array-guard / array 三文件无缺省（直接
 *     readFileSync，文件缺失抛错）→ 以 strictRead 参数保留（默认宽松，array 系 true）
 *   - cleanupTestDir（5 处）与 countBackups（2 处）逐字同款，无语义差异
 *
 * 本文件为非 .test.ts 模块，vitest 不收集为测试；npm run typecheck 覆盖本文件。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

/**
 * 绑定测试沙箱目录的 helper 集（缩进 / 缺省读变体缺省值 = backup 系文件原行为，
 * array 系文件以 writeIndent: "\t" + strictRead: true 显式选择自身原行为）。
 */
export function createBackupTestkit(opts: {
	testDir: string;
	settingsPath: string;
	backupDir: string;
	/** writeTestSettings 的 JSON 缩进：默认 2（backup 系原行为）；"\t" = array 系原行为 */
	writeIndent?: 2 | "\t";
	/** readTestSettings 文件缺失行为：默认返回 {}（backup 系原行为）；true = 直接抛（array 系原行为） */
	strictRead?: boolean;
}) {
	const { testDir, settingsPath, backupDir, writeIndent = 2, strictRead = false } = opts;
	return {
		writeTestSettings(content: Record<string, any>) {
			mkdirSync(testDir, { recursive: true });
			writeFileSync(settingsPath, JSON.stringify(content, null, writeIndent));
		},
		readTestSettings(): Record<string, any> {
			if (!strictRead && !existsSync(settingsPath)) return {};
			return JSON.parse(readFileSync(settingsPath, "utf-8"));
		},
		cleanupTestDir() {
			if (existsSync(testDir)) rmSync(testDir, { recursive: true });
		},
		countBackups(): number {
			if (!existsSync(backupDir)) return 0;
			return readdirSync(backupDir).filter((f) => f.endsWith(".json")).length;
		},
	};
}
