import type { AppLanguage } from "@geniestudio/shared";

let applicationLanguage: AppLanguage = "zh-CN";

export const normalizeApplicationLanguage = (language: unknown): AppLanguage =>
  language === "en-US" ? "en-US" : "zh-CN";

export const setApplicationLanguage = (language: AppLanguage): void => {
  applicationLanguage = language;
};

export const getApplicationLanguage = (): AppLanguage => applicationLanguage;
