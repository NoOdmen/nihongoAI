import { I as HasSchema, L as SchemaInputOf, X as AnySchema, Y as AnyObjectSchema, b as Prettify, nt as SchemaInput, o as BoundsPrefix, rt as SchemaOutput, z as SchemaOutputOf } from "./index-CfmOkTeE.js";
import { t as Grade } from "./rating-BUflTTJE.js";
interface ModelStepInput<MemoryState extends object> {
  readonly memoryState: Readonly<MemoryState> | null;
  readonly rating: Grade;
  readonly elapsedDays: number;
  readonly retrievability?: number;
}
interface ModelReview {
  readonly rating: Grade;
  readonly deltaT: number;
}
interface ModelForwardInput<MemoryState extends object> {
  readonly history: readonly ModelReview[];
  readonly initialState?: Readonly<MemoryState> | null;
}
type ModelBoundsShape<MemoryState extends object> = { readonly [Key in string & keyof MemoryState as MemoryState[Key] extends number ? `${BoundsPrefix<Key, MemoryState>}Min` | `${BoundsPrefix<Key, MemoryState>}Max` : never]: number; };
type ModelBounds<MemoryState extends object> = Prettify<ModelBoundsShape<MemoryState>>;
type BlankModelCoreEnv = {
  readonly config?: unknown;
  readonly memoryState: object;
  readonly algorithm: unknown;
};
type ModelCoreConfig<Env extends BlankModelCoreEnv> = Env extends {
  readonly config: infer Config;
} ? Config : unknown;
interface ModelCore<Env extends BlankModelCoreEnv = BlankModelCoreEnv> {
  readonly config: ModelCoreConfig<Env>;
  readonly bounds: ModelBounds<Env['memoryState']>;
  readonly algorithm: Env['algorithm'];
  readonly step: (input: ModelStepInput<Env['memoryState']>) => Env['memoryState'];
  readonly nextInterval: (memoryState: Readonly<Env['memoryState']>, desiredRetention: number) => number;
  readonly forgettingCurve: (memoryState: Readonly<Env['memoryState']>, elapsedDays: number) => number;
  readonly forward: (input: ModelForwardInput<Env['memoryState']>) => readonly Env['memoryState'][];
}
type AnyModelCore = ModelCore<any>;
type BlankModelSchema = {
  readonly config: AnySchema;
  readonly memoryState: AnyObjectSchema;
};
interface ModelSchema<Schema extends BlankModelSchema = BlankModelSchema> {
  readonly config: Schema['config'];
  readonly memoryState: Schema['memoryState'];
}
type ModelCreate<Schema extends BlankModelSchema, Algorithm = unknown> = (ctx: {
  readonly config: SchemaInput<Schema['config']> | SchemaOutput<Schema['config']>;
  readonly migrate?: boolean;
  readonly clip?: boolean;
  readonly check?: boolean;
  /**
   * The config has already been parsed by the scheduler schema.
   * Model implementations should use it directly and skip create-time
   * validation, migration, clipping, range checks, and freezing.
   */
  readonly bypass?: boolean;
}) => ModelCore<{
  readonly config: SchemaOutput<Schema['config']>;
  readonly memoryState: SchemaOutput<Schema['memoryState']>;
  readonly algorithm: Algorithm;
}>;
type BlankModelEnv = {
  readonly name: string | symbol;
  readonly config: AnySchema;
  readonly memoryState: AnyObjectSchema;
  readonly algorithm: unknown;
};
interface Model<Env extends BlankModelEnv = BlankModelEnv> {
  readonly name: Env['name'];
  readonly schema: ModelSchema<Env>;
  readonly defaultValue: {
    readonly memoryState: (ctx: {
      readonly config: SchemaOutput<Env['config']>;
    }) => SchemaInput<Env['memoryState']>;
  };
  readonly create: ModelCreate<Env, Env['algorithm']>;
}
type AnyModel = Model<any>;
declare function defineModel<const Name extends string | symbol, const ConfigSchema extends AnySchema, const MemoryStateSchema extends AnyObjectSchema, const Algorithm>(definition: {
  readonly name: Name;
  readonly schema: ModelSchema<{
    readonly config: ConfigSchema;
    readonly memoryState: MemoryStateSchema;
  }>;
  readonly defaultValue: {
    readonly memoryState: (ctx: {
      readonly config: SchemaOutput<ConfigSchema>;
    }) => SchemaInput<MemoryStateSchema>;
  };
  readonly create: ModelCreate<{
    readonly config: ConfigSchema;
    readonly memoryState: MemoryStateSchema;
  }, Algorithm>;
}): Model<{
  readonly name: Name;
  readonly config: ConfigSchema;
  readonly memoryState: MemoryStateSchema;
  readonly algorithm: Algorithm;
}>;
type ModelConfigInputOf<T extends HasSchema<'config'>> = SchemaInputOf<T, 'config'>;
type ModelConfigOf<T extends HasSchema<'config'>> = SchemaOutputOf<T, 'config'>;
type ModelMemoryOf<T extends HasSchema<'memoryState'>> = SchemaOutputOf<T, 'memoryState'>;
export { defineModel as _, AnyModelCore as a, BlankModelSchema as c, ModelCore as d, ModelCreate as f, ModelStepInput as g, ModelSchema as h, AnyModel as i, Model as l, ModelReview as m, ModelConfigOf as n, BlankModelCoreEnv as o, ModelForwardInput as p, ModelMemoryOf as r, BlankModelEnv as s, ModelConfigInputOf as t, ModelBounds as u };
//# sourceMappingURL=index-B8tW80oY.d.ts.map