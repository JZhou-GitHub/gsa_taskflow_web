import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  summarizeWorkflowDag,
  type Application,
  type ApplicationQuery,
  type CreateApplicationInput,
  type Page,
  type UpdateApplicationInput,
  type WorkflowDag,
  type RpaasAuthSession,
} from "@geniestudio/shared";
import { NODE_DEFINITION_SEEDS, seedNodeDefinitions } from "./nodeDefinitionSeeds";
import { buildScopeCondition, requireWriteOwner } from "./auth/scope";

interface ApplicationRow {
  id: string;
  name: string;
  description: string;
  runtime: string;
  status: Application["status"];
  version: number;
  extra: string;
  dag: string;
  taskflow_yaml: string;
  tenant_id: string | null;
  project_id: string | null;
  created_at: string;
  updated_at: string;
}

const emptyDag = (): WorkflowDag => ({
  version: 1,
  nodes: [],
  edges: [],
});

const createInitialDag = (): WorkflowDag => {
  const startId = `special.start-${randomUUID()}`;
  const endId = `special.end-${randomUUID()}`;

  return {
    version: 1,
    nodes: [
      {
        id: startId,
        type: "special.start",
        name: "special.start",
        displayName: "开始",
        category: "special",
        params: {
          runMode: "live",
        },
        outputs: [
          { name: "start_time", type: "string", label: "启动时间" },
          { name: "input", type: "object", label: "启动输入" },
        ],
        ui: {
          position: { x: 96, y: 180 },
        },
      },
      {
        id: endId,
        type: "special.end",
        name: "special.end",
        displayName: "结束",
        category: "special",
        params: {
          resultStatus: "success",
        },
        outputs: [
          { name: "end_time", type: "string", label: "结束时间" },
          { name: "summary", type: "object", label: "结果摘要" },
        ],
        ui: {
          position: { x: 420, y: 180 },
        },
      },
    ],
    edges: [],
  };
};

const normalizeInitialDag = (dag: WorkflowDag): WorkflowDag =>
  dag.nodes.length === 0 && dag.edges.length === 0 ? createInitialDag() : dag;

const now = (): string => new Date().toISOString();

const debugLog = (message: string, details?: unknown): void => {
  if (process.env.NODE_ENV !== "production") {
    console.debug(`[应用仓储] ${message}`, details ?? "");
  }
};

const parseJson = <T>(value: string, fallback: T): T => {
  try {
    return JSON.parse(value) as T;
  } catch (error) {
    debugLog("JSON 解析失败，使用默认值", error);
    return fallback;
  }
};

const stringifyJson = (value: unknown): string => JSON.stringify(value ?? {});
const executionStatusSqlValues =
  "'pending', 'running', 'completed', 'partial', 'failed', 'stopped', 'stop_unconfirmed', 'timeout'";

let database: Database.Database | null = null;

interface TableColumnInfo {
  name: string;
}

const getDatabasePath = (): string => {
  const dataDir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  return path.join(dataDir, "app.db");
};

const ensureColumn = (
  db: Database.Database,
  tableName: string,
  columnName: string,
  columnDefinition: string,
): void => {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all() as TableColumnInfo[];
  if (columns.some((column) => column.name === columnName)) {
    return;
  }
  db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnDefinition}`);
};

const ensureExecutionIndexes = (db: Database.Database): void => {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_executions_app_id
      ON execution_history(application_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_executions_status
      ON execution_history(status);

    CREATE INDEX IF NOT EXISTS idx_node_results_exec_id
      ON execution_node_results(execution_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_node_results_status
      ON execution_node_results(status);

    CREATE INDEX IF NOT EXISTS idx_execution_events_exec_seq
      ON execution_events(execution_id, sequence);

    CREATE INDEX IF NOT EXISTS idx_execution_events_exec_time
      ON execution_events(execution_id, timestamp);
  `);
};

const ensureTenantScopeSchema = (db: Database.Database): void => {
  for (const table of [
    "applications",
    "execution_history",
    "execution_node_results",
    "execution_events",
  ]) {
    ensureColumn(db, table, "tenant_id", "tenant_id TEXT");
    ensureColumn(db, table, "project_id", "project_id TEXT");
  }

  db.exec(`
    DROP INDEX IF EXISTS idx_applications_name_active;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_name_active
      ON applications(tenant_id, project_id, name)
      WHERE deleted_at IS NULL;

    CREATE INDEX IF NOT EXISTS idx_applications_tenant_project
      ON applications(tenant_id, project_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_execution_history_tenant_project
      ON execution_history(tenant_id, project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_node_results_tenant_project
      ON execution_node_results(tenant_id, project_id, execution_id);
    CREATE INDEX IF NOT EXISTS idx_execution_events_tenant_project
      ON execution_events(tenant_id, project_id, execution_id);
  `);
};

