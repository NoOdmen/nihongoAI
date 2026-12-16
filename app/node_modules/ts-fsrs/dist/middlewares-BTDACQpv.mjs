import { r as clamp, t as isNumberArray } from "./schema-utils-D3LyFZWY.mjs";
import { t as FSRSMemoryStateSchema } from "./schema-BcQtDzN0.mjs";
import { FSRSValidationError } from "./error.mjs";
import { Rating, State, defineMiddleware, defineSchema, desiredRetentionSchema, fractionalDaysConfigSchema, grades, isFiniteNumber, isObject, parse, scheduledDaysSchema } from "@open-spaced-repetition/srs-kit";
import { schedulerStatsMiddleware as schedulerStatsMiddleware$1, statsConfigSchema, statsFieldsSchema } from "@open-spaced-repetition/srs-kit/middleware";

// src/middlewares/fuzzing/core.ts
const FUZZ_RANGES = Object.freeze([
	{
		start: 2.5,
		end: 7,
		factor: .15
	},
	{
		start: 7,
		end: 20,
		factor: .1
	},
	{
		start: 20,
		end: Number.POSITIVE_INFINITY,
		factor: .05
	}
]);
function getFuzzRange(interval, elapsedDays, maximumInterval, fuzzRanges = FUZZ_RANGES) {
	let delta = 1;
	for (const range of fuzzRanges) delta += range.factor * Math.max(Math.min(interval, range.end) - range.start, 0);
	const cappedInterval = Math.min(interval, maximumInterval);
	let minInterval = Math.max(2, Math.round(cappedInterval - delta));
	const maxInterval = Math.min(Math.round(cappedInterval + delta), maximumInterval);
	if (cappedInterval > elapsedDays) minInterval = Math.max(minInterval, elapsedDays + 1);
	minInterval = Math.min(minInterval, maxInterval);
	return {
		minInterval,
		maxInterval
	};
}
function fnv1a32(str) {
	let hash = 2166136261;
	for (let index = 0; index < str.length; index += 1) {
		hash ^= str.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return hash >>> 0;
}
function mulberry32(seed) {
	let a = seed >>> 0;
	return () => {
		let t = a += 1831565813;
		t = Math.imul(t ^ t >>> 15, t | 1);
		t ^= t + Math.imul(t ^ t >>> 7, t | 61);
		return ((t ^ t >>> 14) >>> 0) / 4294967296;
	};
}
const fnv1aMulberry32Rng = (seed) => mulberry32(fnv1a32(seed));
/**
* Applies deterministic fuzzing, preserving unfuzzed fractional intervals when configured.
*/
function withFuzzing(interval, elapsedDays, config, seed) {
	if (!config.enableFuzz || interval < 2.5) return config.fractionalDays ? interval : Math.round(interval);
	const { minInterval, maxInterval } = getFuzzRange(interval, elapsedDays, config.maximumInterval);
	const fuzzFactor = fnv1aMulberry32Rng(seed ?? String(Date.now()))();
	return Math.floor(fuzzFactor * (maxInterval - minInterval + 1) + minInterval);
}

// src/middlewares/learning-steps/core.ts
const DECIMAL_PATTERN = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const ConvertStepUnitToMinutes = (step) => {
	if (typeof step !== "string" || step.length < 2) throw new FSRSValidationError(`Invalid step value: ${step}`);
	const unit = step.slice(-1);
	const numericPart = step.slice(0, -1);
	if (!DECIMAL_PATTERN.test(numericPart)) throw new FSRSValidationError(`Invalid step value: ${step}`);
	const value = Number(numericPart);
	if (!Number.isFinite(value)) throw new FSRSValidationError(`Invalid step value: ${step}`);
	let minutes;
	switch (unit) {
		case "m":
			minutes = value;
			break;
		case "h":
			minutes = value * 60;
			break;
		case "d":
			minutes = value * 1440;
			break;
		default: throw new FSRSValidationError(`Invalid step unit: ${step}, expected m/h/d`);
	}
	if (!Number.isFinite(minutes) || !Number.isFinite(minutes * 60)) throw new FSRSValidationError(`Invalid step value: ${step}`);
	return minutes;
};
/**
* Calculates the grade-specific schedule for the current learning step.
*
* The focused config keeps this core independent from the legacy
* `FSRSParameters` shape so it can also drive the scheduler middleware.
*/
const calculateLearningSteps = (config, state, learningStep) => {
	const steps = state === State.Relearning || state === State.Review ? config.relearningSteps : config.learningSteps;
	const stepsLength = steps.length;
	if (stepsLength === 0 || learningStep >= stepsLength) return {};
	const learningStepUnit = steps[Math.max(0, learningStep)];
	if (state === State.Review) return { [Rating.Again]: {
		scheduledMinutes: ConvertStepUnitToMinutes(learningStepUnit),
		nextStep: 0
	} };
	const firstMinutes = ConvertStepUnitToMinutes(steps[0]);
	const secondMinutes = stepsLength > 1 ? ConvertStepUnitToMinutes(steps[1]) : void 0;
	const hardMinutes = secondMinutes === void 0 ? firstMinutes * 1.5 : (firstMinutes + secondMinutes) / 2;
	const result = {
		[Rating.Again]: {
			scheduledMinutes: firstMinutes,
			nextStep: 0
		},
		[Rating.Hard]: {
			scheduledMinutes: hardMinutes,
			nextStep: learningStep
		}
	};
	const nextStepUnit = steps[learningStep + 1];
	if (nextStepUnit) {
		const nextMinutes = learningStep === 0 && secondMinutes !== void 0 ? secondMinutes : ConvertStepUnitToMinutes(nextStepUnit);
		if (nextMinutes > 0) result[Rating.Good] = {
			scheduledMinutes: nextMinutes,
			nextStep: learningStep + 1
		};
	}
	return result;
};

// src/middlewares/learning-steps/schema.ts
const defaultLearningSteps = Object.freeze(["1m", "10m"]);
const defaultRelearningSteps = Object.freeze(["10m"]);
const defaultGraduatingInterval = 1;
function isStepUnit(value) {
	if (typeof value !== "string") return false;
	try {
		const minutes = ConvertStepUnitToMinutes(value);
		return Number.isFinite(minutes * 9e4);
	} catch {
		return false;
	}
}
function isStepList(value) {
	if (!Array.isArray(value) || Object.getOwnPropertyNames(value).length - 1 < value.length) return false;
	for (let index = 0; index < value.length; index++) if (!Object.hasOwn(value, index) || !isStepUnit(value[index])) return false;
	return true;
}
const learningStepsConfigSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected learning steps config object" }] };
	const { enableShortTerm, learningSteps, relearningSteps } = value;
	if (typeof enableShortTerm !== "boolean") return { issues: [{ message: "Expected enableShortTerm boolean" }] };
	if (!isStepList(learningSteps)) return { issues: [{ message: "Expected valid learningSteps array" }] };
	if (!isStepList(relearningSteps)) return { issues: [{ message: "Expected valid relearningSteps array" }] };
	const { graduatingInterval = 1, allowModelOverride = false } = value;
	if (!isFiniteNumber(graduatingInterval) || graduatingInterval <= 0) return { issues: [{ message: "Expected positive graduatingInterval days" }] };
	if (typeof allowModelOverride !== "boolean") return { issues: [{ message: "Expected allowModelOverride boolean" }] };
	return { value: {
		enableShortTerm,
		learningSteps,
		relearningSteps,
		graduatingInterval,
		allowModelOverride
	} };
});
const learningStepFieldsSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected learning step fields object" }] };
	const { learningStep } = value;
	if (learningStep === void 0) return { value: { learningStep: 0 } };
	if (typeof learningStep !== "number" || !Number.isSafeInteger(learningStep) || learningStep < 0) return { issues: [{ message: "Expected non-negative integer learningStep" }] };
	return { value: { learningStep } };
});

