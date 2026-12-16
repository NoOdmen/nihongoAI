/**
 * source code: https://github.com/standard-schema/standard-schema
 * @license MIT
 */
// Vendored from Standard Schema v1.
interface StandardTypedV1<Input = unknown, Output = Input> {
  readonly '~standard': StandardTypedV1.Props<Input, Output>;
}
declare namespace StandardTypedV1 {
  export interface Props<Input = unknown, Output = Input> {
    readonly version: 1;
    readonly vendor: string;
    readonly types?: Types<Input, Output> | undefined;
  }
  export interface Types<Input = unknown, Output = Input> {
    readonly input: Input;
    readonly output: Output;
  }
  export type InferInput<Schema extends StandardTypedV1> = NonNullable<Schema['~standard']['types']>['input'];
  export type InferOutput<Schema extends StandardTypedV1> = NonNullable<Schema['~standard']['types']>['output'];
}
interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': StandardSchemaV1.Props<Input, Output>;
}
declare namespace StandardSchemaV1 {
  export interface Props<Input = unknown, Output = Input> extends StandardTypedV1.Props<Input, Output> {
    readonly validate: (value: unknown, options?: StandardSchemaV1.Options | undefined) => Result<Output> | Promise<Result<Output>>;
  }
  export type Result<Output> = SuccessResult<Output> | FailureResult;
  export interface SuccessResult<Output> {
    readonly value: Output;
    readonly issues?: undefined;
  }
  export interface Options {
    readonly libraryOptions?: Record<string, unknown> | undefined;
  }
  export interface FailureResult {
    readonly issues: ReadonlyArray<Issue>;
  }
  export interface Issue {
    readonly message: string;
    readonly path?: ReadonlyArray<PropertyKey | PathSegment> | undefined;
  }
  export interface PathSegment {
    readonly key: PropertyKey;
  }
  export interface Types<Input = unknown, Output = Input> extends StandardTypedV1.Types<Input, Output> {}
  export type InferInput<Schema extends StandardTypedV1> = StandardTypedV1.InferInput<Schema>;
  export type InferOutput<Schema extends StandardTypedV1> = StandardTypedV1.InferOutput<Schema>;
}
type AnySchema = StandardSchemaV1<any, any>;
type AnyObjectSchema = StandardSchemaV1<any, object>;
type SchemaInput<S extends AnySchema> = StandardSchemaV1.InferInput<S>;
type SchemaOutput<S extends AnySchema> = StandardSchemaV1.InferOutput<S>;
type SafeParseSuccess<T> = {
  readonly success: true;
  readonly data: T;
};
type SafeParseFailure = {
  readonly success: false;
  readonly issues: ReadonlyArray<StandardSchemaV1.Issue>;
};
type SafeParseResult<T> = SafeParseSuccess<T> | SafeParseFailure;
type SRSSchemaTypes<Input = unknown, Output = Input> = {
  input: Input;
  output: Output;
};
interface SRSSchema<Definition extends SRSSchemaTypes> extends StandardSchemaV1<Definition['input'], Definition['output']> {
  readonly '~standard': Omit<StandardSchemaV1.Props<Definition['input'], Definition['output']>, 'validate'> & {
    readonly validate: (value: unknown, options?: StandardSchemaV1.Options | undefined) => StandardSchemaV1.Result<Definition['output']>;
  };
  parse(input: unknown): Definition['output'];
  safeParse(input: unknown): SafeParseResult<Definition['output']>;
}
type FieldDefault<Schema extends AnyObjectSchema, DefaultContext> = (ctx: DefaultContext) => SchemaInput<Schema>;
declare const emptyObjectSchema: SRSSchema<{
  input: {
    [x: string]: never;
  };
  output: {
    [x: string]: never;
  };
}>;
declare const numberSchema: SRSSchema<{
  input: {};
  output: number;
}>;
declare const dateSchema: SRSSchema<{
  input: Date;
  output: Date;
}>;
declare const desiredRetentionSchema: SRSSchema<{
  input: number;
  output: number;
}>;
declare const elapsedDaysSchema: SRSSchema<{
  input: number;
  output: number;
}>;
declare const scheduledDaysSchema: SRSSchema<{
  input: {};
  output: number;
}>;
type FractionalDaysConfig = {
  readonly fractionalDays: boolean;
};
declare const fractionalDaysConfigSchema: SRSSchema<{
  input: {
    readonly fractionalDays?: boolean | undefined;
  };
  output: {
    readonly fractionalDays: boolean;
  };
}>;
interface HasSchema<Key extends PropertyKey> {
  readonly schema: { readonly [K in Key]: AnySchema; };
}
type SchemaOf<T, Key extends PropertyKey> = T extends HasSchema<Key> ? T['schema'][Key] : never;
type SchemaOutputOf<T, Key extends PropertyKey> = SchemaOutput<SchemaOf<T, Key>>;
type SchemaInputOf<T, Key extends PropertyKey> = SchemaInput<SchemaOf<T, Key>>;
interface LazyIterable<Value> extends Iterable<Value> {
  map<MappedValue>(callback: (value: Value) => MappedValue): MappedValue[];
  [Symbol.iterator](): IterableIterator<Value>;
}
declare function createLazyIterable<const Key, Value>(keys: readonly Key[], getValue: (key: Key) => Value): LazyIterable<Value>;
type MiddlewareRuntimeHandler<Context> = (ctx: Context, next: () => void) => void;
declare function runMiddlewares<Context>(handlers: readonly (MiddlewareRuntimeHandler<Context> | undefined)[], context: Context, terminal: (ctx: Context) => void): void;
/** biome-ignore-all lint/suspicious/noExplicitAny: wildcard constraint for generic bounds */
type IsAny<T> = unknown extends T ? [keyof T] extends [never] ? false : true : false;
type Primitive = null | undefined | string | number | boolean | symbol | bigint;
type ConstructorInstance<T> = T extends (abstract new (...args: any) => infer I) ? IsAny<I> extends true ? never : unknown extends I ? never : keyof I extends never ? never : I : never;
type ConstructorInstances<T> = { [K in keyof T]: ConstructorInstance<T[K]>; }[keyof T];
type GlobalBuiltIn = { [K in keyof typeof globalThis]: K extends 'Object' ? never : ConstructorInstance<(typeof globalThis)[K]>; }[keyof typeof globalThis];
type GlobalNamespaceBuiltIn<K extends PropertyKey> = K extends keyof typeof globalThis ? ConstructorInstances<(typeof globalThis)[K]> : never;
type TemporalBuiltIn = GlobalNamespaceBuiltIn<'Temporal'>;
type BuiltIn = Primitive | GlobalBuiltIn | TemporalBuiltIn;
type Prettify<T> = [T] extends [BuiltIn] ? T : { [K in keyof T]: T[K]; } & {};
type EmptyObject = Record<PropertyKey, never>;
type EmptyPart = Record<never, never>;
type MergePart<Value> = [Value] extends [never] ? EmptyPart : Value;
type Mutable<T> = { -readonly [Key in keyof T]: T[Key]; };
type MutableRecord = Record<PropertyKey, unknown>;
/** @internal */
type Unset = 'unset' & {
  __brand: 'srs-kit';
};
type IsNonEmptyObject<T> = T extends object ? keyof T extends never ? false : true : false;
type Assign<TLeft, TRight> = TLeft extends any ? TRight extends any ? IsNonEmptyObject<TLeft> extends false ? TRight : IsNonEmptyObject<TRight> extends false ? TLeft : keyof TLeft & keyof TRight extends never ? TLeft & TRight : Omit<TLeft, keyof TRight> & TRight : never : never;
/**
 * Assign with readonly control. Keys and modifiers come from Assign, but
 * values are read from Left/Right directly, so a field inherited through N
 * nested AssignFields resolves in N mapped steps instead of going through
 * each level's Omit (keeps chained scheduler use() below TS2589).
 */