const ensureExecutionHistoryStopUnconfirmedStatus = (db: Database.Database): void => {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'execution_history'")
    .get() as { sql: string } | undefined;
  if (!row || row.sql.includes("stop_unconfirmed")) {
    return;
  }

  // SQLite 不能直接修改 CHECK 约束；这里只重建执行历史相关表，保留已有运行记录。
  db.pragma("foreign_keys = OFF");
  try {
    const migrateExecutionTables = db.transaction(() => {
      db.exec(`
        ALTER TABLE execution_events RENAME TO execution_events_status_migration_old;
        ALTER TABLE execution_node_results RENAME TO execution_node_results_status_migration_old;
        ALTER TABLE execution_history RENAME TO execution_history_status_migration_old;

        CREATE TABLE execution_history (
          id TEXT PRIMARY KEY,
          application_id TEXT NOT NULL,
          application_name TEXT NOT NULL DEFAULT '',
          mode TEXT NOT NULL
            CHECK (mode IN ('live')),
          dag_snapshot TEXT NOT NULL,
          taskflow_yaml TEXT NOT NULL DEFAULT '',
          input_variables TEXT NOT NULL DEFAULT '{}',
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN (${executionStatusSqlValues})),
          started_at TEXT,
          finished_at TEXT,
          duration_ms INTEGER,
          error_message TEXT,
          error_node_id TEXT,
          triggered_by TEXT NOT NULL DEFAULT 'manual'
            CHECK (triggered_by IN ('manual', 'schedule', 'api')),
          created_at TEXT NOT NULL
        );

        CREATE TABLE execution_node_results (
          id TEXT PRIMARY KEY,
          execution_id TEXT NOT NULL,
          node_id TEXT NOT NULL,
          node_type TEXT NOT NULL,
          node_label TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending', 'queued', 'running', 'success', 'failed', 'skipped', 'timeout')),
          inputs TEXT NOT NULL DEFAULT '{}',
          outputs TEXT NOT NULL DEFAULT '{}',
          error TEXT,
          started_at TEXT,
          finished_at TEXT,
          duration_ms INTEGER,
          retry_count INTEGER NOT NULL DEFAULT 0,
          max_retries INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (execution_id) REFERENCES execution_history(id) ON DELETE CASCADE
        );

        CREATE TABLE execution_events (
          id TEXT PRIMARY KEY,
          execution_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          node_id TEXT,
          sequence INTEGER,
          timestamp TEXT NOT NULL,
          status TEXT,
          level TEXT,
          message TEXT,
          payload TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (execution_id) REFERENCES execution_history(id) ON DELETE CASCADE
        );

        INSERT INTO execution_history (
          id, application_id, application_name, mode, dag_snapshot, taskflow_yaml,
          input_variables, status, started_at, finished_at, duration_ms,
          error_message, error_node_id, triggered_by, created_at
        )
        SELECT
          id,
          application_id,
          application_name,
          'live',
          dag_snapshot,
          taskflow_yaml,
          input_variables,
          CASE
            WHEN status IN (${executionStatusSqlValues}) THEN status
            WHEN lower(status) IN ('running', 'run', 'started', 'processing') THEN 'running'
            WHEN lower(status) IN ('over', 'completed', 'complete', 'done', 'success', 'succeeded') THEN 'completed'
            WHEN lower(status) IN ('partial') THEN 'partial'
            WHEN lower(status) IN ('error', 'failed', 'fail') THEN 'failed'
            WHEN lower(status) IN ('canceled', 'cancelled', 'stopped', 'stop') THEN 'stopped'
            WHEN lower(status) = 'stop_unconfirmed' THEN 'stop_unconfirmed'
            WHEN lower(status) = 'timeout' THEN 'timeout'
            ELSE 'failed'
          END,
          started_at,
          finished_at,
          duration_ms,
          error_message,
          error_node_id,
          CASE
            WHEN triggered_by IN ('manual', 'schedule', 'api') THEN triggered_by
            WHEN lower(triggered_by) IN ('manual', 'schedule', 'api') THEN lower(triggered_by)
            ELSE 'manual'
          END,
          created_at
        FROM execution_history_status_migration_old;

        INSERT INTO execution_node_results (
          id, execution_id, node_id, node_type, node_label, status, inputs,
          outputs, error, started_at, finished_at, duration_ms, retry_count,
          max_retries, created_at
        )
        SELECT
          id,
          execution_id,
          node_id,
          node_type,
          node_label,
          CASE
            WHEN status IN ('pending', 'queued', 'running', 'success', 'failed', 'skipped', 'timeout') THEN status
            WHEN lower(status) IN ('running', 'run', 'started', 'processing') THEN 'running'
            WHEN lower(status) IN ('over', 'completed', 'complete', 'done', 'success', 'succeeded') THEN 'success'
            WHEN lower(status) IN ('error', 'failed', 'fail') THEN 'failed'
            WHEN lower(status) IN ('canceled', 'cancelled', 'stopped', 'stop', 'skipped', 'skip') THEN 'skipped'
            WHEN lower(status) = 'timeout' THEN 'timeout'
            ELSE 'failed'
          END,
          inputs,
          outputs,
          error,
          started_at,
          finished_at,
          duration_ms,
          retry_count,
          max_retries,
          created_at
        FROM execution_node_results_status_migration_old;

        INSERT INTO execution_events (
          id, execution_id, event_type, node_id, sequence, timestamp, status,
          level, message, payload, created_at
        )
        SELECT
          id, execution_id, event_type, node_id, sequence, timestamp, status,
          level, message, payload, created_at
        FROM execution_events_status_migration_old;

        DROP TABLE execution_events_status_migration_old;
        DROP TABLE execution_node_results_status_migration_old;
        DROP TABLE execution_history_status_migration_old;
      `);
    });
    migrateExecutionTables();
  } finally {
    db.pragma("foreign_keys = ON");
  }
};