// src/middlewares/monotonic-interval/core.ts
/**
* Keeps rating intervals monotonic after rounding and fuzzing.
*
* The first interval is capped at the maximum. Zero-day intervals may remain
* equal; after a positive result, each later interval is kept at least one day
* after the previous result until the maximum is reached. The input tuple is
* never mutated.
*/
function calculateScheduleDays(candidates, maximumInterval) {
	const first = Math.min(candidates[0], maximumInterval);
	if (candidates.length === 1) return [first];
	const second = Math.min(Math.max(candidates[1], first === 0 ? 0 : first + 1), maximumInterval);
	if (candidates.length === 2) return [first, second];
	const third = Math.min(Math.max(candidates[2], second === 0 ? 0 : second + 1), maximumInterval);
	if (candidates.length === 3) return [
		first,
		second,
		third
	];
	return [
		first,
		second,
		third,
		Math.min(Math.max(candidates[3], third === 0 ? 0 : third + 1), maximumInterval)
	];
}
const SECONDS_PER_DAY = 86400;
const toSeconds = (days) => Math.round(days * SECONDS_PER_DAY);
/**
* Keeps the current rating interval after every lower rating.
*
* Once a day interval appears, later ratings advance by at least one day and
* sub-day candidates are ignored. Otherwise sub-day intervals never decrease,
* and a candidate that is not lower than the previous one advances by one
* second when it would land on the same second as the previous result. Zero-day
* intervals may remain equal.
*/
function calculateScheduleDay(candidates, maximumInterval) {
	let scheduledDay;
	let subDay = candidates[0];
	for (let index = 0; index < candidates.length; index++) {
		const interval = candidates[index];
		if (interval >= 1) scheduledDay = Math.min(scheduledDay === void 0 ? interval : Math.max(interval, scheduledDay + 1), maximumInterval);
		else if (scheduledDay === void 0 && index > 0) {
			const raised = Math.max(interval, subDay);
			subDay = subDay > 0 && toSeconds(interval) >= toSeconds(candidates[index - 1]) && toSeconds(raised) === toSeconds(subDay) ? subDay + 1 / SECONDS_PER_DAY : raised;
		}
	}
	return scheduledDay ?? subDay;
}

