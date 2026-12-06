/**
 * VariableManager — 工作流变量作用域管理。
 *
 * 采用原型链式 ScopeContext：
 *   - 根作用域：系统变量 + 输入变量
 *   - 子作用域：循环/分支等隔离场景
 *   - resolve() 从当前作用域向上查找，O(n)，n ≤ 10
 *
 * 使用示例:
 *   const rootScope = variableManager.createRootScope({ robot_ip: "192.168.1.100" });
 *   rootScope.set("target_pose", [0,0,0,0,0,0,1], "node-001");
 *   const pose = rootScope.resolve("target_pose"); // → [0,0,0,0,0,0,1]
 */

export interface VariableValue {
  value: unknown;
  setByNodeId: string;
  setAt: string;
}

export interface ScopeContext {
  readonly isIsolated: boolean;
  readonly id: string;

  /** 在当前作用域设置变量 */
  set(name: string, value: unknown, nodeId: string): void;

  /** 仅从当前作用域获取（不向上查找） */
  getOwn(name: string): VariableValue | undefined;

  /** 链式查找：当前作用域 → 父 → ... → 根 */
  resolve(name: string): VariableValue | undefined;

  /** 创建子作用域 */
  createChild(isolated?: boolean): ScopeContext;

  /** 导出当前作用域所有变量（含继承）为普通对象 */
  toPlainObject(): Record<string, unknown>;
}

const now = (): string => new Date().toISOString();

class Scope implements ScopeContext {
  readonly id: string;
  readonly isIsolated: boolean;
  private readonly parent: Scope | null;
  private readonly variables: Map<string, VariableValue>;

  constructor(parent: Scope | null, isolated = false) {
    this.id = `scope-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    this.parent = parent;
    this.isIsolated = isolated;
    this.variables = new Map();
  }

  set(name: string, value: unknown, nodeId: string): void {
    this.variables.set(name, {
      value,
      setByNodeId: nodeId,
      setAt: now(),
    });
  }

  getOwn(name: string): VariableValue | undefined {
    return this.variables.get(name);
  }

  resolve(name: string): VariableValue | undefined {
    const own = this.variables.get(name);
    if (own !== undefined) {
      return own;
    }

    // 隔离作用域不向上查找
    if (this.isIsolated) {
      return undefined;
    }

    // 链式向上查找
    let current = this.parent;
    while (current) {
      const found = current.getOwn(name);
      if (found !== undefined) {
        return found;
      }
      if (current.isIsolated) {
        break;
      }
      current = current.parent;
    }

    return undefined;
  }

  createChild(isolated = false): ScopeContext {
    return new Scope(this, isolated);
  }

  toPlainObject(): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    // 先从根向上收集（确保子作用域的值覆盖父）
    const collected = new Map<string, unknown>();

    // 收集所有非隔离祖先的变量
    const ancestors: Scope[] = [];
    let current: Scope | null = this.parent;
    while (current) {
      if (current.isIsolated) {
        break;
      }
      ancestors.unshift(current);
      current = current.parent;
    }

    for (const ancestor of ancestors) {
      for (const [key, val] of ancestor.variables.entries()) {
        collected.set(key, val.value);
      }
    }

    // 当前作用域的值覆盖祖先
    for (const [key, val] of this.variables.entries()) {
      collected.set(key, val.value);
    }

    return Object.fromEntries(collected);
  }
}

class VariableManager {
  createRootScope(inputVariables?: Record<string, unknown>): ScopeContext {
    const root = new Scope(null, false);

    // 注入系统变量
    root.set("TIMESTAMP", now(), "system");
    root.set("PLATFORM", process.platform, "system");

    // 注入用户输入变量
    if (inputVariables) {
      for (const [key, value] of Object.entries(inputVariables)) {
        root.set(key, value, "system");
      }
    }

    return root;
  }
}

export const variableManager = new VariableManager();
