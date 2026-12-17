import { describe, expect, it } from "vitest";

import {
	createInjectedMessenger,
	type InjectionGateway,
	type InjectedMessenger,
} from "../message-injection";

// ---------------------------------------------------------------------------
// gateway 测试替身：捕获注入调用（结构化最小接口的忠实实现）
// ---------------------------------------------------------------------------

function makeGateway() {
	const customCalls: Array<{
		message: { customType: string; content: string; display?: boolean; details?: unknown };
		options: { triggerTurn?: boolean; deliverAs?: "steer" | "followUp" | "nextTurn" } | undefined;
	}> = [];
	const userCalls: Array<{
		content: string;
		options: { deliverAs?: "steer" | "followUp"; expandPromptTemplates?: boolean } | undefined;
	}> = [];
	const gateway: InjectionGateway = {
		sendMessage(message, options) {
			customCalls.push({ message, options });
			return Promise.resolve();
		},
		sendUserMessage(content, options) {
			userCalls.push({ content, options });
			return Promise.resolve();
		},
	};
	return { gateway, customCalls, userCalls };
}

/** 正文断言：首行恰为短标记，标记行之后与调用方输入逐字一致（无模块自加文字） */
function assertMarked(actual: string, marker: string, body: string) {
	expect(actual.split("\n", 1)[0]).toBe(marker);
	expect(actual.slice(marker.length + 1)).toBe(body);
}

describe("createInjectedMessenger 构造期校验", () => {
	it("值域外来源构造即报错（fail-fast）", () => {
		const { gateway } = makeGateway();
		expect(() =>
			createInjectedMessenger(gateway, "robot" as unknown as "human"),
		).toThrow(/不在值域内/);
	});

	it("合法来源构造成功且 source 回读一致", () => {
		const { gateway } = makeGateway();
		const m = createInjectedMessenger(gateway, "automation");
		expect(m.source).toBe("automation");
	});
});

// ---------------------------------------------------------------------------
// custom 通道透传断言（tasks 1.2：customType/triggerTurn/display/details 原样
// + 首行标记 + 正文逐字一致）
// ---------------------------------------------------------------------------

describe("custom 通道透传", () => {
	it("customType / display / details / triggerTurn 原样，首行标记 + 正文逐字一致", () => {
		const { gateway, customCalls } = makeGateway();
		const m: InjectedMessenger = createInjectedMessenger(gateway, "human");
		const details = { restored: ["a.md"], skipped: [], reason: "compaction" };
		const body = "第一行正文\n\n第二行 body";
		m.custom("shepherd.contextRestore", body, {
			display: false,
			details,
			triggerTurn: false,
		});
		expect(customCalls).toHaveLength(1);
		const { message, options } = customCalls[0];
		expect(message.customType).toBe("shepherd.contextRestore");
		expect(message.display).toBe(false);
		expect(message.details).toEqual(details);
		expect(options?.triggerTurn).toBe(false);
		assertMarked(message.content, "[飞书]", body);
	});

	it("deliverAs 原样透传（忙时 steer 形态对齐 feishu 调用点）", () => {
		const { gateway, customCalls } = makeGateway();
		const m = createInjectedMessenger(gateway, "human");
		m.custom("feishu_message", "指令正文", { display: true, deliverAs: "steer" });
		expect(customCalls[0].options?.deliverAs).toBe("steer");
		expect(customCalls[0].options?.triggerTurn).toBeUndefined();
		expect(customCalls[0].message.display).toBe(true);
		assertMarked(customCalls[0].message.content, "[飞书]", "指令正文");
	});

	it("opts 缺省 → options 第二实参完全省略（对齐 roadmap 无第二实参形态）", () => {
		const { gateway, customCalls } = makeGateway();
		const m = createInjectedMessenger(gateway, "automation");
		m.custom("roadmap-doing-reminder", "提醒正文", { display: true });
		expect(customCalls[0].options).toBeUndefined();
		assertMarked(customCalls[0].message.content, "[auto]", "提醒正文");
	});

	it("空串正文 → 标记行 + 空行（机械构造无特判），键字段仍原样", () => {
		const { gateway, customCalls } = makeGateway();
		const m = createInjectedMessenger(gateway, "automation");
		m.custom("shepherd-agent-end", "", { display: false, triggerTurn: false });
		expect(customCalls[0].message.content).toBe("[auto]\n");
		expect(customCalls[0].message.customType).toBe("shepherd-agent-end");
	});
});

// ---------------------------------------------------------------------------
// 来源绑定断言（tasks 1.2：来源以构造实参为准，模块不按 customType 推断——
// customType feishu_message 绑定 automation 时按 automation 处理）
// ---------------------------------------------------------------------------

describe("来源绑定：不按 customType 推断", () => {
	it("customType 为 feishu_message 但绑定 automation → 按 automation 标记处理", () => {
		const { gateway, customCalls } = makeGateway();
		const m = createInjectedMessenger(gateway, "automation");
		m.custom("feishu_message", "内容", { display: true });
		assertMarked(customCalls[0].message.content, "[auto]", "内容");
	});

	it("同一 customType 绑定 human → 按 human 标记处理（归属以显式绑定为准）", () => {
		const { gateway, customCalls } = makeGateway();
		const m = createInjectedMessenger(gateway, "human");
		m.custom("feishu_message", "内容", { display: true });
		assertMarked(customCalls[0].message.content, "[飞书]", "内容");
	});
});

// ---------------------------------------------------------------------------
// user 通道透传断言（tasks 1.2：deliverAs/expandPromptTemplates 原样 + 首行标记）
// ---------------------------------------------------------------------------

describe("user 通道透传", () => {
	it("deliverAs / expandPromptTemplates 原样，正文首行为来源短标记", () => {
		const { gateway, userCalls } = makeGateway();
		const m = createInjectedMessenger(gateway, "human");
		m.user("/name args", { expandPromptTemplates: true, deliverAs: "followUp" });
		expect(userCalls).toHaveLength(1);
		expect(userCalls[0].options).toEqual({
			expandPromptTemplates: true,
			deliverAs: "followUp",
		});
		assertMarked(userCalls[0].content, "[飞书]", "/name args");
	});

	it("opts 存在时 options 逐键透传，首行标记仍携带", () => {
		const { gateway, userCalls } = makeGateway();
		const m = createInjectedMessenger(gateway, "automation");
		m.user("任务已排队。", { deliverAs: "steer" });
		expect(userCalls[0].options).toEqual({ deliverAs: "steer" });
		assertMarked(userCalls[0].content, "[auto]", "任务已排队。");
	});

	// 返回值透传（apply 批 2 OQ1 订正）：宿主注入失败时 reject，调用方需能 await 并接住
	it("user() 返回宿主 Promise——reject 对调用方可见（async 失败路径不被丢弃）", async () => {
		const err = new Error("inject rejected");
		const gateway: InjectionGateway = {
			sendMessage: () => Promise.resolve(),
			sendUserMessage: () => Promise.reject(err),
		};
		const m = createInjectedMessenger(gateway, "human");
		await expect(m.user("/name args")).rejects.toBe(err);
	});

	it("custom() 返回宿主 Promise——resolve 值透传", async () => {
		const gateway: InjectionGateway = {
			sendMessage: () => Promise.resolve(),
			sendUserMessage: () => Promise.resolve(),
		};
		const m = createInjectedMessenger(gateway, "automation");
		await expect(m.custom("x_notice", "ok")).resolves.toBeUndefined();
	});
});
