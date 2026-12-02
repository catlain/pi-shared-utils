/**
 * LLM 调用共享模块 — 从 ExtensionContext 构建统一的 LLM 调用接口
 *
 * 消费方（子路径导入 `@pi-atelier/shared-utils/llm`，不进主 barrel 以隔离 pi-ai 依赖）：
 * - pi-shepherd：规则 llmJudge 二级判定（是/否语义精判）
 * - pi-smart-compact：两阶段压缩的意图总结与工具去留判断
 *
 * 模型解析行为：modelId 可解析（"provider/model"）时用指定模型；
 * 未传或不可解析时回退 ctx.model（当前会话模型）。
 */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Model } from "@earendil-works/pi-ai";
import { completeSimple } from "@earendil-works/pi-ai/compat";

/** LLM caller 函数签名 */
export type LLMCaller = (
	system: string,
	user: string,
	signal?: AbortSignal,
) => Promise<string>;

/** createLLMCaller 选项 */
export interface CreateLLMCallerOptions {
	/** 错误信息前缀（如 "[smart-compact]"），默认 "[llm-caller]" */
	label?: string;
	/** 采样温度（判定/分类类调用传低值如 0.1 以稳定输出；缺省不传 = 走 provider 默认） */
	temperature?: number;
	/** registry-miss 回退实际发生时回调（ADR-0079 修订 / design D3）：requested=请求的显式 id，used=回退后实际使用的模型；仅回退发生时触发一次，正常路径零调用 */
	onModelFallback?: (requested: string, used: Model<any>) => void;
}

/**
 * 从 ExtensionContext 创建 LLM 调用函数。
 * 每次调用时解析模型与凭据，支持指定模型 ID（用于用便宜模型做判断类任务）。
 * modelId 格式: "provider/model-name"，不可解析时回退 ctx.model。
 */
export function createLLMCaller(
	ctx: ExtensionContext,
	modelId?: string,
	options?: CreateLLMCallerOptions,
): LLMCaller {
	const label = options?.label ?? "[llm-caller]";
	return async (
		system: string,
		user: string,
		signal?: AbortSignal,
	): Promise<string> => {
		let model = ctx.model;
		let fellBack = false;
		let registryMiss = false;
		if (modelId) {
			const sepIdx = modelId.indexOf("/");
			if (sepIdx > 0) {
				const provider = modelId.slice(0, sepIdx);
				const id = modelId.slice(sepIdx + 1);
				const found = ctx.modelRegistry.find(provider, id);
				model = found ?? ctx.model;
				// fellBack 判定与既有行为一致（含 find 命中同一模型对象时仍视为回退的 console.warn 边界）
				fellBack = model === ctx.model;
				// registry-miss 严格判定：仅 find 未命中（或 modelId 不可解析），不含命中同对象边界
				registryMiss = !found;
			} else {
				fellBack = true;
				registryMiss = true;
			}
		}
		if (fellBack) {
			console.warn(`${label} 指定模型 "${modelId}" 不可解析/未找到，回退会话模型 ${ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "(无)"}`);
		}
		if (modelId && registryMiss && model && options?.onModelFallback) {
			// ADR-0079 修订（design D3）：回退实际发生处单一事实源通知（model 为 undefined 时调用方走「模型不可用」失败路径，无需通知）
			options.onModelFallback(modelId, model);
		}
		if (!model) {
			throw new Error(`${label} 模型不可用: ${modelId ?? "session model"}`);
		}

		const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
		if (!auth.ok) {
			throw new Error(`${label} API key 不可用: ${auth.error}`);
		}

		const result = await completeSimple(
			model,
			{
				systemPrompt: system,
				messages: [
					{
						role: "user" as const,
						content: [{ type: "text" as const, text: user }],
						timestamp: Date.now(),
					},
				],
			},
			{
				maxTokens: 4096,
				apiKey: auth.apiKey,
				headers: auth.headers,
				signal,
				...(options?.temperature !== undefined && {
					temperature: options.temperature,
				}),
			},
		);

		if (result.stopReason === "error") {
			throw new Error(
				`${label} LLM 调用失败: ${result.errorMessage ?? "unknown"}`,
			);
		}

		return result.content
			.filter(
				(c: { type: string }): c is { type: "text"; text: string } =>
					c.type === "text",
			)
			.map((c) => c.text)
			.join("\n");
	};
}
