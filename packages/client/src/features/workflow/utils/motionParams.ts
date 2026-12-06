// 把节点参数里存成 JSON 字符串、CSV 或数组的数值数组，解析成长度固定的 number[]。
// 运动规划的 action_data 与力控的 delta_xyz 都用它，缺失或非法位置回退为 0。
export const parseNumericArray = (value: unknown, length: number): number[] => {
  const fallback = Array.from({ length }, () => 0);

  if (Array.isArray(value)) {
    const values = value.map((item) => Number(item));
    return fallback.map((item, index) =>
      Number.isFinite(values[index]) ? values[index] : item,
    );
  }

  if (typeof value !== "string" || !value.trim()) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) {
      const values = parsed.map((item) => Number(item));
      return fallback.map((item, index) =>
        Number.isFinite(values[index]) ? values[index] : item,
      );
    }
  } catch {
    // 允许用户在配置里输入逗号或空格分隔的数组，JSON 解析失败后继续走宽松解析。
  }

  const values = value
    .trim()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((item) => Number(item));
  if (values.length > 0) {
    return fallback.map((item, index) =>
      Number.isFinite(values[index]) ? values[index] : item,
    );
  }

  return fallback;
};
