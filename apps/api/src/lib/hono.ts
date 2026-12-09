import type { RouteConfig, RouteHandler } from "@hono/zod-openapi";
import type { MiddlewareHandler } from "hono";
import { OpenAPIHono } from "@hono/zod-openapi";

import type { ContractRoute, ContractRouteConfig } from "@hexlode/api-contract/lib/contract-route";
import type { Auth } from "@hexlode/auth";

import { ValidationError } from "./errors";
import type { Principal } from "./principal";

export interface AppBindings {
  /** The peer address of the connection, from `Bun.serve`'s `requestIP`. */
  clientAddress?: string | undefined;
}

export interface AppVariables {
  requestId: string;
  auth: Auth;
  clientIp: string;
  /** Who is calling: a signed-in user or an API key, or null for anonymous requests. */
  principal: Principal | null;
}

export interface AppEnv {
  Bindings: AppBindings;
  Variables: AppVariables;
}

export type Router = OpenAPIHono<AppEnv>;

/** A router whose request validation failures become the API's 400 error envelope. */
export function createRouter(): Router {
  return new OpenAPIHono<AppEnv>({
    defaultHook: (result) => {
      if (!result.success) throw new ValidationError(result.error);
    },
  });
}

export function defineRoute<Route extends RouteConfig>(route: Route, handler: RouteHandler<Route, AppEnv>) {
  return { route, handler };
}

/** Binds a contract route to the API with the middleware that guards it, which runs before validation. */
export function implementRoute<
  Route extends ContractRouteConfig,
  const Middleware extends readonly MiddlewareHandler<AppEnv>[],
>(contract: ContractRoute<Route>, middleware: Middleware): Route & { middleware: [...Middleware] } {
  return { ...contract.route, middleware: [...middleware] };
}
