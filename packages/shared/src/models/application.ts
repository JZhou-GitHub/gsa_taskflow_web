import type { WorkflowDag } from "../workflow/types.js";

export interface DesktopInfo {
  platform: NodeJS.Platform;
  arch: string;
  versions: {
    electron: string;
    chrome: string;
    node: string;
  };
}

export interface SelectedTaskflowYamlFile {
  filePath: string;
  fileName: string;
  content: string;
}

export interface Application {
  id: string;
  name: string;
  description: string;
  runtime: Record<string, unknown>;
  status: "draft" | "published" | "archived";
  version: number;
  extra: Record<string, unknown>;
  dag: WorkflowDag;
  taskflowYaml: string;
  tenantId?: string | null;
  projectId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApplicationQuery {
  keyword?: string;
  status?: Application["status"];
  page?: number;
  pageSize?: number;
}

export interface CreateApplicationInput {
  name: string;
  description?: string;
  runtime?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}

export interface UpdateApplicationInput {
  id: string;
  name?: string;
  description?: string;
  runtime?: Record<string, unknown>;
  status?: Application["status"];
  extra?: Record<string, unknown>;
  dag?: WorkflowDag;
  taskflowYaml?: string;
}