// src/middlewares/cost-adr/constants.ts
/** Default used by fsrs-rs examples/cost_adr.rs, ExampleConfig::default(). */
const COST_ADR_DEFAULT_GOAL_COST_WEIGHT = 64;
const COST_ADR_DEFAULT_POLICY = Object.freeze({
	coefficients: Object.freeze([
		-.202,
		9.14,
		-.0978,
		.226,
		-5.31,
		-7.44,
		24.1,
		-.375,
		1.81,
		-22.9,
		-5.82,
		22.3,
		1.72,
		-1.99,
		-19.4
	]),
	costWeightMin: 0,
	costWeightMax: 1024,
	retentionMin: .3,
	retentionMax: .995,
	bounds: Object.freeze({
		sMin: 1e-4,
		sMax: 36500,
		dMin: 1,
		dMax: 10
	})
});

// src/middlewares/cost-adr/core.ts
function evaluateCostAdrRetention(policy, memoryState, costWeight) {
	const { bounds, coefficients } = policy;
	const stability = clamp(memoryState.stability, bounds.sMin, bounds.sMax);
	const difficulty = clamp(memoryState.difficulty, bounds.dMin, bounds.dMax);
	const logMin = Math.log(bounds.sMin);
	const xs = clamp((Math.log(stability) - logMin) / (Math.log(bounds.sMax) - logMin), 0, 1);
	const xd = clamp((difficulty - bounds.dMin) / (bounds.dMax - bounds.dMin), 0, 1);
	const weight = clamp(costWeight, policy.costWeightMin, policy.costWeightMax);
	const logWeightMin = Math.log1p(policy.costWeightMin);
	const z = clamp((Math.log1p(weight) - logWeightMin) / (Math.log1p(policy.costWeightMax) - logWeightMin), 0, 1);
	const features = [
		1,
		xs,
		xd,
		xs * xd,
		xs * xs
	];
	const dot = (offset) => features.reduce((sum, feature, index) => sum + coefficients[offset + index] * feature, 0);
	const value = dot(0) - softplus(dot(5)) * z - softplus(dot(10)) * z * z;
	const exp = Math.exp(-Math.abs(value));
	const sigmoid = value >= 0 ? 1 / (1 + exp) : exp / (1 + exp);
	return clamp(policy.retentionMin + (policy.retentionMax - policy.retentionMin) * sigmoid, policy.retentionMin, policy.retentionMax);
}
function softplus(value) {
	if (value > 20) return value;
	if (value < -20) return Math.exp(value);
	return Math.log1p(Math.exp(value));
}

