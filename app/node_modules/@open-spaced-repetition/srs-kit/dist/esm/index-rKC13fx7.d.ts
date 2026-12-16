import { H as FieldDefault, I as HasSchema, L as SchemaInputOf, P as LazyIterable, R as SchemaOf, X as AnySchema, Y as AnyObjectSchema, Z as SRSSchema, _ as Mutable, a as AssignFields, b as Prettify, f as IntersectAssign, g as MergePart, h as MergeAllObjects, i as Assign, it as StandardSchemaV1, m as IsNonEmptyObject, nt as SchemaInput, rt as SchemaOutput, s as Constrain, u as EmptyPart, z as SchemaOutputOf } from "./index-CfmOkTeE.js";
import { a as Chrono, d as ChronoNormalizedTime, m as ChronoTimeNormalizerInput, n as AnyChronoCore, r as AnyChronoSchema, s as ChronoCreate, t as AnyChrono, u as ChronoDefaultValue } from "./chrono-BAJNX6zl.js";
import { t as Grade } from "./rating-BUflTTJE.js";
import { i as State, t as ScheduleStatus } from "./index-DnHTE1mZ.js";
import { a as AnyModelCore, i as AnyModel, n as ModelConfigOf, r as ModelMemoryOf, t as ModelConfigInputOf } from "./index-B8tW80oY.js";
type SchedulerCoreFields$1<ScheduleStatus extends string = string> = {
  readonly state: State;
  readonly scheduleStatus: ScheduleStatus;
};
type SchedulerRevlogCoreFields$1<ScheduleStatus extends string = string> = SchedulerCoreFields$1<ScheduleStatus> & {
  readonly rating: Grade;
};
type ChronoTimeOf<T extends AnyChrono> = SchemaOutputOf<T, 'time'>;
type ChronoCardOf<T extends AnyChrono> = SchemaOutputOf<T, 'card'>;
type ChronoRevlogOf<T extends AnyChrono> = SchemaOutputOf<T, 'revlog'>;
type ChronoConfigPart<T extends AnyChrono, Mode extends 'input' | 'output'> = [SchemaOf<T, 'config'>] extends [never] ? EmptyPart : Mode extends 'input' ? Exclude<SchemaInputOf<T, 'config'>, undefined> : SchemaOutputOf<T, 'config'>;
type MiddlewareConfigMap<MWs extends readonly AnyMiddleware[], Mode extends 'input' | 'output'> = Prettify<MergePart<MergeAllObjects<MiddlewareConfigResolveOf<MWs[number], Mode>>>>;
type MiddlewareConfigPart<MWs extends readonly AnyMiddleware[], Mode extends 'input' | 'output'> = IsNonEmptyObject<MiddlewareConfigMap<MWs, Mode>> extends false ? EmptyPart : MiddlewareConfigMap<MWs, Mode>;
type SchedulerConfigOf<T extends HasSchema<'config'>> = SchemaOutputOf<T, 'config'>;
type SchedulerConfigInputOf<T extends HasSchema<'config'>> = { [Key in keyof SchemaInputOf<T, 'config'>]: SchemaInputOf<T, 'config'>[Key]; };
type SchedulerConfigOutputOf<T extends HasSchema<'config'>> = { [Key in keyof SchemaOutputOf<T, 'config'>]: SchemaOutputOf<T, 'config'>[Key]; };
type SchedulerConfigInput<M extends AnyModel, C extends AnyChrono, MWs extends readonly AnyMiddleware[]> = ModelConfigInputOf<M> & ChronoConfigPart<C, 'input'> & MiddlewareConfigPart<MWs, 'input'>;
type SchedulerConfigOutput<M extends AnyModel, C extends AnyChrono, MWs extends readonly AnyMiddleware[]> = ModelConfigOf<M> & ChronoConfigPart<C, 'output'> & MiddlewareConfigPart<MWs, 'output'>;
type EnvSchemaOf<S extends AnySchema, Mode extends 'input' | 'output'> = S extends SRSSchema<infer Definition> ? Definition[Mode] : Mode extends 'input' ? SchemaInput<S> : SchemaOutput<S>;
type HasAddedKeys<Input, Output> = [keyof Input | keyof Output] extends [never] ? false : true;
type ExtendSchedulerConfigFields<Env extends BlankSchedulerEnv, AddedMWs extends readonly AnyMiddleware[], Mode extends 'input' | 'output'> = AssignFields<EnvSchemaOf<Env['config'], Mode>, MiddlewareConfigPart<AddedMWs, Mode>, 'preserve'>;
type ExtendSchedulerConfig<Env extends BlankSchedulerEnv, AddedMWs extends readonly AnyMiddleware[]> = HasAddedKeys<MiddlewareConfigPart<AddedMWs, 'input'>, MiddlewareConfigPart<AddedMWs, 'output'>> extends true ? SRSSchema<{
  input: ExtendSchedulerConfigFields<Env, AddedMWs, 'input'>;
  output: ExtendSchedulerConfigFields<Env, AddedMWs, 'output'>;
}> : Env['config'];
type MiddlewareCardInitInputFields<MWs extends readonly AnyMiddleware[], Mode extends 'input' | 'output'> = MergePart<MergeAllObjects<MiddlewareCardInitInputResolveOf<MWs[number], Mode>>>;
type ExtendSchedulerCardInitInput<Env extends BlankSchedulerEnv, AddedMWs extends readonly AnyMiddleware[]> = AssignFields<EnvSchemaOf<Env['cardInitInput'], 'input'>, Assign<MiddlewareCardInitInputFields<AddedMWs, 'input'>, {
  readonly now?: Env['chrono'];
}>, 'preserve'>;
type ExtendSchedulerCardInitOutput<Env extends BlankSchedulerEnv, AddedMWs extends readonly AnyMiddleware[]> = AssignFields<EnvSchemaOf<Env['cardInitInput'], 'output'>['input'], MiddlewareCardInitInputFields<AddedMWs, 'output'>, 'preserve'>;
type ExtendSchedulerCardInitSchema<Env extends BlankSchedulerEnv, AddedMWs extends readonly AnyMiddleware[]> = HasAddedKeys<MiddlewareCardInitInputFields<AddedMWs, 'input'>, MiddlewareCardInitInputFields<AddedMWs, 'output'>> extends true ? SRSSchema<{
  input: ExtendSchedulerCardInitInput<Env, AddedMWs>;
  output: {
    readonly input: ExtendSchedulerCardInitOutput<Env, AddedMWs>;
    readonly now?: unknown;
  };
}> : Env['cardInitInput'];
type SchedulerObjectKey = 'card' | 'revlog';
type MiddlewareObjectFields<MWs extends readonly AnyMiddleware[], Key extends SchedulerObjectKey, Mode extends 'input' | 'output' = 'output'> = MergePart<MergeAllObjects<Key extends 'card' ? MiddlewareCardOf<MWs[number], Mode> : MiddlewareRevlogOf<MWs[number], Mode>>>;
type SchedulerCoreFieldsFor<Key extends SchedulerObjectKey, Status extends string> = Key extends 'card' ? SchedulerCoreFields$1<Status> : SchedulerRevlogCoreFields$1<Status>;
type MiddlewareScheduleStatus$1<MWs extends readonly AnyMiddleware[]> = MiddlewareStatusOf<MWs[number]>;
type ExtendSchedulerObject<Env extends BlankSchedulerEnv, AddedMWs extends readonly AnyMiddleware[], Key extends SchedulerObjectKey, Mode extends 'input' | 'output'> = AssignFields<EnvSchemaOf<Env[Key], Mode>, Assign<MiddlewareObjectFields<AddedMWs, Key, Mode>, SchedulerCoreFieldsFor<Key, Env['scheduleStatus'] | MiddlewareScheduleStatus$1<AddedMWs>>>, Mode extends 'input' ? 'readonly' : 'mutable'>;
type ChronoObjectFields<C extends AnyChrono, Key extends SchedulerObjectKey> = Key extends 'card' ? ChronoCardOf<C> : ChronoRevlogOf<C>;
type SchedulerObjectFields<M extends AnyModel, C extends AnyChrono, MWs extends readonly AnyMiddleware[], Key extends SchedulerObjectKey, Mode extends 'input' | 'output' = 'output'> = Assign<Assign<Assign<ModelMemoryOf<M>, MergePart<ChronoObjectFields<C, Key>>>, MiddlewareObjectFields<MWs, Key, Mode>>, SchedulerCoreFieldsFor<Key, ScheduleStatus | MiddlewareScheduleStatus$1<MWs>>>;
type SchedulerCardFields<M extends AnyModel, C extends AnyChrono, MWs extends readonly AnyMiddleware[]> = Mutable<SchedulerObjectFields<M, C, MWs, 'card'>>;
type SchedulerRevlogFields<M extends AnyModel, C extends AnyChrono, MWs extends readonly AnyMiddleware[]> = Mutable<SchedulerObjectFields<M, C, MWs, 'revlog'>>;
type SchedulerNameOf<M extends AnyModel> = M extends {
  readonly name: infer Name;
} ? Extract<Name, string | symbol> : never;
type SchedulerEnvFor<M extends AnyModel, C extends AnyChrono, MWs extends readonly AnyMiddleware[]> = {
  readonly chrono: ChronoTimeOf<C>;
  readonly scheduleStatus: ScheduleStatus | MiddlewareScheduleStatus$1<MWs>;
  readonly config: SRSSchema<{
    input: Prettify<SchedulerConfigInput<M, C, MWs>>;
    output: Prettify<SchedulerConfigOutput<M, C, MWs>>;
  }>;
  readonly cardInitInput: HasAddedKeys<MiddlewareCardInitInputFields<MWs, 'input'>, MiddlewareCardInitInputFields<MWs, 'output'>> extends true ? SchedulerCardInitSchema<ChronoTimeOf<C>, MiddlewareCardInitInputFields<MWs, 'input'>, MiddlewareCardInitInputFields<MWs, 'output'>> : SchedulerCardInitSchema<ChronoTimeOf<C>>;
  readonly card: SRSSchema<{
    input: Prettify<Readonly<SchedulerObjectFields<M, C, MWs, 'card', 'input'>>>;
    output: Prettify<SchedulerCardFields<M, C, MWs>>;
  }>;
  readonly revlog: SRSSchema<{
    input: Prettify<Readonly<SchedulerObjectFields<M, C, MWs, 'revlog', 'input'>>>;
    output: Prettify<SchedulerRevlogFields<M, C, MWs>>;
  }>;
};
type ExtendSchedulerEnv<Env extends BlankSchedulerEnv, AddedMWs extends readonly AnyMiddleware[]> = {
  readonly chrono: Env['chrono'];
  readonly scheduleStatus: Env['scheduleStatus'] | MiddlewareScheduleStatus$1<AddedMWs>;
  readonly config: ExtendSchedulerConfig<Env, AddedMWs>;
  readonly cardInitInput: ExtendSchedulerCardInitSchema<Env, AddedMWs>;
  readonly card: SRSSchema<{
    input: ExtendSchedulerObject<Env, AddedMWs, 'card', 'input'>;
    output: ExtendSchedulerObject<Env, AddedMWs, 'card', 'output'>;
  }>;
  readonly revlog: SRSSchema<{
    input: ExtendSchedulerObject<Env, AddedMWs, 'revlog', 'input'>;
    output: ExtendSchedulerObject<Env, AddedMWs, 'revlog', 'output'>;
  }>;
};
type SchedulerCardOf<T extends HasSchema<'card'>> = SchemaOutputOf<T, 'card'>;
type SchedulerCardInitInputOf<T extends HasSchema<'cardInitInput'>> = SchemaInputOf<T, 'cardInitInput'>;
type SchedulerCardInputOf<T extends HasSchema<'card'>> = SchemaInputOf<T, 'card'>;
type SchedulerRevlogOf<T extends HasSchema<'revlog'>> = SchemaOutputOf<T, 'revlog'>;
type SchedulerRevlogInputOf<T extends HasSchema<'revlog'>> = SchemaInputOf<T, 'revlog'>;
type SchedulerTimeOf<T extends HasSchema<'cardInitInput'>> = SchedulerCardInitInputOf<T> extends {
  readonly now?: infer Time;
} ? Exclude<Time, undefined> : never;
type SchedulerStatusOf<T extends HasSchema<'scheduleStatus'>> = SchemaOutputOf<T, 'scheduleStatus'>;
type ScheduleResult<Card, Revlog> = Prettify<{
  card: { -readonly [Key in keyof Card]: Card[Key]; };
  revlog: { -readonly [Key in keyof Revlog]: Revlog[Key]; };
}>;
type PreviewItem<Card, Revlog> = Prettify<{
  card: ScheduleResult<Card, Revlog>['card'];
  revlog: ScheduleResult<Card, Revlog>['revlog'];
  readonly grade: Grade;
}>;
interface PreviewResult<Env extends {
  card: object;
  revlog: object;
}> extends LazyIterable<PreviewItem<Env['card'], Env['revlog']>> {}
type BlankSchedulerCoreEnv = {
  readonly config: object;
  readonly cardInitInput?: object;
  readonly card: {
    readonly input: object;
    readonly output: object;
  };
  readonly revlog: {
    readonly input: object;
    readonly output: object;
  };
  readonly chrono: unknown;
  readonly scheduleStatus: string;
};
type SchedulerCoreCardInitInput<Env extends BlankSchedulerCoreEnv> = Env extends {
  readonly cardInitInput: infer Input extends object;
} ? Input : {
  readonly now?: Env['chrono'];
};
type SchedulerNewCardOptions<Env extends BlankSchedulerCoreEnv> = Prettify<SchedulerCoreCardInitInput<Env>>;
type SchedulerNewCardFn<Env extends BlankSchedulerCoreEnv> = SchedulerCoreCardInitInput<Env> extends (infer Input) ? EmptyPart extends SchedulerNewCardOptions<Env> ? (options?: Input extends unknown ? { [Key in keyof Input]: Input[Key]; } : never) => { [Key in keyof Env['card']['output']]: Env['card']['output'][Key]; } : (options: Input extends unknown ? { [Key in keyof Input]: Input[Key]; } : never) => { [Key in keyof Env['card']['output']]: Env['card']['output'][Key]; } : never;
interface ForwardItem<Time> {
  readonly rating: Grade;
  readonly reviewTime: Time;
}
interface SchedulerForwardInput<Time, Card> {
  readonly history: readonly ForwardItem<Time>[];
  readonly initialCard?: Card;
}
interface SchedulerNextIntervalContext<Card> {
  readonly card: Card;
  readonly grade: Grade;
  readonly elapsedDays: number;
}
interface SchedulerDefinition<Model extends AnyModel = AnyModel, Chrono extends AnyChrono = AnyChrono> {
  readonly model: Model;
  readonly chrono: Chrono;
}
interface SchedulerCore<Env extends BlankSchedulerCoreEnv = BlankSchedulerCoreEnv, M extends AnyModelCore = AnyModelCore, C extends AnyChronoCore = AnyChronoCore> {
  readonly model: M;
  readonly chrono: C;
  readonly definition: SchedulerDefinition;
  readonly config: Readonly<Env['config']>;
  readonly newCard: SchedulerNewCardFn<Env>;
  readonly forward: (input: SchedulerForwardInput<Env['chrono'], Env['card']['input']>) => ScheduleResult<Env['card']['output'], Env['revlog']['output']>[];
  readonly forget: (input: {
    readonly card: Env['card']['input'];
    readonly now?: Env['chrono'];
  }) => { [Key in keyof Env['card']['output']]: Env['card']['output'][Key]; };
  /**
   * Resolves the interval policy from an already computed post-rating state.
   * Runs nextInterval handlers only; does not advance the card or chronology.
   */
  readonly nextInterval: (memoryState: Parameters<M['nextInterval']>[0], desiredRetention: number, context: SchedulerNextIntervalContext<Env['card']['input']>) => number;
  readonly review: (input: {
    readonly card: Env['card']['input'];
    readonly grade: Grade;
    readonly now?: Env['chrono'];
  }) => ScheduleResult<Env['card']['output'], Env['revlog']['output']>;
  readonly preview: (input: {
    readonly card: Env['card']['input'];
    readonly now?: Env['chrono'];
  }) => PreviewResult<ScheduleResult<Env['card']['output'], Env['revlog']['output']>>;
  readonly rollback: (input: {
    readonly card: Env['card']['output'];
    readonly revlog: Env['revlog']['output'];
  }) => { [Key in keyof Env['card']['output']]: Env['card']['output'][Key]; };
}
type AnySchedulerCore = SchedulerCore<any>;
type SchedulerCardInitSchema<Time, Input extends object = EmptyPart, Output extends object = EmptyPart> = SRSSchema<{
  input: Prettify<Assign<Input, {
    readonly now?: Time;
  }>>;
  output: {
    readonly input: Output;
    readonly now?: unknown;
  };
}>;
type BlankSchedulerEnv = {
  readonly chrono: unknown;
  readonly config: AnySchema;
  readonly cardInitInput: SRSSchema<{
    input: object;
    output: {
      readonly input: object;
      readonly now?: unknown;
    };
  }>;
  readonly card: AnyObjectSchema;
  readonly revlog: AnyObjectSchema;
  readonly scheduleStatus: string;
};
type SchedulerCoreFieldSchemaPartFields<Env extends BlankSchedulerEnv, Key extends 'card' | 'revlog', Direction extends 'input' | 'output'> = Prettify<Assign<Direction extends 'input' ? SchemaInput<Env[Key]> : SchemaOutput<Env[Key]>, Key extends 'card' ? SchedulerCoreFields$1<Env['scheduleStatus']> : SchedulerRevlogCoreFields$1<Env['scheduleStatus']>>>;
type SchedulerCoreFieldSchemaPart<Env extends BlankSchedulerEnv, Key extends 'card' | 'revlog', Direction extends 'input' | 'output'> = Prettify<Direction extends 'input' ? Readonly<SchedulerCoreFieldSchemaPartFields<Env, Key, Direction>> : Mutable<SchedulerCoreFieldSchemaPartFields<Env, Key, Direction>>>;
interface SchedulerSchema<Env extends BlankSchedulerEnv = BlankSchedulerEnv> {
  readonly config: Env['config'];
  readonly cardInitInput: Env['cardInitInput'];
  readonly card: Env['card'];
  readonly revlog: Env['revlog'];
  readonly scheduleStatus: SRSSchema<{
    input: Env['scheduleStatus'];
    output: Env['scheduleStatus'];
  }>;
}
type SchedulerUseFn<Name extends string | symbol, Env extends BlankSchedulerEnv, M extends AnyModel = AnyModel, C extends AnyChrono = AnyChrono> = <const AddedMWs extends readonly AnyMiddleware[]>(...middlewares: AddedMWs) => CustomScheduler<Name, Prettify<ExtendSchedulerEnv<Env, AddedMWs>>, M, C>;
type SchedulerCoreEnv<Env extends BlankSchedulerEnv> = {
  readonly config: SchemaOutput<Env['config']>;
  readonly cardInitInput: SchemaInput<Env['cardInitInput']>;
  readonly card: {
    readonly input: SchedulerCoreFieldSchemaPart<Env, 'card', 'input'>;
    readonly output: SchedulerCoreFieldSchemaPart<Env, 'card', 'output'>;
  };
  readonly revlog: {
    readonly input: SchedulerCoreFieldSchemaPart<Env, 'revlog', 'input'>;
    readonly output: SchedulerCoreFieldSchemaPart<Env, 'revlog', 'output'>;
  };
  readonly chrono: Env['chrono'];
  readonly scheduleStatus: Env['scheduleStatus'];
};
type SchedulerDefaultValueContext<Env extends BlankSchedulerEnv> = {
  readonly operation: 'newCard';
  readonly config: Readonly<SchemaOutput<Env['config']>>;
  readonly input: Readonly<SchemaOutput<Env['cardInitInput']>['input']>;
} | {
  readonly operation: 'forget';
  readonly config: Readonly<SchemaOutput<Env['config']>>;
  readonly input: Readonly<SchedulerCoreEnv<Env>['card']['output']>;
};
interface SchedulerDefaultValue<Env extends BlankSchedulerEnv> {
  readonly newCard: (ctx: SchedulerDefaultValueContext<Env>, time: Env['chrono']) => { [Key in keyof SchedulerCoreEnv<Env>['card']['output']]: SchedulerCoreEnv<Env>['card']['output'][Key]; };
}
type SchedulerCreate<Env extends BlankSchedulerEnv = BlankSchedulerEnv, M extends AnyModel = AnyModel, C extends AnyChrono = AnyChrono> = (ctx: {
  readonly config: SchemaInput<Env['config']>;
}) => SchedulerCore<Prettify<SchedulerCoreEnv<Env>>, ReturnType<M['create']>, ReturnType<C['create']>>;
/**
 * Scheduler definition that can be extended into independent middleware
 * branches and materialized with create().
 */
