/**
 * Token 估算 — 全生态唯一入口（实现唯一归宿主 SDK）
 *
 * 文本级 estimateTokens(text) 转调宿主 SDK 公开导出的 estimateTokens
 * （实参为仅含该文本的 user 消息视图），消息级 estimateTokensForMessage
 * 转调宿主同一函数（规则不改写；惰性绑定后为委托层，不再与宿主导出
 * 同一引用）。估算规则随宿主实现（chars/4，按消息角色计字符，含图片
 * 与工具调用规则），shared-utils 不自持字符估算实现。「对纯文本返回值
 * 与自持时代（ceil(len/4)）逐值相同」仅就宿主公开导出口径（上游原样
 * chars/4）而言，并随宿主演进：运行态经宿主 bundle 内本地 patch 已切
 * CJK 口径（中文不再按 chars/4 低估），上游采纳 CJK 估算后口径随之统一。
 *
 * 宿主 SDK 惰性绑定 —— 不变量：barrel 加载期不触碰宿主（回归测试见
 * __tests__/tokens-lazy-host.test.ts）。宿主 alias 只配置在 pi 进程内的
 * jiti 实例上，经裸 jiti 加载 barrel 的独立进程（如 pi-feishu 网关：
 * spawn 出的 node 子进程）解析不到 SDK，顶层 import 会让整个 barrel 在
 * 加载期崩溃（2026-12 feishu 网关起不来的根因）。取用顺序：
 * ① 加载期经当前加载器预热（import()：宿主 jiti alias / vitest alias
 *    均生效），失败静默留痕、不抛到加载期；
 * ② 同步兜底走模块作用域 require —— jiti 注入的是 jitiRequire，带宿主
 *    alias；预热是异步的，同 tick 首调落在这里。勿改 createRequire
 *    （Node 原生解析不经 jiti alias，pi 内必败）；
 * ③ 两者皆不可得才抛错（指明 SDK 与原因）。ESM 加载器（vitest）下 ②
 *    是原生 require、不经 alias，同 tick 首调依赖预热已落定 —— 消费方
 *    勿在模块顶层调用估算入口（现全部调用点均在函数体内）。
 *
 * 消费方：pi-context-manager（distill/processor/collect/payload）、
 * pi-shepherd（context-restore 预算）等。SHALL 经本入口取用：
 * SHALL NOT 在各自包内复制或另行实现宿主的字符估算规则，
 * SHALL NOT 绕过本入口直接从宿主包导入估算函数（测试代码为核对
 * 与宿主函数等价而直接引用宿主函数的情形除外），SHALL NOT 另起
 * 别名（est / estTokens 等历史名字已废弃 —— unify-protected-doc-list
 * 归档审计 S5 收敛）。
 */
type HostSdk = typeof import("@earendil-works/pi-coding-agent");

/**
 * 模块作用域 require：jiti 加载时为 jitiRequire（带宿主 alias）；
 * 原生 ESM 下为 undefined（只能靠预热结果，否则报错）。
 */
const moduleRequire: NodeRequire | undefined = typeof require === "function" ? require : undefined;

let host: HostSdk | undefined;
let hostLoadError: unknown;

// 预热：import() 失败一律 reject、不同步抛（jiti 2.7 三种配置实测），try/catch 仅作防御
try {
	void import("@earendil-works/pi-coding-agent").then(
		(m) => {
			host = m;
		},
		(err) => {
			hostLoadError = err;
		},
	);
} catch (err) {
	hostLoadError = err;
}

/** 取宿主 SDK（惰性）：预热命中 → 模块作用域 require（jiti alias）→ 抛错 */
function getHost(): HostSdk {
	if (host) return host;
	if (moduleRequire) {
		try {
			host = moduleRequire("@earendil-works/pi-coding-agent") as HostSdk;
			return host;
		} catch (err) {
			hostLoadError = err;
		}
	}
	const reason = hostLoadError instanceof Error ? `${hostLoadError.name}: ${hostLoadError.message}` : String(hostLoadError);
	throw new Error(
		`[shared-utils/tokens] 宿主 SDK @earendil-works/pi-coding-agent 不可解析，无法估算 token（${reason}）。` +
			"estimateTokens / estimateTokensForMessage 须在 pi 宿主内调用。",
	);
}

/** 文本级 token 估算：转调宿主估算器对仅含该文本的 user 消息视图的估算 */
export function estimateTokens(text: string): number {
	// UserMessage 必填 timestamp（宿主 user 分支只读 content，timestamp 不参与估算）
	return getHost().estimateTokens({ role: "user", content: text, timestamp: 0 });
}

/** 消息级 token 估算：转调宿主估算函数（委托层，规则不改写） */
export const estimateTokensForMessage: HostSdk["estimateTokens"] = (message) => getHost().estimateTokens(message);
