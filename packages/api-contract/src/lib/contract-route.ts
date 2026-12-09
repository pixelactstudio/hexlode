import type { RouteConfig } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import type { z } from "zod";

export type ContractRouteConfig = Omit<RouteConfig, "middleware">;

/** A route the API implements and clients call: `basePath` is where the API mounts its module. */
export interface ContractRoute<Route extends ContractRouteConfig = ContractRouteConfig> {
  readonly basePath: string;
  readonly route: Route;
}

export function defineContractRoute<
  Path extends string,
  Route extends Omit<ContractRouteConfig, "path"> & { path: Path },
>(basePath: string, route: Route) {
  return { basePath, route: createRoute(route) };
}

type NoInput = Record<never, never>;
type TextValue = string | string[];
type TextInput<Input> = {
  [Key in keyof Input]: Input[Key] extends TextValue | undefined ? Input[Key] : TextValue;
};

type RouteOf<Contract> = Contract extends ContractRoute<infer Route> ? Route : never;
type JsonSchemaOf<Content> = Content extends { "application/json": { schema: infer Schema extends z.ZodType } }
  ? Schema
  : never;
type FormSchemaOf<Content> = Content extends { "multipart/form-data": { schema: infer Schema extends z.ZodType } }
  ? Schema
  : never;

type ParamInput<Route> = Route extends { request: { params: infer Schema extends z.ZodType } }
  ? { param: TextInput<z.input<Schema>> }
  : NoInput;
type QueryInput<Route> = Route extends { request: { query: infer Schema extends z.ZodType } }
  ? { query: TextInput<z.input<Schema>> }
  : NoInput;
type JsonInput<Route> = Route extends { request: { body: { content: infer Content } } }
  ? [JsonSchemaOf<Content>] extends [never]
    ? NoInput
    : { json: z.input<JsonSchemaOf<Content>> }
  : NoInput;
type FormInput<Route> = Route extends { request: { body: { content: infer Content } } }
  ? [FormSchemaOf<Content>] extends [never]
    ? NoInput
    : { form: z.input<FormSchemaOf<Content>> }
  : NoInput;

export type ContractRequestInput<Route> = ParamInput<Route> & QueryInput<Route> & JsonInput<Route> & FormInput<Route>;

export type ContractParam<Contract extends ContractRoute> =
  ContractRequestInput<RouteOf<Contract>> extends { param: infer Param } ? Param : never;

export type ContractQuery<Contract extends ContractRoute> =
  ContractRequestInput<RouteOf<Contract>> extends { query: infer Query } ? Query : never;

export type ContractJson<Contract extends ContractRoute> =
  ContractRequestInput<RouteOf<Contract>> extends { json: infer Json } ? Json : never;

export type ContractForm<Contract extends ContractRoute> =
  ContractRequestInput<RouteOf<Contract>> extends { form: infer Form } ? Form : never;

export type ContractResponse<Contract extends ContractRoute, Status extends number = 200> =
  RouteOf<Contract> extends { responses: { [Code in Status]: { content: infer Content } } }
    ? z.output<JsonSchemaOf<Content>>
    : never;