// src/middlewares/cost-adr/schema.ts
const costAdrPolicySchema = defineSchema((value) => {
	if (!isObject(value) || !isNumberArray(value.coefficients) || value.coefficients.length !== 15 || value.coefficients.some((coefficient) => coefficient < -64 || coefficient > 64) || !isFiniteNumber(value.costWeightMin) || !isFiniteNumber(value.costWeightMax) || value.costWeightMin < 0 || value.costWeightMax <= value.costWeightMin || Math.log1p(value.costWeightMax) <= Math.log1p(value.costWeightMin) || !isFiniteNumber(value.retentionMin) || !isFiniteNumber(value.retentionMax) || value.retentionMin <= 0 || value.retentionMax <= value.retentionMin || value.retentionMax >= 1) return { issues: [{ message: "Expected valid Cost ADR policy" }] };
	const { bounds } = value;
	if (!isObject(bounds) || !isFiniteNumber(bounds.sMin) || !isFiniteNumber(bounds.sMax) || !isFiniteNumber(bounds.dMin) || !isFiniteNumber(bounds.dMax) || bounds.sMin <= 0 || bounds.sMax <= bounds.sMin || Math.log(bounds.sMax) <= Math.log(bounds.sMin) || bounds.dMax <= bounds.dMin || !Number.isFinite(bounds.dMax - bounds.dMin)) return { issues: [{ message: "Expected valid Cost ADR bounds" }] };
	return { value: {
		coefficients: Array.from(value.coefficients),
		costWeightMin: value.costWeightMin,
		costWeightMax: value.costWeightMax,
		retentionMin: value.retentionMin,
		retentionMax: value.retentionMax,
		bounds: {
			sMin: bounds.sMin,
			sMax: bounds.sMax,
			dMin: bounds.dMin,
			dMax: bounds.dMax
		}
	} };
});
const costAdrConfigSchema = defineSchema((value) => {
	if (!isObject(value) || !isFiniteNumber(value.goalCostWeight) || value.goalCostWeight < 0 || value.goalCostWeight > 1024) return { issues: [{ message: "Expected finite goalCostWeight in [0, 1024]" }] };
	const policy = costAdrPolicySchema["~standard"].validate(value.costAdrPolicy);
	if (policy.issues) return policy;
	return { value: {
		costAdrPolicy: policy.value,
		goalCostWeight: value.goalCostWeight
	} };
});

// src/middlewares/cost-adr/middleware.ts
const costAdrRetentionsSymbol = Symbol("ts-fsrs.cost-adr.retentions");
/**
* Use instead of fixed desired-retention middleware. Interval limits belong to
* schedulerMaximumIntervalMiddleware.
*/
const schedulerCostAdrMiddleware = defineMiddleware({
	name: Symbol("ts-fsrs.cost-adr"),
	schema: { config: costAdrConfigSchema },
	handlers: { nextInterval(ctx, next) {
		const { costAdrPolicy, goalCostWeight } = ctx.config;
		const candidate = ctx.candidate;
		candidate[costAdrRetentionsSymbol] ??= {
			retentions: candidate.desiredRetention,
			lastGrade: 0
		};
		const cached = candidate[costAdrRetentionsSymbol];
		for (const grade of grades) {
			if (grade > ctx.input.grade) break;
			if (grade <= cached.lastGrade) continue;
			cached.retentions[grade] = evaluateCostAdrRetention(costAdrPolicy, parse(FSRSMemoryStateSchema, candidate.step(grade)), goalCostWeight);
			cached.lastGrade = grade;
		}
		next();
	} }
});

// src/middlewares/desired-retention/schema.ts
const desiredRetentionConfigSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected desiredRetention in (0, 1)" }] };
	const retention = value.desiredRetention;
	const desiredRetention = {};
	if (typeof retention === "number") {
		const result = desiredRetentionSchema.safeParse(retention);
		if (!result.success) return { issues: [{ message: "Expected desiredRetention in (0, 1)" }] };
		for (const grade of grades) desiredRetention[grade] = result.data;
	} else {
		if (!isObject(retention)) return { issues: [{ message: "Expected desiredRetention in (0, 1)" }] };
		for (const grade of grades) {
			const result = desiredRetentionSchema.safeParse(retention[grade]);
			if (!result.success) return { issues: [{ message: "Expected desiredRetention in (0, 1)" }] };
			desiredRetention[grade] = result.data;
		}
	}
	return { value: { desiredRetention } };
});

// src/middlewares/desired-retention/middleware.ts
const retentionInjectedSymbol = Symbol("ts-fsrs.desired-retention.injected");
const schedulerDesiredRetentionMiddleware = defineMiddleware({
	name: Symbol("ts-fsrs.desired-retention"),
	schema: { config: desiredRetentionConfigSchema },
	handlers: { nextInterval(ctx, next) {
		const candidate = ctx.candidate;
		if (ctx.input.desiredRetention === void 0 && !candidate[retentionInjectedSymbol]) {
			for (const grade of grades) candidate.desiredRetention[grade] = ctx.config.desiredRetention[grade];
			candidate[retentionInjectedSymbol] = true;
		}
		next();
	} }
});

