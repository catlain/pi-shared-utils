/**
 * Token 估算 — 全生态唯一入口（实现唯一归宿主 SDK）
 *
 * 文本级 estimateTokens(text) 转调宿主 SDK 公开导出的 estimateTokens
 * （实参为仅含该文本的 user 消息视图），消息级 estimateTokensForMessage
 * 直接透传宿主函数（同一引用，不改写其规则）。估算规则随宿主实现
 * （chars/4，按消息角色计字符，含图片与工具调用规则），shared-utils
 * 不自持字符估算实现。「对纯文本返回值与自持时代（ceil(len/4)）逐值
 * 相同」仅就宿主公开导出口径（上游原样 chars/4）而言，并随宿主演进：
 * 运行态经宿主 bundle 内本地 patch 已切 CJK 口径（中文不再按 chars/4
 * 低估），上游采纳 CJK 估算后口径随之统一。
 *
 * 消费方：pi-context-manager（distill/processor/collect/payload）、
 * pi-shepherd（context-restore 预算）等。SHALL 经本入口取用：
 * SHALL NOT 在各自包内复制或另行实现宿主的字符估算规则，
 * SHALL NOT 绕过本入口直接从宿主包导入估算函数（测试代码为核对
 * 与宿主函数等价而直接引用宿主函数的情形除外），SHALL NOT 另起
 * 别名（est / estTokens 等历史名字已废弃 —— unify-protected-doc-list
 * 归档审计 S5 收敛）。
 */
import { estimateTokens as estimateHostTokens } from "@earendil-works/pi-coding-agent";

/** 文本级 token 估算：转调宿主估算器对仅含该文本的 user 消息视图的估算 */
export function estimateTokens(text: string): number {
	// UserMessage 必填 timestamp（宿主 user 分支只读 content，timestamp 不参与估算）
	return estimateHostTokens({ role: "user", content: text, timestamp: 0 });
}

/** 消息级 token 估算：直接透传宿主估算函数（同一引用，规则不改写） */
export const estimateTokensForMessage = estimateHostTokens;
