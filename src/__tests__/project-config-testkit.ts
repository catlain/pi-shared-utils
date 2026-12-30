/**
 * project 系测试 helper 单源（独立测试重组，配方同 settings-backup-testkit / 岛仓提交 4521cfd）
 *
 * 四个 helper（createProjectSettings / cleanupDir / assertSandbox / mockGlobalSettings）
 * 原于 4 个 project 系 *.test.ts 内各带本地副本（4 处定义），本模块单源化；目录身份
 * （TEST_DIR）由调用方传入目录名（createProjectTestkit），保持各文件沙箱目录互不相扰。
 * 随收编的还有四文件逐字同款的：
 *   - 顶层 afterAll 体（removeSandbox：删整个沙箱目录 + 清 PI_AGENT_DIR）
 *   - describe 钩子中的目录/缓存步骤（resetTestDir / cleanupTestDir：清 TEST_DIR →
 *     清配置缓存 → 重建 TEST_DIR / 仅清 TEST_DIR）——钩子的注册位置仍在各测试文件
 *
 * helper 合并前逐份比对（sed 提取各文件 helper 块 + 两两 diff）：4 个 helper 函数体与
 * SANDBOX_AGENT_DIR / REAL_AGENT_DIR 常量定义在四文件中逐字一致（project-config vs
 * edge 唯一差异为 1 个空行，非语义差异），无需参数化变体；describe 内 beforeEach 第 4
 * 行起各异（config 系多 assertSandbox + 确保全局 settings.json 存在、edge 系
 * mockGlobalSettings），该行不做合并，留在各文件钩子里。
 *
 * vi.hoisted 沙箱块刻意不收进本模块：它必须在测试文件任何 import 求值之前执行
 * （PI_AGENT_DIR 先指向沙箱，../paths 的 SETTINGS_PATH 才落点正确），而本模块是调用方
 * import 求值时才加载的共享模块——各测试文件必须自带原样的 vi.hoisted 块。本模块在调用
 * 方 hoisted 之后才求值，此时 process.env.PI_AGENT_DIR 已指向该文件的沙箱；vitest 默认
 * isolate 下每个测试文件持有独立模块图，本模块的目录常量在各文件中各求值一次，时序安全。
 *
 * 本文件为非 .test.ts 模块，vitest 不收集为测试；npm run typecheck 覆盖本文件。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SETTINGS_PATH } from "../paths";
import { clearProjectSettingsCache } from "../project-config";

/**
 * 绑定测试沙箱目录的 helper 集（testDirName = 该测试文件的 TEST_DIR 子目录名，
 * 如 "pi-shared-utils-test"）。
 */
export function createProjectTestkit(opts: { testDirName: string }) {
	const SANDBOX_AGENT_DIR = join(process.env.PI_AGENT_DIR as string);
	const REAL_AGENT_DIR = join(homedir(), ".pi", "agent");
	const TEST_DIR = join(SANDBOX_AGENT_DIR, opts.testDirName);

	/** 在 dir/.pi/settings.json 写入项目级配置（四文件原 helper，逐字同款） */
	function createProjectSettings(dir: string, content: Record<string, any>) {
		const piDir = join(dir, ".pi");
		mkdirSync(piDir, { recursive: true });
		writeFileSync(join(piDir, "settings.json"), JSON.stringify(content, null, 2));
	}

	function cleanupDir(dir: string) {
		if (existsSync(dir)) rmSync(dir, { recursive: true });
	}

	/** 沙箱防护：确认 SETTINGS_PATH 落在沙箱内，绝不触碰真身（四文件原 helper，逐字同款） */
	function assertSandbox() {
		mkdirSync(SANDBOX_AGENT_DIR, { recursive: true });
		if (!SETTINGS_PATH.startsWith(SANDBOX_AGENT_DIR) || SETTINGS_PATH.startsWith(REAL_AGENT_DIR)) {
			throw new Error(
				`沙箱失效：SETTINGS_PATH=${SETTINGS_PATH} 未落在沙箱 ${SANDBOX_AGENT_DIR} 内（真实全局目录=${REAL_AGENT_DIR}）。测试已中止以防覆写真实 settings.json`,
			);
		}
	}

	/** 暂存并覆写沙箱内全局 settings.json，返回恢复函数（四文件原 helper，逐字同款） */
	function mockGlobalSettings(content: Record<string, any>) {
		assertSandbox();
		const original = existsSync(SETTINGS_PATH) ? readFileSync(SETTINGS_PATH, "utf-8") : "{}";
		writeFileSync(SETTINGS_PATH, JSON.stringify(content, null, 2));
		return () => writeFileSync(SETTINGS_PATH, original);
	}

	/** describe 内 beforeEach 的目录/缓存步骤（四文件逐字同款）：清 TEST_DIR → 清配置缓存 → 重建 TEST_DIR */
	function resetTestDir() {
		cleanupDir(TEST_DIR);
		clearProjectSettingsCache();
		mkdirSync(TEST_DIR, { recursive: true });
	}

	/** describe 内 afterEach 的目录清理步骤（四文件逐字同款）：清 TEST_DIR */
	function cleanupTestDir() {
		cleanupDir(TEST_DIR);
	}

	/** 顶层 afterAll 体（四文件逐字同款）：删整个沙箱目录 + 清 PI_AGENT_DIR */
	function removeSandbox() {
		rmSync(SANDBOX_AGENT_DIR, { recursive: true, force: true });
		delete process.env.PI_AGENT_DIR;
	}

	return { TEST_DIR, createProjectSettings, cleanupDir, assertSandbox, mockGlobalSettings, resetTestDir, cleanupTestDir, removeSandbox };
}