type AssignFields<Left, Right, Modifier extends 'readonly' | 'mutable' | 'preserve'> = Left extends any ? Right extends any ? AssignFieldsOf<Left, Right, Modifier, Assign<Left, Right>> : never : never;
type AssignFieldsOf<Left, Right, Modifier extends 'readonly' | 'mutable' | 'preserve', Fields> = Modifier extends 'readonly' ? { readonly [Key in keyof Fields]: Key extends keyof Right ? Right[Key] : Left[Key & keyof Left]; } : Modifier extends 'mutable' ? { -readonly [Key in keyof Fields]: Key extends keyof Right ? Right[Key] : Left[Key & keyof Left]; } : { [Key in keyof Fields]: Key extends keyof Right ? Right[Key] : Left[Key & keyof Left]; };
type IntersectAssign<TLeft, TRight> = TLeft extends any ? TRight extends any ? IsNonEmptyObject<TLeft> extends false ? TRight : IsNonEmptyObject<TRight> extends false ? TLeft : TRight & TLeft : never : never;
type Constrain<T, TConstraint, TDefault = TConstraint> = (T extends TConstraint ? T : never) | TDefault;
type FirstChar<S extends string> = S extends `${infer C}${string}` ? C : never;
type NumericKeysWithPrefix<C extends string, T extends object> = { [K in string & keyof T]: T[K] extends number ? K extends `${C}${string}` ? K : never : never; }[string & keyof T];
type BoundsPrefix<Key extends string, T extends object> = NumericKeysWithPrefix<FirstChar<Key>, T> extends Key ? FirstChar<Key> : string;
type DeepPartial<T> = T extends object ? { [P in keyof T]?: DeepPartial<T[P]>; } : T;
type UnionToIntersection<T> = (T extends any ? (arg: T) => any : never) extends ((arg: infer U) => any) ? U : never;
type ExtractObjects<TUnion> = Exclude<TUnion, ReadonlyArray<any> | Primitive>;
type MergeAllObjects<TUnion, TIntersected = UnionToIntersection<ExtractObjects<TUnion>>> = [keyof TIntersected] extends [never] ? never : { [TKey in keyof TIntersected]: TUnion extends any ? TUnion[TKey & keyof TUnion] : never; };
type AnyFn = ((...args: any[]) => unknown) & Record<keyof any, unknown>;
declare function isObject(value: unknown): value is Record<string, unknown>;
declare function isFiniteNumber(value: unknown): value is number;
declare function isFunction(fn: unknown): fn is AnyFn;
declare const run: <TValue>(fn: () => TValue) => TValue;
declare function noop(): void;
declare function assert(condition: boolean, msg?: string): asserts condition;
declare const emptyRecordPrototype: object;
declare function assignObjectFields(target: object, source: object): void;
/**
 * Shallow-copy own enumerable string and symbol values.
 * Later sources override earlier sources.
 *
 * This is a record merge, not a general-purpose Object.assign replacement.
 */
