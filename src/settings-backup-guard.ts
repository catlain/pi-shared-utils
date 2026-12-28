/**
 * Settings 结构设防（settings-backup 的拒绝错误构造）
 *
 * patchSettingsSectionWithBackup 的两向结构判定（design D1/D2）命中时，
 * 由本模块构造带「四要素」文案的 SchemaError：
 *   当前形态 / 拒绝原因 / 正确姿势 / 污染恢复
 *
 * 设防恒生效、不受 validate 开关控制——它针对的是「操作与数据形态不匹配」的
 * 结构性错误，放行必产 {"0": …} 污染或静默清空，无合法跳过场景。
 *
 * 判定本身在 settings-backup.ts 的分派路径上（判定①在对象分支入口、
 * 判定②在数组分支入口），本模块只负责报错文案。
 */

import type { SchemaError } from "./project-config";

/** 结构设防拒绝的种类：对应判定①（merge-on-array）/ 判定②（array-op-on-non-array） */
export type StructuralGuardKind = "merge-on-array" | "array-op-on-non-array";

/**
 * 构造结构设防拒绝错误（文案四要素：当前形态 / 拒绝原因 / 正确姿势 / 污染恢复）
 *
 * @param section - 被操作的 settings.json 顶层 key
 * @param currentVal - section 当前值（用于形态描述与长度提示）
 * @param kind - 拒绝种类
 */
export function buildStructuralGuardError(
	section: string,
	currentVal: unknown,
	kind: StructuralGuardKind,
): SchemaError {
	const actualType = currentVal === null ? "null" : Array.isArray(currentVal) ? "array" : typeof currentVal;
	const lengthHint = Array.isArray(currentVal) ? `（${currentVal.length} 项）` : "";
	const howTo =
		'【正确姿势】patch 使用数组操作键：{"addItem": …} 添加、{"removeItem": "npm:pkg"} 或 {"removeItem": {"source": …}} 删除、' +
		'{"replaceItem": {"match": …, "replacement": …}} 替换（section 当前值必须是数组）；';
	const recovery =
		'【污染恢复】若 section 已被污染成对象形态（如 {"0": …}），可用 settings-list-backups 查看备份、' +
		"settings_rollback 回滚，或手工编辑 settings.json 修复后再操作。";

	if (kind === "array-op-on-non-array") {
		return {
			section,
			key: section,
			expectedType: "array",
			actualType,
			description:
				`配置 "${section}" 结构设防拒绝：【当前形态】section 当前值是 ${actualType}（非数组形态）；` +
				"【拒绝原因】patch 含数组操作键（addItem/removeItem/replaceItem），数组操作只能作用于数组 section，" +
				"继续执行会以空数组/defaults 为基线整体覆盖、丢弃现有数据；" +
				howTo + recovery,
		};
	}
	// merge-on-array：section 是数组 + patch 无操作键
	return {
		section,
		key: section,
		expectedType: "object",
		actualType: "array",
		description:
			`配置 "${section}" 结构设防拒绝：【当前形态】section 当前值是数组${lengthHint}；` +
			"【拒绝原因】patch 不含任何数组操作键（addItem/removeItem/replaceItem），按对象 merge 处理会把数组" +
			'展开成 {"0": …} 的对象形态、污染配置；' +
			howTo + recovery,
	};
}