interface CustomScheduler<Name extends string | symbol = string | symbol, Env extends BlankSchedulerEnv = BlankSchedulerEnv, M extends AnyModel = AnyModel, C extends AnyChrono = AnyChrono> {
  readonly name: Name;
  readonly modelDef: M;
  readonly chronoDef: C;
  readonly defaultValue: SchedulerDefaultValue<Env>;
  readonly schema: SchedulerSchema<Env>;
  readonly create: SchedulerCreate<Env, M, C>;
  /**
   * Returns a new scheduler definition extended with the supplied middleware.
   * The current scheduler and any cores created from it remain unchanged.
   */
  readonly use: SchedulerUseFn<Name, Env, M, C>;
}
type AnyScheduler = CustomScheduler<any, any, any, any>;
type ReviewMiddlewareResult<Env extends MiddlewareEnv = MiddlewareEnv> = {
  readonly card: MiddlewareResultObjectOf<Env, 'card'>;
  readonly revlog: MiddlewareResultObjectOf<Env, 'revlog'>;
};
type RollbackMiddlewareResult<Env extends MiddlewareEnv = MiddlewareEnv> = {
  readonly card: MiddlewareResultObjectOf<Env, 'card'>;
};
interface MiddlewareContextBase<Env extends MiddlewareEnv> {
  readonly config: MiddlewareContextConfig<Env>;
}
type MiddlewareDefaultValueContext<Env extends MiddlewareEnv = MiddlewareEnv> = MiddlewareContextBase<Env> & ({
  readonly operation: 'newCard';
  readonly input: MiddlewareCardInitInputOf<Env>;
} | {
  readonly operation: 'forget';
  readonly input: MiddlewareContextObjectOf<Env, 'card'>;
});
interface ReviewCandidateContext {
  /** Shared record identity is stable; interval policies update its entries. */
  readonly desiredRetention: DesiredRetentionByGrade;
  readonly step: (grade: Grade) => Readonly<Record<string, unknown>>;
  /** Finds the most recently cached grade for a memory state. */
  readonly findGrade: (memoryState: Readonly<Record<string, unknown>>) => Grade | undefined;
  readonly nextInterval: (memoryState: Readonly<Record<string, unknown>>, desiredRetention: number) => number;
}
/** Desired retention keyed by review grade. */
type DesiredRetentionByGrade = Record<Grade, number>;
interface NextIntervalMiddlewareContext<Env extends MiddlewareEnv = MiddlewareEnv> extends MiddlewareContextBase<Env> {
  readonly instance: AnySchedulerCore;
  readonly input: {
    readonly card: MiddlewareContextObjectOf<Env, 'card'>;
    readonly grade: Grade;
    /** Explicit retention supplied to a standalone interval query. */
    readonly desiredRetention?: number;
  };
  readonly elapsedDays: number;
  scheduledDays: number | undefined;
  readonly candidate: ReviewCandidateContext;
}
interface ReviewMiddlewareContext<Env extends MiddlewareEnv = MiddlewareEnv> extends NextIntervalMiddlewareContext<Env> {
  /**
   * Raw model.forgettingCurve result for the input card at elapsedDays, before
   * rating. May be NaN depending on the model and memory state; the scheduler
   * does not normalize it.
   */
  readonly retrievability: number;
  readonly input: NextIntervalMiddlewareContext<Env>['input'] & {
    readonly now: unknown;
  };
  readonly result: ReviewMiddlewareResult<Env>;
}
interface RollbackMiddlewareContext<Env extends MiddlewareEnv = MiddlewareEnv> extends MiddlewareContextBase<Env> {
  readonly instance: AnySchedulerCore;
  readonly input: {
    readonly card: MiddlewareContextObjectOf<Env, 'card'>;
    readonly revlog: MiddlewareContextObjectOf<Env, 'revlog'>;
  };
  readonly result: RollbackMiddlewareResult<Env>;
}
type MiddlewareHandler<Context> = (ctx: Context, next: () => void) => void;
type NextIntervalMiddlewareHandler<Env extends MiddlewareEnv = MiddlewareEnv> = MiddlewareHandler<NextIntervalMiddlewareContext<Env>>;
type ReviewMiddlewareHandler<Env extends MiddlewareEnv = MiddlewareEnv> = MiddlewareHandler<ReviewMiddlewareContext<Env>>;
type RollbackMiddlewareHandler<Env extends MiddlewareEnv = MiddlewareEnv> = MiddlewareHandler<RollbackMiddlewareContext<Env>>;
type MiddlewareScheduleStatus<Env extends MiddlewareEnv> = Env extends {
  readonly scheduleStatus: infer Status extends string;
} ? readonly Status[] : undefined;
interface Middleware<Name extends PropertyKey = PropertyKey, Env extends MiddlewareEnv = MiddlewareEnv> {
  readonly name: Name;
  readonly scheduleStatus?: MiddlewareScheduleStatus<Env>;
  readonly schema?: {
    readonly config?: Env['config'];
    readonly cardInitInput?: Env['cardInitInput'];
    readonly card?: Env['card'];
    readonly revlog?: Env['revlog'];
  };
  readonly defaultValue?: {
    readonly card?: FieldDefault<MiddlewareSchemaOf<Env, 'card', AnyObjectSchema>, MiddlewareDefaultValueContext<Env>>;
    readonly revlog?: FieldDefault<MiddlewareSchemaOf<Env, 'revlog', AnyObjectSchema>, MiddlewareDefaultValueContext<Env>>;
  };
  readonly handlers?: {
    /**
     * Shared interval policy for queries and reviews. During review, runs
     * inside this middleware's review handler at the same onion position.
     * Call next() to complete scheduling; apply interval overrides on unwind.
     */
    readonly nextInterval?: NextIntervalMiddlewareHandler<Env>;
    readonly review?: ReviewMiddlewareHandler<Env>;
    readonly rollback?: RollbackMiddlewareHandler<Env>;
  };
}
type AnyMiddleware = Middleware<any, any>;
type MiddlewareDefinitionSchema = Pick<MiddlewareEnv, 'config' | 'cardInitInput' | 'card' | 'revlog'>;
type MiddlewareStatusEnv<Status extends string> = [Status] extends [never] ? EmptyPart : {
  readonly scheduleStatus: Status;
};
type MiddlewareDefinitionEnv<Schema extends MiddlewareDefinitionSchema, Status extends string> = Constrain<Prettify<Assign<MiddlewareStatusEnv<Status>, Schema>>, MiddlewareEnv, never>;
type MiddlewareStatusContext<Status extends string, InputKey extends 'card' | 'revlog', ResultKey extends 'card' | 'revlog'> = {
  readonly input: { readonly [Key in InputKey]: {
    readonly scheduleStatus: ScheduleStatus | Status;
  }; };
  readonly result: { readonly [Key in ResultKey]: {
    scheduleStatus?: ScheduleStatus | Status;
  }; };
};
type MiddlewareDefinition<Schema extends MiddlewareDefinitionSchema, Name extends PropertyKey, Status extends string> = {
  readonly name: Name;
  readonly scheduleStatus?: readonly Status[];
  readonly schema?: Schema;
  readonly defaultValue?: Middleware<Name, MiddlewareDefinitionEnv<Schema, Status>>['defaultValue'];
  readonly handlers?: {
    readonly nextInterval?: NextIntervalMiddlewareHandler<MiddlewareDefinitionEnv<Schema, Status>>;
    readonly review?: MiddlewareHandler<ReviewMiddlewareContext<MiddlewareDefinitionEnv<Schema, Status>> & MiddlewareStatusContext<Status, 'card', 'card' | 'revlog'>>;
    readonly rollback?: MiddlewareHandler<RollbackMiddlewareContext<MiddlewareDefinitionEnv<Schema, Status>> & MiddlewareStatusContext<Status, 'card' | 'revlog', 'card'>>;
  };
};
declare function defineMiddleware<const Name extends PropertyKey, const Schema extends MiddlewareDefinitionSchema = EmptyPart, const Status extends string = never>(definition: MiddlewareDefinition<Schema, Name, Status>): Middleware<Name, MiddlewareDefinitionEnv<Schema, Status>>;
type MiddlewareEnv = {
  readonly config?: AnySchema;
  readonly cardInitInput?: AnyObjectSchema;
  readonly card?: AnyObjectSchema;
  readonly revlog?: AnyObjectSchema;
  readonly scheduleStatus?: string;
};
type MiddlewareSchemaOf<Env extends MiddlewareEnv, Key extends keyof MiddlewareEnv, Schema extends AnySchema> = Extract<Env[Key], Schema>;
type MiddlewareSchemaResolveOf<Env extends MiddlewareEnv, Key extends keyof MiddlewareEnv, Schema extends AnySchema, Mode extends 'input' | 'output' = 'output'> = [MiddlewareSchemaOf<Env, Key, Schema>] extends [never] ? EmptyPart : Mode extends 'input' ? SchemaInput<MiddlewareSchemaOf<Env, Key, Schema>> : SchemaOutput<MiddlewareSchemaOf<Env, Key, Schema>>;
type MiddlewareConfigOf<Env extends MiddlewareEnv> = MiddlewareSchemaResolveOf<Env, 'config', AnySchema>;
type MiddlewareCardInitInputOf<Env extends MiddlewareEnv, Mode extends 'input' | 'output' = 'output'> = MiddlewareSchemaResolveOf<Env, 'cardInitInput', AnyObjectSchema, Mode>;
type MiddlewareRuntimeConfig = Readonly<Record<PropertyKey, unknown>>;
type SchedulerCoreFields<ScheduleStatus extends string = string> = {
  readonly state: State;
  readonly scheduleStatus: ScheduleStatus;
};
type SchedulerRevlogCoreFields<ScheduleStatus extends string = string> = SchedulerCoreFields<ScheduleStatus> & {
  readonly rating: Grade;
};
type MiddlewareContextConfig<Env extends MiddlewareEnv> = MiddlewareRuntimeConfig & Readonly<Assign<MiddlewareConfigOf<Env>, {
  readonly chrono: unknown;
}>>;
type MiddlewareContextObjectOf<Env extends MiddlewareEnv, Key extends 'card' | 'revlog'> = Prettify<Assign<MiddlewareSchemaResolveOf<Env, Key, AnyObjectSchema>, Key extends 'card' ? SchedulerCoreFields : SchedulerRevlogCoreFields>>;
type MiddlewareResultObjectOf<Env extends MiddlewareEnv, Key extends 'card' | 'revlog'> = Prettify<Partial<Mutable<MiddlewareContextObjectOf<Env, Key>>> & Record<string, unknown>>;
type MiddlewareObjectOf<TMiddleware, Key extends 'card' | 'revlog', Mode extends 'input' | 'output' = 'output'> = TMiddleware extends Middleware<any, infer Env> ? Mode extends 'input' ? IntersectAssign<MiddlewareSchemaResolveOf<Env, Key, AnyObjectSchema, 'input'>, Partial<MiddlewareSchemaResolveOf<Env, Key, AnyObjectSchema, 'output'>>> : MiddlewareSchemaResolveOf<Env, Key, AnyObjectSchema, 'output'> : never;
type MiddlewareCardOf<TMiddleware, Mode extends 'input' | 'output' = 'output'> = MiddlewareObjectOf<TMiddleware, 'card', Mode>;
type MiddlewareRevlogOf<TMiddleware, Mode extends 'input' | 'output' = 'output'> = MiddlewareObjectOf<TMiddleware, 'revlog', Mode>;
type MiddlewareCardInitInputResolveOf<TMiddleware, Mode extends 'input' | 'output' = 'output'> = TMiddleware extends Middleware<any, infer Env> ? MiddlewareCardInitInputOf<Env, Mode> : never;
type MiddlewareConfigResolveOf<TMiddleware, Mode extends 'input' | 'output' = 'output'> = TMiddleware extends Middleware<any, infer Env> ? MiddlewareSchemaResolveOf<Env, 'config', AnySchema, Mode> : never;
type MiddlewareStatusOf<TMiddleware> = TMiddleware extends Middleware<any, infer Env> ? Env extends {
  readonly scheduleStatus: infer Status extends string;
} ? Status : never : never;
declare const schedulerStatsMiddleware: Middleware<symbol, {
  readonly config: SRSSchema<{
    input: {
      readonly clearStatsOnForget?: boolean | undefined;
    };
    output: {
      readonly clearStatsOnForget: boolean;
    };
  }>;
  readonly card: SRSSchema<{
    input: {
      readonly reps: number;
      readonly lapses: number;
    };
    output: {
      readonly reps: number;
      readonly lapses: number;
    };
  }>;
}>;
declare const statsConfigSchema: SRSSchema<{
  input: {
    readonly clearStatsOnForget?: boolean | undefined;
  };
  output: {
    readonly clearStatsOnForget: boolean;
  };
}>;
declare const statsFieldsSchema: SRSSchema<{
  input: {
    readonly reps: number;
    readonly lapses: number;
  };
  output: {
    readonly reps: number;
    readonly lapses: number;
  };
}>;
type InitialSchedulerEnv<M extends AnyModel, C extends AnyChrono> = Prettify<SchedulerEnvFor<M, C, readonly []>>;
declare function defineScheduler<const M extends AnyModel, const C extends AnyChrono>(definition: {
  readonly model: M;
  readonly chrono: C;
}): CustomScheduler<SchedulerNameOf<M>, InitialSchedulerEnv<M, C>, M, C>;
type ChronoTimeNormalizerDefinitionInput = {
  readonly card?: unknown;
  readonly revlog?: unknown;
  readonly time: unknown;
};
type ChronoTimeNormalizerInputOf<Input extends ChronoTimeNormalizerDefinitionInput> = ChronoTimeNormalizerInput<Input['time'], Input extends {
  readonly card: infer Card;
} ? Card : never, Input extends {
  readonly revlog: infer Revlog;
} ? Revlog : never>;
declare function defineChronoTimeNormalizer<Input extends ChronoTimeNormalizerDefinitionInput>(validate: (value: ChronoTimeNormalizerInputOf<Input>) => StandardSchemaV1.Result<ChronoNormalizedTime<Input['time']>>): SRSSchema<{
  input: Prettify<ChronoTimeNormalizerInputOf<Input>>;
  output: {
    readonly previous: Input["time"] | null;
    readonly current: Input["time"];
  };
}>;
type ChronoTimeNormalizerInputFor<TimeSchema extends AnySchema, CardSchema extends AnyObjectSchema | undefined, RevlogSchema extends AnyObjectSchema | undefined> = ChronoTimeNormalizerInput<SchemaOutput<TimeSchema>, CardSchema extends AnyObjectSchema ? SchemaInput<CardSchema> : never, RevlogSchema extends AnyObjectSchema ? SchemaInput<RevlogSchema> : never>;
type ChronoTimeNormalizerDefinition<TimeSchema extends AnySchema, CardSchema extends AnyObjectSchema | undefined, RevlogSchema extends AnyObjectSchema | undefined> = StandardSchemaV1<ChronoTimeNormalizerInputFor<TimeSchema, CardSchema, RevlogSchema>, ChronoNormalizedTime<SchemaOutput<TimeSchema>>> | ((value: ChronoTimeNormalizerInputFor<TimeSchema, CardSchema, RevlogSchema>) => StandardSchemaV1.Result<ChronoNormalizedTime<SchemaOutput<TimeSchema>>>);
type ChronoDefinitionSchema = AnyChronoSchema;
type ChronoDefinitionConfig<Schema extends ChronoDefinitionSchema> = Schema extends {
  readonly config: infer Config extends AnySchema;
} ? {
  readonly config: Config;
} : EmptyPart;
type ChronoDefinitionFields<Schema extends ChronoDefinitionSchema> = (Schema extends {
  readonly card: infer Card extends AnyObjectSchema;
} ? {
  readonly card: Card;
} : EmptyPart) & (Schema extends {
  readonly revlog: infer Revlog extends AnyObjectSchema;
} ? {
  readonly revlog: Revlog;
} : EmptyPart);
type ChronoDefinitionEnv<Schema extends ChronoDefinitionSchema> = { readonly [Key in keyof ({
  readonly time: Schema['time'];
} & ChronoDefinitionConfig<Schema> & {
  readonly fields: { readonly [Field in keyof ChronoDefinitionFields<Schema>]: ChronoDefinitionFields<Schema>[Field]; };
})]: ({
  readonly time: Schema['time'];
} & ChronoDefinitionConfig<Schema> & {
  readonly fields: { readonly [Field in keyof ChronoDefinitionFields<Schema>]: ChronoDefinitionFields<Schema>[Field]; };
})[Key]; };
type ChronoDefinitionField<Schema extends ChronoDefinitionSchema, Key extends 'card' | 'revlog'> = Schema extends { readonly [K in Key]: infer Field extends AnyObjectSchema; } ? Field : undefined;
type ChronoDefinition<Schema extends ChronoDefinitionSchema> = {
  readonly schema: Schema;
  readonly defaultValue?: ChronoDefaultValue<ChronoDefinitionEnv<Schema>>;
  readonly normalize: ChronoTimeNormalizerDefinition<Schema['time'], ChronoDefinitionField<Schema, 'card'>, ChronoDefinitionField<Schema, 'revlog'>>;
  readonly create: ChronoCreate<ChronoDefinitionEnv<Schema>>;
};
declare function defineChrono<const Schema extends ChronoDefinitionSchema>(definition: ChronoDefinition<Schema>): Chrono<ChronoDefinitionEnv<Schema>>;
export { SchedulerNewCardFn as $, ReviewMiddlewareHandler as A, CustomScheduler as B, MiddlewareContextBase as C, ChronoRevlogOf as Ct, NextIntervalMiddlewareHandler as D, NextIntervalMiddlewareContext as E, defineMiddleware as F, SchedulerCardInitSchema as G, PreviewItem as H, AnyScheduler as I, SchedulerCreate as J, SchedulerCore as K, AnySchedulerCore as L, RollbackMiddlewareContext as M, RollbackMiddlewareHandler as N, ReviewCandidateContext as O, RollbackMiddlewareResult as P, SchedulerForwardInput as Q, BlankSchedulerCoreEnv as R, Middleware as S, ChronoConfigPart as St, MiddlewareHandler as T, PreviewResult as U, ForwardItem as V, ScheduleResult as W, SchedulerDefaultValueContext as X, SchedulerDefaultValue as Y, SchedulerDefinition as Z, MiddlewareRuntimeConfig as _, SchedulerRevlogInputOf as _t, statsFieldsSchema as a, SchedulerCardFields as at, AnyMiddleware as b, SchedulerTimeOf as bt, MiddlewareCardInitInputResolveOf as c, SchedulerCardOf as ct, MiddlewareConfigResolveOf as d, SchedulerConfigOf as dt, SchedulerNewCardOptions as et, MiddlewareContextConfig as f, SchedulerConfigOutput as ft, MiddlewareRevlogOf as g, SchedulerRevlogFields as gt, MiddlewareResultObjectOf as h, SchedulerNameOf as ht, statsConfigSchema as i, ExtendSchedulerEnv as it, ReviewMiddlewareResult as j, ReviewMiddlewareContext as k, MiddlewareCardOf as l, SchedulerConfigInput as lt, MiddlewareEnv as m, SchedulerEnvFor as mt, defineChronoTimeNormalizer as n, SchedulerSchema as nt, schedulerStatsMiddleware as o, SchedulerCardInitInputOf as ot, MiddlewareContextObjectOf as p, SchedulerConfigOutputOf as pt, SchedulerCoreEnv as q, defineScheduler as r, SchedulerUseFn as rt, MiddlewareCardInitInputOf as s, SchedulerCardInputOf as st, defineChrono as t, SchedulerNextIntervalContext as tt, MiddlewareConfigOf as u, SchedulerConfigInputOf as ut, MiddlewareSchemaOf as v, SchedulerRevlogOf as vt, MiddlewareDefaultValueContext as w, ChronoTimeOf as wt, DesiredRetentionByGrade as x, ChronoCardOf as xt, MiddlewareStatusOf as y, SchedulerStatusOf as yt, BlankSchedulerEnv as z };
//# sourceMappingURL=index-rKC13fx7.d.ts.map