declare function assignEnumerableDataFields<T extends object>(target: T, ...sources: readonly unknown[]): T;
declare function defineSchema<Input, Output = Input>(validate: (value: unknown) => StandardSchemaV1.Result<Output>): SRSSchema<{
  input: Prettify<Input>;
  output: Prettify<Output>;
}>;
declare function parse<S extends AnySchema>(schema: S, input: unknown): SchemaOutput<S>;
declare class SRSSchemaError extends Error {
  readonly issues: ReadonlyArray<StandardSchemaV1.Issue>;
  constructor(issues: ReadonlyArray<StandardSchemaV1.Issue>);
}
export { SafeParseFailure as $, noop as A, FractionalDaysConfig as B, assert as C, isFiniteNumber as D, emptyRecordPrototype as E, createLazyIterable as F, elapsedDaysSchema as G, FieldDefault as H, HasSchema as I, scheduledDaysSchema as J, emptyObjectSchema as K, SchemaInputOf as L, MiddlewareRuntimeHandler as M, runMiddlewares as N, isFunction as O, LazyIterable as P, SRSSchemaTypes as Q, SchemaOf as R, Unset as S, assignObjectFields as T, dateSchema as U, fractionalDaysConfigSchema as V, desiredRetentionSchema as W, AnySchema as X, AnyObjectSchema as Y, SRSSchema as Z, Mutable as _, AssignFields as a, StandardTypedV1 as at, Prettify as b, DeepPartial as c, FirstChar as d, SafeParseResult as et, IntersectAssign as f, MergePart as g, MergeAllObjects as h, Assign as i, StandardSchemaV1 as it, run as j, isObject as k, EmptyObject as l, IsNonEmptyObject as m, defineSchema as n, SchemaInput as nt, BoundsPrefix as o, IsAny as p, numberSchema as q, parse as r, SchemaOutput as rt, Constrain as s, SRSSchemaError as t, SafeParseSuccess as tt, EmptyPart as u, MutableRecord as v, assignEnumerableDataFields as w, UnionToIntersection as x, NumericKeysWithPrefix as y, SchemaOutputOf as z };
//# sourceMappingURL=index-CfmOkTeE.d.ts.map