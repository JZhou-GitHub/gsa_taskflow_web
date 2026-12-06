import type { NextFunction, Request, Response } from "express";
import type { RpaasAuthSession } from "@geniestudio/shared";
import { AuthError, introspect, readOrgHeaders } from "./rpaasAuthService";

export const sendAuthError = (res: Response, error: unknown): void => {
  const authError = error instanceof AuthError
    ? error
    : new AuthError(503, "鉴权服务暂时不可用", "AUTH_SERVICE_UNAVAILABLE");
  res.status(authError.status).json({
    code: authError.status,
    message: authError.message,
    data: null,
  });
};

export const requireAuth = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    res.locals.auth = await introspect(req.headers.cookie, readOrgHeaders(req.headers));
    next();
  } catch (error) {
    sendAuthError(res, error);
  }
};

export const getAuth = (res: Response): RpaasAuthSession => {
  const auth = res.locals.auth as RpaasAuthSession | undefined;
  if (!auth) {
    throw new AuthError(401, "缺少已验证的会话上下文", "UNAUTHORIZED");
  }
  return auth;
};