// src/middlewares/fuzzing/card-id.ts
function createCardId() {
	const crypto = globalThis.crypto;
	if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
	const bytes = /* @__PURE__ */ new Uint8Array(16);
	if (typeof crypto?.getRandomValues === "function") crypto.getRandomValues(bytes);
	else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
	bytes[6] = bytes[6] & 15 | 64;
	bytes[8] = bytes[8] & 63 | 128;
	const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// src/middlewares/fuzzing/schema.ts
function parseCardId(value) {
	if (typeof value === "string" && value.length > 0) return value;
	if (typeof value === "number" && Number.isFinite(value)) return value;
}
const fuzzingConfigSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected fuzzing config object" }] };
	const { enableFuzz, maximumInterval } = value;
	if (typeof enableFuzz !== "boolean") return { issues: [{ message: "Expected enableFuzz boolean" }] };
	if (typeof maximumInterval !== "number" || !Number.isSafeInteger(maximumInterval) || maximumInterval <= 0) return { issues: [{ message: "Expected positive integer maximumInterval" }] };
	const fractional = fractionalDaysConfigSchema["~standard"].validate(value);
	if (fractional.issues) return fractional;
	return { value: {
		enableFuzz,
		maximumInterval,
		fractionalDays: fractional.value.fractionalDays
	} };
});
const fuzzingCardInitInputSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected fuzzing card init input object" }] };
	if (value.cardId === void 0) return { value: {} };
	const cardId = parseCardId(value.cardId);
	return cardId === void 0 ? { issues: [{ message: "Expected new card cardId" }] } : { value: { cardId } };
});
const fuzzingCardFieldsSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected card cardId" }] };
	const cardId = parseCardId(value.cardId);
	if (cardId === void 0) return { issues: [{ message: "Expected card cardId" }] };
	const { reps } = value;
	if (typeof reps !== "number" || !Number.isSafeInteger(reps) || reps < 0) return { issues: [{ message: "Expected non-negative integer reps" }] };
	return { value: {
		cardId,
		reps
	} };
});
const fuzzingRevlogFieldsSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected revlog cardId" }] };
	const cardId = parseCardId(value.cardId);
	return cardId === void 0 ? { issues: [{ message: "Expected revlog cardId" }] } : { value: { cardId } };
});

// src/middlewares/fuzzing/middleware.ts
const fuzzingDecoratorSymbol = Symbol("ts-fsrs.fuzzing.decorator");
function createSchedulerFuzzingMiddleware(options = {}) {
	const { fuzzingRange = FUZZ_RANGES, rng = fnv1aMulberry32Rng } = options;
	function decorateInterval(ctx, reps) {
		if (!ctx.config.enableFuzz) return;
		const candidate = ctx.candidate;
		if (candidate[fuzzingDecoratorSymbol]) return;
		candidate[fuzzingDecoratorSymbol] = true;
		const nextInterval = candidate.nextInterval;
		const seed = `${ctx.input.card.cardId}${reps}`;
		let fuzzFactor;
		candidate.nextInterval = (memoryState, desiredRetention) => {
			const interval = nextInterval(memoryState, desiredRetention);
			if (interval < 2.5) return ctx.config.fractionalDays ? interval : Math.round(interval);
			const { minInterval, maxInterval } = getFuzzRange(interval, ctx.elapsedDays, ctx.config.maximumInterval, fuzzingRange);
			fuzzFactor ??= rng(seed)();
			return Math.floor(fuzzFactor * (maxInterval - minInterval + 1) + minInterval);
		};
	}
	return defineMiddleware({
		name: Symbol("ts-fsrs.fuzzing"),
		schema: {
			config: fuzzingConfigSchema,
			cardInitInput: fuzzingCardInitInputSchema,
			card: fuzzingCardFieldsSchema,
			revlog: fuzzingRevlogFieldsSchema
		},
		defaultValue: { card(ctx) {
			if (ctx.operation === "forget") return {
				cardId: ctx.input.cardId,
				reps: ctx.config.clearStatsOnForget === false ? ctx.input.reps : 0
			};
			return {
				cardId: ctx.input.cardId ?? createCardId(),
				reps: 0
			};
		} },
		handlers: {
			nextInterval(ctx, next) {
				decorateInterval(ctx, ctx.input.card.reps + 1);
				if (ctx.config.enableFuzz) ctx.scheduledDays = void 0;
				next();
			},
			review(ctx, next) {
				const card = ctx.input.card;
				const reps = card.reps + 1;
				decorateInterval(ctx, reps);
				next();
				ctx.result.card.cardId = card.cardId;
				ctx.result.card.reps ??= reps;
				ctx.result.revlog.cardId = card.cardId;
			},
			rollback(ctx, next) {
				next();
				ctx.result.card.cardId = ctx.input.revlog.cardId;
				ctx.result.card.reps ??= Math.max(0, ctx.input.card.reps - 1);
			}
		}
	});
}
const schedulerFuzzingMiddleware = createSchedulerFuzzingMiddleware();