/**
 * 当前项目还没有引入独立 migration 框架，先用幂等 DDL 保证开发期启动即可修复库结构。
 * 后续进入交付阶段时，应把这些 SQL 拆成按版本递增的迁移文件。
 */
const migrate = (db: Database.Database): void => {
  // 当前阶段把 DAG/runtime 这类半结构化字段存成 JSON 文本，
  // 方便节点 schema 继续演进，后续稳定后再拆更细的数据表。
  db.exec(`
    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      runtime TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'published', 'archived')),
      version INTEGER NOT NULL DEFAULT 1,
      extra TEXT NOT NULL DEFAULT '{}',
      dag TEXT NOT NULL DEFAULT '{"version":1,"nodes":[],"edges":[]}',
      taskflow_yaml TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_name_active
      ON applications(name)
      WHERE deleted_at IS NULL;

    CREATE INDEX IF NOT EXISTS idx_applications_updated_at
      ON applications(updated_at DESC)
      WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS execution_history (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL,
      application_name TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL
        CHECK (mode IN ('live')),
      dag_snapshot TEXT NOT NULL,
      taskflow_yaml TEXT NOT NULL DEFAULT '',
      input_variables TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN (${executionStatusSqlValues})),
      started_at TEXT,
      finished_at TEXT,
      duration_ms INTEGER,
      error_message TEXT,
      error_node_id TEXT,
      triggered_by TEXT NOT NULL DEFAULT 'manual'
        CHECK (triggered_by IN ('manual', 'schedule', 'api')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS execution_node_results (
      id TEXT PRIMARY KEY,
      execution_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      node_type TEXT NOT NULL,
      node_label TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'queued', 'running', 'success', 'failed', 'skipped', 'timeout')),
      inputs TEXT NOT NULL DEFAULT '{}',
      outputs TEXT NOT NULL DEFAULT '{}',
      error TEXT,
      started_at TEXT,
      finished_at TEXT,
      duration_ms INTEGER,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (execution_id) REFERENCES execution_history(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS execution_events (
      id TEXT PRIMARY KEY,
      execution_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      node_id TEXT,
      sequence INTEGER,
      timestamp TEXT NOT NULL,
      status TEXT,
      level TEXT,
      message TEXT,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (execution_id) REFERENCES execution_history(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS node_definitions (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL
        CHECK (category IN ('special', 'action', 'logic')),
      label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      icon TEXT,
      default_params TEXT NOT NULL DEFAULT '{}',
      config_schema TEXT NOT NULL DEFAULT '{}',
      output_schema TEXT NOT NULL DEFAULT '{}',
      config_fields TEXT NOT NULL DEFAULT '[]',
      output_variables TEXT NOT NULL DEFAULT '[]',
      yaml_mapping TEXT NOT NULL DEFAULT '{}',
      runner_type TEXT NOT NULL DEFAULT 'yaml'
        CHECK (runner_type IN ('yaml', 'mqtt', 'internal')),
      enabled INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_node_definitions_enabled_order
      ON node_definitions(enabled, sort_order, label);
  `);
  ensureColumn(db, "execution_history", "taskflow_yaml", "taskflow_yaml TEXT NOT NULL DEFAULT ''");
  ensureExecutionHistoryStopUnconfirmedStatus(db);
  ensureExecutionIndexes(db);
  ensureTenantScopeSchema(db);
  const seededNodeDefinitionCount = seedNodeDefinitions(db);
  const seedTypes = NODE_DEFINITION_SEEDS.filter((item) => item.enabled).map((item) => item.type);
  const seedTypePlaceholders = seedTypes.map((_, index) => `@type${index}`).join(", ");
  const seedTypeParams = Object.fromEntries(seedTypes.map((type, index) => [`type${index}`, type]));

  db.prepare(
    `
      UPDATE node_definitions
      SET enabled = CASE WHEN type IN (${seedTypePlaceholders}) THEN 1 ELSE 0 END,
          updated_at = @updatedAt
    `,
  ).run({ ...seedTypeParams, updatedAt: now() });

  for (const definition of NODE_DEFINITION_SEEDS) {
    db.prepare(
      `
        UPDATE node_definitions
        SET label = @label,
            description = @description,
            summary = @summary,
            default_params = @defaultParams,
            config_schema = @configSchema,
            output_schema = @outputSchema,
            config_fields = @configFields,
            output_variables = @outputVariables,
            yaml_mapping = @yamlMapping,
            runner_type = @runnerType,
            enabled = @enabled,
            updated_at = @updatedAt
        WHERE type = @type
      `,
    ).run({
      type: definition.type,
      label: definition.label,
      description: definition.description,
      summary: definition.summary,
      defaultParams: stringifyJson(definition.defaultParams),
      configSchema: stringifyJson(definition.configSchema),
      outputSchema: stringifyJson(definition.outputSchema),
      configFields: stringifyJson(definition.configFields),
      outputVariables: stringifyJson(definition.outputs),
      yamlMapping: stringifyJson(definition.yamlMapping ?? {}),
      runnerType: definition.runnerType,
      enabled: definition.enabled ? 1 : 0,
      updatedAt: now(),
    });
  }
  debugLog("数据库迁移完成", { seededNodeDefinitionCount });
};

