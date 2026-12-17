/**
 * 消息注入统一模块 — 扩展向 pi 会话注入消息的唯一封装层 + 消费侧判别组
 *
 * 消费方（子路径导入 `@pi-atelier/shared-utils/message-injection`，不进主 barrel，
 * 先例 `shared-utils/llm` / `shared-utils/judge`）：
 * - 注入组：六包 15 处注入调用点统一经 createInjectedMessenger 封装注入
 *   （change: unify-message-injection，design D1/D2/D3/D4）
 * - 判别组：pi-memory 记忆路由「真人 vs 注入」判别换源本模块 API（design D5）
 *
 * 零 SDK 导入（design D1）：宿主交互参数为结构化最小接口（InjectionGateway，
 * 仅声明封装实际消费的方法签名），SHALL NOT import pi SDK 类型或运行时符号——
 * 防裸导入外溢成消费方 TS2307（memory 资产 npm-peerdeps-lock-pitfall 实证）。
 */

// ---------------------------------------------------------------------------
// 来源与短标记值域表（单一来源 — design D3 / spec「来源与短标记值域表」）
// ---------------------------------------------------------------------------

/**
 * 注入来源值域：回答「注入内容是谁说的」（真人所说 / 扩展自身产生），
 * SHALL NOT 是「哪个扩展调的」（后者由各包既有 customType 承载，不合并不改名）。
 * 值域不随新扩展接入而扩充——新扩展只需判定自身注入内容属于哪一类。
 */
export type InjectionSource = "human" | "automation";

/** 来源值域两值（单一来源：构造期校验、守卫与单测共用） */
export const INJECTION_SOURCES: readonly InjectionSource[] = [
	"human",
	"automation",
];

/** 来源 → 模型可见首行短标记（形态 `[标记词]`，含括号 ≤12 字符） */
export const SOURCE_MARKERS: Readonly<Record<InjectionSource, string>> = {
	human: "[飞书]",
	automation: "[auto]",
};

// ---------------------------------------------------------------------------
// 结构化最小接口（零 SDK 导入 — design D1）
// ---------------------------------------------------------------------------

/** custom 通道 options（宿主 sendMessage 第二实参面，值域对齐宿主类型声明） */
export interface CustomSendOptions {
	/** If true and not streaming, triggers a new LLM turn */
	triggerTurn?: boolean;
	/** Delivery mode: "steer", "followUp", or "nextTurn" */
	deliverAs?: "steer" | "followUp" | "nextTurn";
}

/** user 通道 options（宿主 sendUserMessage 第二实参面） */
export interface UserSendOptions {
	/** Delivery mode when streaming: "steer" or "followUp" */
	deliverAs?: "steer" | "followUp";
	/** Whether to dispatch extension commands and expand skill commands and prompt templates */
	expandPromptTemplates?: boolean;
}

/**
 * 宿主注入 API 面（结构化最小接口）：仅声明封装实际消费的方法签名。
 * 返回值与宿主一致为 Promise<void>——封装 SHALL 透传宿主返回的 Promise：
 * 宿主 sendUserMessage / sendMessage 在注入失败时 reject，调用方需能 await 并
 * 接住（如飞书远程命令的 ❌ 回执链路）。声明为 void 会丢弃该 Promise，
 * 使 async 失败对调用方不可见（apply 批 2 OQ1 实证）。
 */
export interface InjectionGateway {
	sendMessage(
		message: {
			customType: string;
			content: string;
			display?: boolean;
			details?: unknown;
		},
		options?: CustomSendOptions,
	): Promise<void>;
	sendUserMessage(content: string, options?: UserSendOptions): Promise<void>;
}

// ---------------------------------------------------------------------------
// 注入组：工厂 + 双通道（design D2 / D4 / spec「注入组统一封装」）
// ---------------------------------------------------------------------------

