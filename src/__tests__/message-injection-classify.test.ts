import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	classifyUserMessage,
	isSubagentSession,
	type ClassifyResult,
	type UserMessageKind,
	SUBAGENT_ENV_ANCHORS,
	PAIRED_HUMAN_SOURCES,
} from "../message-injection";

// 本会话执行环境继承子代理锚变量（executor 自身是 spawn 派发的子代理）——
// 全部判别用例须在锚被显式中和的环境下运行，否则短路会把全矩阵归 unknown
beforeEach(() => {
	vi.unstubAllEnvs();
	vi.stubEnv(SUBAGENT_ENV_ANCHORS.primary, "");
	vi.stubEnv(SUBAGENT_ENV_ANCHORS.fallback, "");
});

afterEach(() => {
	vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// 判别三态样例矩阵（tasks 1.2；不含命令展开 / 附件展开题材样例，
// 亦不含「配对 extension + 首行 [auto]」样例——该组合无产生通道）
// ---------------------------------------------------------------------------

describe("classifyUserMessage 三态矩阵：真人", () => {
	it("input 配对 source=interactive → 真人，返回正文作入池文本", () => {
		const r = classifyUserMessage({ source: "interactive" }, "你好，帮我看看这段代码");
		expect(r.kind).toBe<UserMessageKind>("human");
		expect(r.poolText).toBe("你好，帮我看看这段代码");
	});

	it("input 配对 source=rpc → 真人", () => {
		const r = classifyUserMessage({ source: "rpc" }, "rpc 触发的用户输入");
		expect(r.kind).toBe("human");
		expect(r.poolText).toBe("rpc 触发的用户输入");
	});

	it("正文与 input 原文不一致时不比对、不改写：仍真人且按正文入池（宿主展开后的正文即用户输入）", () => {
		const r = classifyUserMessage({ source: "interactive" }, "宿主展开后的全文正文");
		expect(r.kind).toBe("human");
		expect(r.poolText).toBe("宿主展开后的全文正文");
	});

	it("配对优先：有真人配对记录、首行恰为 [auto] → 真人态（标记不作筛除依据）", () => {
		const r = classifyUserMessage({ source: "interactive" }, "[auto]\n真人内容恰以标记文本开头");
		expect(r.kind).toBe("human");
		expect(r.poolText).toBe("[auto]\n真人内容恰以标记文本开头");
	});

	it("配对真人 source 值域导出：interactive / rpc（消费方共用）", () => {
		expect(PAIRED_HUMAN_SOURCES).toEqual(["interactive", "rpc"]);
	});
});

describe("classifyUserMessage 三态矩阵：模块注入", () => {
	it("无配对记录（custom 通道直塞）：首行 [auto] → 模块注入，不入池", () => {
		const r = classifyUserMessage(null, "[auto]\n[定时任务 t-1] 执行摘要");
		expect(r.kind).toBe("injected");
		expect(r.poolText).toBeNull();
	});

	it("input null + 首行 [auto]（直塞 appendMessage / 历史回放）→ 模块注入", () => {
		const r = classifyUserMessage(null, "[auto]\n跨会话消息正文");
		expect(r.kind).toBe("injected");
		expect(r.poolText).toBeNull();
	});

	it("首行为值域内另一标记 [飞书] 且无配对记录 → 模块注入（标记 ∈ 值域表即识别锚）", () => {
		const r = classifyUserMessage(null, "[飞书]\n历史回放的封装注入");
		expect(r.kind).toBe("injected");
		expect(r.poolText).toBeNull();
	});
});

describe("classifyUserMessage 三态矩阵：未知态", () => {
	it("input null + 无标记 → 未知态不入池", () => {
		const r = classifyUserMessage(null, "无任何标记的正文");
		expect(r.kind).toBe("unknown");
		expect(r.poolText).toBeNull();
	});

	it("input null + 空串正文 → 未知态（无首行标记）", () => {
		const r = classifyUserMessage(null, "");
		expect(r.kind).toBe("unknown");
		expect(r.poolText).toBeNull();
	});

	it("配对 source 非三值 → 未知态（fail-open）", () => {
		const r = classifyUserMessage({ source: "mystery" }, "正文");
		expect(r.kind).toBe("unknown");
		expect(r.poolText).toBeNull();
	});
});

describe("扩展注册命令例外（human 标记对 extension 来源改判）", () => {
	it("配对 extension + 首行 human 标记 → 真人态，正文入池", () => {
		const r = classifyUserMessage({ source: "extension" }, "[飞书]\n真人敲的扩展命令展开正文");
		expect(r.kind).toBe("human");
		expect(r.poolText).toBe("[飞书]\n真人敲的扩展命令展开正文");
	});
});

// ---------------------------------------------------------------------------
// fail-open 断言（tasks 1.2：input null + 无标记 → 未知态不抛错）
// ---------------------------------------------------------------------------

describe("fail-open：形态异常静默归未知态，不抛错", () => {
	it("input null + 无标记 → 未知态且不抛错", () => {
		let r: ClassifyResult;
		expect(() => {
			r = classifyUserMessage(null, "plain text");
		}).not.toThrow();
		expect(r!.kind).toBe("unknown");
		expect(r!.poolText).toBeNull();
	});

	it("body 非字符串 → 未知态不抛错", () => {
		let r: ClassifyResult;
		expect(() => {
			r = classifyUserMessage({ source: "interactive" }, undefined as unknown as string);
		}).not.toThrow();
		expect(r!.kind).toBe("unknown");
	});

	it("inputRecord 形态异常（数组 / 缺 source / 原始值）→ 未知态不抛错", () => {
		let a: ClassifyResult;
		let b: ClassifyResult;
		let c: ClassifyResult;
		expect(() => {
			a = classifyUserMessage([] as unknown as { source: string }, "正文");
			b = classifyUserMessage({} as unknown as { source: string }, "正文");
			c = classifyUserMessage(42 as unknown as { source: string }, "正文");
		}).not.toThrow();
		expect(a!.kind).toBe("unknown");
		expect(b!.kind).toBe("unknown");
		expect(c!.kind).toBe("unknown");
	});
});

// ---------------------------------------------------------------------------
// isSubagentSession 主备锚断言 + 子代理短路（tasks 1.2）
// ---------------------------------------------------------------------------

describe("isSubagentSession 锚名单单源", () => {
	it("主锚 PI_SUBAGENT_RUN_ID 存在 → true", () => {
		expect(isSubagentSession({ PI_SUBAGENT_RUN_ID: "run-x" })).toBe(true);
		vi.stubEnv(SUBAGENT_ENV_ANCHORS.primary, "run-x");
		expect(isSubagentSession()).toBe(true);
	});

	it("仅备锚 PI_SUBAGENT_CHILD_AGENT 存在 → true", () => {
		expect(isSubagentSession({ PI_SUBAGENT_CHILD_AGENT: "child" })).toBe(true);
		vi.stubEnv(SUBAGENT_ENV_ANCHORS.fallback, "child");
		expect(isSubagentSession()).toBe(true);
	});

	it("无锚 → false；锚为空串按真值判定 → false", () => {
		expect(isSubagentSession({})).toBe(false);
		expect(
			isSubagentSession({ PI_SUBAGENT_RUN_ID: "", PI_SUBAGENT_CHILD_AGENT: "" }),
		).toBe(false);
	});

	it("锚名单常量单源导出（消费方 / 未来生产方共用）", () => {
		expect(SUBAGENT_ENV_ANCHORS.primary).toBe("PI_SUBAGENT_RUN_ID");
		expect(SUBAGENT_ENV_ANCHORS.fallback).toBe("PI_SUBAGENT_CHILD_AGENT");
	});
});

describe("子代理会话短路：整体归未知态", () => {
	it("主锚存在时，即使真人配对也归未知态（整体不入池）", () => {
		vi.stubEnv(SUBAGENT_ENV_ANCHORS.primary, "run-short-circuit");
		const r = classifyUserMessage({ source: "interactive" }, "子代理会话里的输入");
		expect(r.kind).toBe("unknown");
		expect(r.poolText).toBeNull();
	});

	it("备锚存在时同样短路", () => {
		vi.stubEnv(SUBAGENT_ENV_ANCHORS.fallback, "child-agent");
		const r = classifyUserMessage(null, "[auto]\n注入正文");
		expect(r.kind).toBe("unknown");
		expect(r.poolText).toBeNull();
	});
});