export const getDatabase = (): Database.Database => {
  if (database) {
    return database;
  }

  const databasePath = getDatabasePath();
  database = new Database(databasePath);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  migrate(database);
  debugLog("数据库已打开", { databasePath });
  return database;
};

const normalizeName = (name: string): string => name.trim();

const mapApplication = (row: ApplicationRow): Application => ({
  id: row.id,
  name: row.name,
  description: row.description,
  runtime: parseJson<Record<string, unknown>>(row.runtime, {}),
  status: row.status,
  version: row.version,
  extra: parseJson<Record<string, unknown>>(row.extra, {}),
  dag: normalizeInitialDag(parseJson<WorkflowDag>(row.dag, emptyDag())),
  taskflowYaml: row.taskflow_yaml,
  tenantId: row.tenant_id,
  projectId: row.project_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export class ApplicationRepository {
  add(input: CreateApplicationInput, auth: RpaasAuthSession): string {
    const owner = requireWriteOwner(auth);
    const name = normalizeName(input.name);
    if (!name) {
      throw new Error("应用名称不能为空");
    }

    const timestamp = now();
    const id = randomUUID();

    getDatabase()
      .prepare(
        `
          INSERT INTO applications (
            id, name, description, runtime, status, version,
            extra, dag, taskflow_yaml, tenant_id, project_id, created_at, updated_at
          ) VALUES (
            @id, @name, @description, @runtime, 'draft', 1,
            @extra, @dag, '', @tenantId, @projectId, @createdAt, @updatedAt
          )
        `,
      )
      .run({
        id,
        name,
        description: input.description?.trim() ?? "",
        runtime: stringifyJson(input.runtime),
        extra: stringifyJson(input.extra),
        dag: JSON.stringify(createInitialDag()),
        tenantId: owner.tenantId,
        projectId: owner.projectId,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

    debugLog("应用已创建", { id, name });
    return id;
  }

  list(query: ApplicationQuery = {}, auth: RpaasAuthSession): Page<Application> {
    const scope = buildScopeCondition(auth);
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const params: Record<string, unknown> = { ...scope.params };
    const where = ["deleted_at IS NULL", scope.sql];

    if (query.keyword?.trim()) {
      params.keyword = `%${query.keyword.trim()}%`;
      where.push("(name LIKE @keyword OR description LIKE @keyword)");
    }

    if (query.status) {
      params.status = query.status;
      where.push("status = @status");
    }

    const whereSql = where.join(" AND ");
    const totalRow = getDatabase()
      .prepare(`SELECT COUNT(*) AS total FROM applications WHERE ${whereSql}`)
      .get(params) as { total: number };

    const rows = getDatabase()
      .prepare(
        `
          SELECT id, name, description, runtime, status, version, extra, dag,
                 taskflow_yaml, tenant_id, project_id, created_at, updated_at
          FROM applications
          WHERE ${whereSql}
          ORDER BY updated_at DESC
          LIMIT @limit OFFSET @offset
        `,
      )
      .all({
        ...params,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      }) as ApplicationRow[];

    const pageResult = {
      items: rows.map(mapApplication),
      total: totalRow.total,
      page,
      pageSize,
    };
    debugLog("应用列表已读取", {
      page,
      pageSize,
      returned: pageResult.items.length,
      total: totalRow.total,
    });

    return pageResult;
  }

  getById(id: string, auth: RpaasAuthSession): Application | null {
    const scope = buildScopeCondition(auth);
    const row = getDatabase()
      .prepare(
        `
          SELECT id, name, description, runtime, status, version, extra, dag,
                 taskflow_yaml, tenant_id, project_id, created_at, updated_at
          FROM applications
          WHERE id = @id AND deleted_at IS NULL AND ${scope.sql}
        `,
      )
      .get({ id, ...scope.params }) as ApplicationRow | undefined;

    const application = row ? mapApplication(row) : null;
    debugLog("应用已读取", {
      id,
      found: Boolean(application),
      dag: application ? summarizeWorkflowDag(application.dag) : undefined,
    });
    return application;
  }

  update(input: UpdateApplicationInput, auth: RpaasAuthSession): void {
    const scope = buildScopeCondition(auth);
    const current = this.getById(input.id, auth);
    if (!current) {
      throw new Error("应用不存在");
    }

    const name = input.name === undefined ? current.name : normalizeName(input.name);
    if (!name) {
      throw new Error("应用名称不能为空");
    }

    const dag = input.dag ?? current.dag;
    getDatabase()
      .prepare(
        `
          UPDATE applications
          SET name = @name,
              description = @description,
              runtime = @runtime,
              status = @status,
              extra = @extra,
              dag = @dag,
              taskflow_yaml = @taskflowYaml,
              updated_at = @updatedAt
          WHERE id = @id AND deleted_at IS NULL AND ${scope.sql}
        `,
      )
      .run({
        id: input.id,
        ...scope.params,
        name,
        description:
          input.description === undefined ? current.description : input.description.trim(),
        runtime: stringifyJson(input.runtime ?? current.runtime),
        status: input.status ?? current.status,
        extra: stringifyJson(input.extra ?? current.extra),
        dag: JSON.stringify(dag),
        taskflowYaml: input.taskflowYaml ?? current.taskflowYaml,
        updatedAt: now(),
      });
    debugLog("应用已更新", {
      id: input.id,
      name,
      dag: summarizeWorkflowDag(dag),
      hasTaskflowYaml: Boolean(input.taskflowYaml ?? current.taskflowYaml),
    });
  }

  delete(id: string, auth: RpaasAuthSession): void {
    const scope = buildScopeCondition(auth);
    // 当前采用软删除：普通查询不可见，但保留本地工作流历史，便于数据模型演进期排查问题。
    const result = getDatabase()
      .prepare(
        `
          UPDATE applications
          SET deleted_at = @deletedAt,
              updated_at = @deletedAt
          WHERE id = @id AND deleted_at IS NULL AND ${scope.sql}
        `,
      )
      .run({ id, deletedAt: now(), ...scope.params });

    if (result.changes === 0) {
      throw new Error("应用不存在");
    }

    debugLog("应用已软删除", { id });
  }
}

export const applicationRepository = new ApplicationRepository();