// src/middlewares/learning-steps/middleware.ts
const MINUTES_PER_DAY = 1440;
const SECONDS_PER_MINUTE = 60;
const resolvedStepsSymbol = Symbol("ts-fsrs.learning-steps.resolved");
const schedulerLearningStepsMiddleware = defineMiddleware({
	name: Symbol("ts-fsrs.learning-steps"),
	schema: {
		config: learningStepsConfigSchema,
		card: learningStepFieldsSchema,
		revlog: learningStepFieldsSchema
	},
	defaultValue: { card() {
		return { learningStep: 0 };
	} },
	handlers: {
		nextInterval: scheduleLearningSteps,
		review(ctx, next) {
			const resolved = ctx.config.enableShortTerm ? resolveLearningSteps(ctx) : void 0;
			next();
			const { card, grade } = ctx.input;
			const { graduatingInterval } = ctx.config;
			const scheduledDays = ctx.scheduledDays;
			const step = resolved?.stepIntervals[grade] !== void 0 ? resolved.steps[grade] : void 0;
			ctx.result.revlog.learningStep = card.learningStep;
			ctx.result.card.learningStep = 0;
			if (grade === Rating.Again && resolved?.overridesStep[grade] === true || scheduledDays !== void 0 && scheduledDays < graduatingInterval) {
				ctx.result.card.state = nextLearningState(card.state);
				ctx.result.card.scheduleStatus = "learning";
				if (step) ctx.result.card.learningStep = Math.max(0, step.nextStep);
			}
		},
		rollback(ctx, next) {
			next();
			ctx.result.card.learningStep = ctx.input.revlog.learningStep;
		}
	}
});
function scheduleLearningSteps(ctx, next) {
	if (!ctx.config.enableShortTerm) {
		next();
		return;
	}
	const resolved = resolveLearningSteps(ctx);
	next();
	const { grade } = ctx.input;
	const stepInterval = resolved.stepIntervals[grade];
	if (stepInterval !== void 0 && !resolved.overridesStep[grade]) ctx.scheduledDays = stepInterval;
	return resolved;
}
function resolveLearningSteps(ctx) {
	const candidate = ctx.candidate;
	const cached = candidate[resolvedStepsSymbol];
	if (cached) return cached;
	const { card } = ctx.input;
	const { config } = ctx;
	const stepList = card.state === State.Relearning || card.state === State.Review ? config.relearningSteps : config.learningSteps;
	const steps = calculateLearningSteps(config, card.state, card.learningStep);
	const stepIntervals = {};
	for (const grade of grades) {
		const step = steps[grade];
		if (!step) continue;
		const minutes = Math.round(Math.max(0, step.scheduledMinutes) * SECONDS_PER_MINUTE) / SECONDS_PER_MINUTE;
		if (minutes > 0) stepIntervals[grade] = minutes / MINUTES_PER_DAY;
	}
	const resolved = {
		steps,
		hasSteps: stepList.length > 0,
		stepIntervals,
		overridesStep: {}
	};
	candidate[resolvedStepsSymbol] = resolved;
	const nextInterval = candidate.nextInterval;
	candidate.nextInterval = (memoryState, desiredRetention) => {
		const grade = candidate.findGrade(memoryState);
		if (grade === void 0) return nextInterval(memoryState, desiredRetention);
		const interval = getLearningStepInterval(resolved, grade, config, () => nextInterval(memoryState, desiredRetention));
		const stepInterval = resolved.stepIntervals[grade];
		resolved.overridesStep[grade] = stepInterval !== void 0 && interval !== stepInterval;
		return interval;
	};
	return resolved;
}
/**
* Applies steps and graduation to a grade's interval. The model interval is
* only evaluated when a policy needs it.
*
* Examples with steps `['1m', '10m']` / `['10m']` and `graduatingInterval: 1`:
*
* | Card                | Grade | Override | Step  | Model | Interval       |
* | ------------------- | ----- | -------- | ----- | ----- | -------------- |
* | New                 | Good  | off      | 10m   | -     | 10m            |
* | New                 | Again | on       | 1m    | 3s    | 1m             |
* | New                 | Hard  | on       | 5.5m  | 14h   | 14h            |
* | Review              | Again | on       | 10m   | 13d   | 1d (capped)    |
* | Learning, last step | Good  | on/off   | -     | 7m    | 1d (graduates) |
* | Review              | Good  | on/off   | -     | 2h    | 1d             |
* | Review, empty steps | Good  | on/off   | -     | 2h    | 2h             |
*/
function getLearningStepInterval(resolved, grade, { allowModelOverride, graduatingInterval }, modelInterval) {
	const stepInterval = resolved.stepIntervals[grade];
	switch (grade) {
		case Rating.Again:
			if (stepInterval === void 0) return modelInterval();
			return allowModelOverride ? Math.max(stepInterval, Math.min(modelInterval(), graduatingInterval)) : stepInterval;
		default:
			if (stepInterval === void 0) return resolved.hasSteps ? Math.max(modelInterval(), graduatingInterval) : modelInterval();
			return allowModelOverride ? Math.max(stepInterval, modelInterval()) : stepInterval;
	}
}
function nextLearningState(state) {
	if (state === State.New) return State.Learning;
	if (state === State.Review) return State.Relearning;
	return state;
}

