import { describe, expect, it } from "vitest";
import { estimateTokens as hostEstimateTokens } from "@earendil-works/pi-coding-agent";

import * as barrel from "../index";
import { estimateTokens, estimateTokensForMessage } from "../tokens";

/** 宿主 estimateTokens 的消息形参类型（AgentMessage 不在宿主 barrel 导出面，经签名间接取型） */
type HostMessage = Parameters<typeof estimateTokensForMessage>[0];

describe("estimateTokens — 文本级转调宿主（user 消息视图，chars/4 等价）", () => {
	const cases: Array<[string, string]> = [
		["空串", ""],
		["纯 ASCII", "abcd"],
		["纯 ASCII 不整除", "abcde"],
		["纯中文", "中文字符"],
		["纯中文不整除", "五个中文字"],
		["中英混合", "Hello 世界 abc"],
		[
			"长文本混合",
			"The quick brown fox 跳过了 12345 次，lazy dog 也在场。\n第二行 content：token estimation 与字符估算的等价性语料，包含标点、数字与中文。",
		],
	];

	for (const [name, text] of cases) {
		it(`「${name}」与宿主 user 视图估算及 ceil(len/4) 逐值等价`, () => {
			const hostValue = hostEstimateTokens({
				role: "user",
				content: text,
				timestamp: 0,
			});
			expect(estimateTokens(text)).toBe(hostValue);
			// 口径绑定断言（design D4 第 2 层）：绑定宿主公开导出口径（上游原样
			// chars/4）；运行态经本地 patch 已切 CJK 口径，上游采纳 PR 后本组
			// 断言须同步更新——红 = 上游演进信号，是特性不是缺陷。
			expect(estimateTokens(text)).toBe(Math.ceil(text.length / 4));
		});
	}

	it("长文本（4000 字符 ASCII）", () => {
		const text = "a".repeat(4000);
		const hostValue = hostEstimateTokens({
			role: "user",
			content: text,
			timestamp: 0,
		});
		expect(estimateTokens(text)).toBe(hostValue);
		// 口径绑定断言（design D4 第 2 层）：绑定宿主公开导出口径（上游原样
		// chars/4）；运行态经本地 patch 已切 CJK 口径，上游采纳 PR 后本组
		// 断言须同步更新——红 = 上游演进信号，是特性不是缺陷。
		expect(estimateTokens(text)).toBe(1000);
	});
});

describe("estimateTokensForMessage — 消息级转调宿主", () => {
	it("为转调宿主的委托函数（惰性绑定，不再与宿主导出同一引用）", () => {
		expect(typeof estimateTokensForMessage).toBe("function");
		// 与文本级入口对同一 user 视图给出一致结果：两条入口落到同一宿主估算器
		const view = { role: "user", content: "abcd", timestamp: 0 } as unknown as HostMessage;
		expect(estimateTokensForMessage(view)).toBe(estimateTokens("abcd"));
	});

	it("assistant：text + thinking + toolCall 三类块与宿主估算一致", () => {
		const msg = {
			role: "assistant",
			content: [
				{ type: "text", text: "回答正文" },
				{ type: "thinking", thinking: "思考过程" },
				{
					type: "toolCall",
					id: "t1",
					name: "read_file",
					arguments: { path: "/tmp/a.ts" },
				},
			],
			timestamp: 0,
		} as unknown as HostMessage;
		expect(estimateTokensForMessage(msg)).toBe(hostEstimateTokens(msg));
	});

	it("user：文本 + image 块与宿主估算一致", () => {
		const msg = {
			role: "user",
			content: [
				{ type: "text", text: "看这张图" },
				{ type: "image", data: "aGVsbG8=", mimeType: "image/png" },
			],
			timestamp: 0,
		} as unknown as HostMessage;
		expect(estimateTokensForMessage(msg)).toBe(hostEstimateTokens(msg));
	});

	it("toolResult 与宿主估算一致", () => {
		const msg = {
			role: "toolResult",
			toolCallId: "t1",
			toolName: "read_file",
			content: [{ type: "text", text: "文件内容" }],
			isError: false,
			timestamp: 0,
		} as unknown as HostMessage;
		expect(estimateTokensForMessage(msg)).toBe(hostEstimateTokens(msg));
	});

	it("system（含 toolsAdded）与宿主估算一致", () => {
		const msg = {
			role: "system",
			content: "系统提示词",
			toolsAdded: [
				{
					name: "read_file",
					description: "读文件",
					parameters: { type: "object", properties: {} },
				},
			],
			timestamp: 0,
		} as unknown as HostMessage;
		expect(estimateTokensForMessage(msg)).toBe(hostEstimateTokens(msg));
	});
});

describe("barrel 导出面", () => {
	it("estimateTokensForMessage 经 barrel 可达且为函数", () => {
		expect(typeof barrel.estimateTokensForMessage).toBe("function");
	});
});
