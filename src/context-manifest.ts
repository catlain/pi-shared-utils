/**
 * context-manifest 路径契约（单一事实源）
 *
 * distill manifest 按会话隔离的落盘路径：
 *   `<AGENT_DIR>/distill/<sessionId || "anon">/manifest.json`
 *
 * 消费方：pi-context-manager（distill manifest 读写，批 2 起委托本函数）。
 * 路径拼接逻辑 SHALL 仅存在于此，下游引用而非复制拼接。
 * 纯函数、零 I/O——目录创建由写入方负责（mkdirSync recursive）。
 */

import { join } from "node:path";
import { AGENT_DIR } from "./paths";

/** 空 sessionId 归并目录名：沿 ADR-010，空 sid 不落 distill 根目录 */
export const ANON_DIR_NAME = "anon";

/**
 * 返回指定会话的 distill manifest 路径。
 *
 * `AGENT_DIR` 继承 paths 模块的 `PI_AGENT_DIR` 环境变量覆盖语义
 * （`||` 回退：空字符串同样回落默认 `~/.pi/agent`）。
 * 与消费方既有实现（pi-context-manager getManifestPath）在默认环境下
 * 逐字符等价：同 sid → 同路径，委托切换零行为变化。
 */
export function getContextManifestPath(sessionId: string): string {
	return join(AGENT_DIR, "distill", sessionId || ANON_DIR_NAME, "manifest.json");
}