// src/middlewares/leech/schema.ts
const DEFAULT_LEECH_THRESHOLD = 0;
const leechConfigSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected leech config object" }] };
	const leechThreshold = value.leechThreshold === void 0 ? 0 : value.leechThreshold;
	if (typeof leechThreshold !== "number" || !Number.isSafeInteger(leechThreshold) || leechThreshold < 0) return { issues: [{ message: "Expected non-negative integer leechThreshold" }] };
	return { value: { leechThreshold } };
});
const leechCardFieldsSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected leech card fields" }] };
	const { lapses } = value;
	if (typeof lapses !== "number" || !Number.isSafeInteger(lapses) || lapses < 0) return { issues: [{ message: "Expected non-negative integer lapses" }] };
	return { value: { lapses } };
});

// src/middlewares/leech/middleware.ts
/** Register before middleware that writes scheduleStatus after next(). */
const schedulerLeechMiddleware = defineMiddleware({
	name: Symbol("ts-fsrs.leech"),
	scheduleStatus: ["suspended"],
	schema: {
		config: leechConfigSchema,
		card: leechCardFieldsSchema
	},
	defaultValue: { card(ctx) {
		return { lapses: ctx.operation === "forget" && ctx.config.clearStatsOnForget === false ? ctx.input.lapses : 0 };
	} },
	handlers: {
		review(ctx, next) {
			next();
			const card = ctx.input.card;
			const isLapse = card.state === State.Review && ctx.input.grade === Rating.Again;
			ctx.result.card.lapses ??= isLapse ? card.lapses + 1 : card.lapses;
			const { lapses } = ctx.result.card;
			const { leechThreshold } = ctx.config;
			if (isLapse && leechThreshold > 0 && lapses % leechThreshold === 0) ctx.result.card.scheduleStatus = "suspended";
		},
		rollback(ctx, next) {
			next();
			const card = ctx.input.card;
			const revlog = ctx.input.revlog;
			const isLapse = revlog.rating === Rating.Again && revlog.state === State.Review;
			ctx.result.card.lapses ??= Math.max(0, card.lapses - (isLapse ? 1 : 0));
		}
	}
});

// src/middlewares/monotonic-interval/schema.ts
const DEFAULT_MAXIMUM_INTERVAL = 36500;
const monotonicIntervalConfigSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected monotonic interval config" }] };
	const maximumInterval = value.maximumInterval === void 0 ? DEFAULT_MAXIMUM_INTERVAL : value.maximumInterval;
	if (typeof maximumInterval !== "number" || !Number.isSafeInteger(maximumInterval) || maximumInterval <= 0) return { issues: [{ message: "Expected positive integer maximumInterval" }] };
	return { value: { maximumInterval } };
});

// src/middlewares/maximum-interval/middleware.ts
/** Register after learning steps so explicit steps can keep their exact delay. */
const schedulerMaximumIntervalMiddleware = defineMiddleware({
	name: Symbol("ts-fsrs.maximum-interval"),
	schema: { config: monotonicIntervalConfigSchema },
	handlers: { nextInterval(ctx, next) {
		next();
		if (ctx.scheduledDays !== void 0) ctx.scheduledDays = Math.min(ctx.scheduledDays, ctx.config.maximumInterval);
	} }
});