/** 封装对象：来源构造时绑定（不逐次传参），custom / user 双方法对齐 15 处既有调用形态 */
export interface InjectedMessenger {
	/** 构造时绑定的注入来源（值域内） */
	readonly source: InjectionSource;
	/**
	 * custom 通道（宿主 sendMessage 别名）：13 处既有调用形态。
	 * customType 原样透传（通道标识与来源声明分属两层，不合并不改名 — design D3）；
	 * 正文首行加来源短标记，其余逐字一致；display / details / triggerTurn / deliverAs 全部透传
	 * （deliverAs 不设默认值，nextTurn 现状零使用不特判）。
	 */
	custom(
		customType: string,
		content: string,
		opts?: { display?: boolean; details?: unknown } & CustomSendOptions,
	): Promise<void>;
	/**
	 * user 通道（宿主 sendUserMessage）：2 处既有调用形态。
	 * 正文首行同样加来源短标记（判别 API 对 user 通道注入的识别锚 — design D4）；
	 * deliverAs / expandPromptTemplates 原样透传。
	 */
	user(text: string, opts?: UserSendOptions): Promise<void>;
}

/**
 * 注入封装工厂：来源在构造时定死、值域外来源构造期报错（fail-fast，
 * 防调用点漏传来源 — design D2）。每扩展持一个实例（来源固定）：
 * 注入内容为真人所说的扩展构造时传 `human`（现仅 pi-feishu），
 * 注入内容为扩展自身产生的传 `automation`（其余五包）。
 * 模块 SHALL NOT 按 customType、调用形态或正文内容猜测来源。
 */
export function createInjectedMessenger(
	gateway: InjectionGateway,
	source: InjectionSource,
): InjectedMessenger {
	if (!INJECTION_SOURCES.includes(source)) {
		throw new Error(
			`createInjectedMessenger: source "${String(source)}" 不在值域内（${INJECTION_SOURCES.join(" / ")}）`,
		);
	}
	const marker = SOURCE_MARKERS[source];
	// 首行标记 + 正文逐字保留（机械构造无特判：空串正文 → 标记行 + 空行；
	// SHALL NOT 追加任何说明性文字，除首行标记外正文与调用方输入逐字一致）
	const withMarker = (body: string): string => `${marker}\n${body}`;
	return {
		source,
		custom(customType, content, opts) {
			return gateway.sendMessage(
				{
					customType,
					content: withMarker(content),
					display: opts?.display,
					details: opts?.details,
				},
				// options 第二实参形态与既有调用点同构：options 面两键均未提供时
				// 第二实参完全省略（对齐 roadmap 无第二实参形态），提供任一键则逐键透传
				opts?.triggerTurn !== undefined || opts?.deliverAs !== undefined
					? { triggerTurn: opts.triggerTurn, deliverAs: opts.deliverAs }
					: undefined,
			);
		},
		user(text, opts) {
			return gateway.sendUserMessage(withMarker(text), opts);
		},
	};
}

// ---------------------------------------------------------------------------
// 判别组：三态分类 + 子代理锚名单单源（design D5 / spec「判别组 API 与消费侧单源」）
// ---------------------------------------------------------------------------

/** 分类三态：真人 / 模块注入 / 未知（判别不出静默归未知，fail-open） */
export type UserMessageKind = "human" | "injected" | "unknown";

/** classifyUserMessage 结果：kind 三态 + 入池文本 */
export interface ClassifyResult {
	kind: UserMessageKind;
	/**
	 * 真人态 = 消息正文（消费方按正文入池，沿用消费方行上限截断）；
	 * 模块注入 / 未知态 = null（不入池）。
	 */
	poolText: string | null;
}

/** input 事件记录的结构化最小面：判别只消费 source（宿主三值 interactive / rpc / extension） */
export interface UserInputRecord {
	source: string;
}

/** 配对即真人的 source 值域（spec (a)：interactive / rpc；extension 不在其中） */
export const PAIRED_HUMAN_SOURCES: readonly string[] = [
	"interactive",
	"rpc",
];

/**
 * PI_SUBAGENT_* 桥接变量名单（模块内单源 — design D5）：
 * 消费方（pi-memory）与未来生产方（pi-workflow，Non-Goal）共用此名单，
 * 消费方 SHALL NOT 保留同款锚变量字面量。
 */