// src/middlewares/monotonic-interval/middleware.ts
/** Register after fuzzing and learning steps, when present. */
const schedulerMonotonicIntervalMiddleware = defineMiddleware({
	name: Symbol("ts-fsrs.monotonic-interval"),
	schema: { config: monotonicIntervalConfigSchema },
	handlers: { nextInterval(ctx, next) {
		const { grade } = ctx.input;
		const interval = (rating) => ctx.candidate.nextInterval(ctx.candidate.step(rating), parse(desiredRetentionSchema, ctx.candidate.desiredRetention[rating]));
		const schedule = (...candidates) => calculateScheduleDay(candidates, ctx.config.maximumInterval);
		next();
		const scheduledDays = ctx.scheduledDays;
		switch (grade) {
			case Rating.Again:
				ctx.scheduledDays = schedule(scheduledDays);
				break;
			case Rating.Hard:
				ctx.scheduledDays = schedule(interval(Rating.Again), scheduledDays);
				break;
			case Rating.Good:
				ctx.scheduledDays = schedule(interval(Rating.Again), interval(Rating.Hard), scheduledDays);
				break;
			case Rating.Easy: ctx.scheduledDays = schedule(interval(Rating.Again), interval(Rating.Hard), interval(Rating.Good), scheduledDays);
		}
	} }
});

// src/middlewares/scheduled-days/schema.ts
const scheduledDaysFieldsSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected object with scheduledDays" }] };
	const scheduledDays = scheduledDaysSchema.safeParse(value.scheduledDays);
	if (!scheduledDays.success) return scheduledDays;
	return { value: { scheduledDays: scheduledDays.data } };
});

// src/middlewares/scheduled-days/middleware.ts
/** Register before interval middleware so it records their final value on unwind. */
const schedulerScheduledDaysMiddleware = defineMiddleware({
	name: Symbol("ts-fsrs.scheduled-days"),
	schema: {
		config: fractionalDaysConfigSchema,
		card: scheduledDaysFieldsSchema,
		revlog: scheduledDaysFieldsSchema
	},
	defaultValue: { card() {
		return { scheduledDays: 0 };
	} },
	handlers: {
		review(ctx, next) {
			const previousScheduledDays = ctx.input.card.scheduledDays;
			next();
			const days = Math.max(0, ctx.scheduledDays ?? 0);
			ctx.result.card.scheduledDays = ctx.config.fractionalDays ? days : Math.floor(days);
			ctx.result.revlog.scheduledDays = previousScheduledDays;
		},
		rollback(ctx, next) {
			next();
			ctx.result.card.scheduledDays = ctx.input.revlog.scheduledDays;
		}
	}
});

export { defaultGraduatingInterval as A, withFuzzing as B, schedulerCostAdrMiddleware as C, COST_ADR_DEFAULT_POLICY as D, COST_ADR_DEFAULT_GOAL_COST_WEIGHT as E, ConvertStepUnitToMinutes as F, calculateLearningSteps as I, FUZZ_RANGES as L, defaultRelearningSteps as M, learningStepFieldsSchema as N, calculateScheduleDay as O, learningStepsConfigSchema as P, fnv1aMulberry32Rng as R, desiredRetentionConfigSchema as S, costAdrPolicySchema as T, fuzzingCardFieldsSchema as _, scheduledDaysFieldsSchema as a, fuzzingRevlogFieldsSchema as b, DEFAULT_MAXIMUM_INTERVAL as c, DEFAULT_LEECH_THRESHOLD as d, leechCardFieldsSchema as f, schedulerFuzzingMiddleware as g, createSchedulerFuzzingMiddleware as h, schedulerScheduledDaysMiddleware as i, defaultLearningSteps as j, calculateScheduleDays as k, monotonicIntervalConfigSchema as l, schedulerLearningStepsMiddleware as m, statsConfigSchema as n, schedulerMonotonicIntervalMiddleware as o, leechConfigSchema as p, statsFieldsSchema as r, schedulerMaximumIntervalMiddleware as s, schedulerStatsMiddleware$1 as t, schedulerLeechMiddleware as u, fuzzingCardInitInputSchema as v, costAdrConfigSchema as w, schedulerDesiredRetentionMiddleware as x, fuzzingConfigSchema as y, getFuzzRange as z };