export const SUBAGENT_ENV_ANCHORS = {
	primary: "PI_SUBAGENT_RUN_ID",
	fallback: "PI_SUBAGENT_CHILD_AGENT",
} as const;

/**
 * 子代理会话判定：环境含主锚（PI_SUBAGENT_RUN_ID）或备锚
 * （PI_SUBAGENT_CHILD_AGENT）即为 spawn 派发的子代理会话。
 * @param env 环境面（默认 process.env；测试 / 嵌入场景可显式传入）
 */
export function isSubagentSession(
	env?: Record<string, string | undefined>,
): boolean {
	const e = env ?? process.env;
	return (
		Boolean(e[SUBAGENT_ENV_ANCHORS.primary]) ||
		Boolean(e[SUBAGENT_ENV_ANCHORS.fallback])
	);
}

/** 首行提取（trim 宽容识别，防直塞消息带首行空白） */
function firstLineOf(body: string): string {
	return body.split("\n", 1)[0]?.trim() ?? "";
}

/**
 * 三态判别（design D5 / spec「判别组 API 与消费侧单源」）。判别只依赖机制信号
 * ——input 配对（source 三值映射）、正文首行的值域内短标记、子代理环境锚：
 *
 * 1. 环境锚优先：子代理会话整体归未知态（整体不入池，消费方零额外锚检查代码）；
 * 2. 配对优先于标记：配对 source ∈ {interactive, rpc} → 真人（首行标记不作筛除
 *    依据——真人消息首行恰为短标记文本时照常入池，队列 SHALL NOT 残留记录）；
 * 3. 扩展注册命令例外：配对 source 为 extension 且首行为 human 短标记 → 改判
 *    真人（真人亲手敲的扩展命令展开后即用户输入）；extension 配对无 human 标记
 *    → 未知态（spec (d)）；
 * 4. 无配对记录（直塞 appendMessage / 历史回放 / custom 通道）：首行为值域内
 *    短标记 → 模块注入（标记兜底识别锚）；
 * 5. 判别输入缺失或形态异常：静默归未知态，SHALL NOT 抛错（fail-open，
 *    对齐 ADR-040 路由判 fail 语义）。
 *
 * SHALL NOT 比对 input 记录原文与消息正文、SHALL NOT 按正文内容形态（命令符、
 * 文件引用符、容器标签等）推断来源——真人在主会话执行 `/命令` 或 `@文件` 时，
 * 宿主展开后的正文即视为用户输入、按正文入池（用户裁决 2026-12-17：展开是
 * 强化输入的手段）。
 */
export function classifyUserMessage(
	inputRecord: UserInputRecord | null,
	body: string,
): ClassifyResult {
	if (isSubagentSession()) {
		return { kind: "unknown", poolText: null };
	}
	if (typeof body !== "string") {
		return { kind: "unknown", poolText: null }; // 形态异常 fail-open
	}
	const firstLine = firstLineOf(body);
	const record =
		inputRecord as UserInputRecord | null | undefined;
	if (
		record !== null &&
		record !== undefined &&
		(typeof record !== "object" || typeof record.source !== "string")
	) {
		return { kind: "unknown", poolText: null }; // 记录形态异常 fail-open
	}
	if (record === null || record === undefined) {
		// 无配对记录：首行为值域内短标记即模块注入（识别锚 — design D4）
		if (
			firstLine === SOURCE_MARKERS.human ||
			firstLine === SOURCE_MARKERS.automation
		) {
			return { kind: "injected", poolText: null };
		}
		return { kind: "unknown", poolText: null };
	}
	const source = record.source;
	if (source === "interactive" || source === "rpc") {
		// 配对优先：标记不作筛除依据，正文整体入池（不比对原文、不改写）
		return { kind: "human", poolText: body };
	}
	if (source === "extension") {
		if (firstLine === SOURCE_MARKERS.human) {
			// 扩展注册命令例外：human 标记对 extension 来源改判真人
			return { kind: "human", poolText: body };
		}
		return { kind: "unknown", poolText: null }; // spec (d)
	}
	return { kind: "unknown", poolText: null }; // source 非三值 fail-open
}
