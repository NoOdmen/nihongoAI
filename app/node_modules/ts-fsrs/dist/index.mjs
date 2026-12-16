import { i as roundTo, r as clamp } from "./schema-utils-D3LyFZWY.mjs";
import { t as FSRSMemoryStateSchema } from "./schema-BcQtDzN0.mjs";
import { A as defaultGraduatingInterval, B as withFuzzing, C as schedulerCostAdrMiddleware, D as COST_ADR_DEFAULT_POLICY, E as COST_ADR_DEFAULT_GOAL_COST_WEIGHT, F as ConvertStepUnitToMinutes, I as calculateLearningSteps, L as FUZZ_RANGES, M as defaultRelearningSteps, N as learningStepFieldsSchema, O as calculateScheduleDay, P as learningStepsConfigSchema, R as fnv1aMulberry32Rng, S as desiredRetentionConfigSchema, T as costAdrPolicySchema, _ as fuzzingCardFieldsSchema, a as scheduledDaysFieldsSchema, b as fuzzingRevlogFieldsSchema, c as DEFAULT_MAXIMUM_INTERVAL, d as DEFAULT_LEECH_THRESHOLD, f as leechCardFieldsSchema, g as schedulerFuzzingMiddleware, h as createSchedulerFuzzingMiddleware, i as schedulerScheduledDaysMiddleware, j as defaultLearningSteps, k as calculateScheduleDays, l as monotonicIntervalConfigSchema, m as schedulerLearningStepsMiddleware, n as statsConfigSchema, o as schedulerMonotonicIntervalMiddleware, p as leechConfigSchema, r as statsFieldsSchema, s as schedulerMaximumIntervalMiddleware, t as schedulerStatsMiddleware, u as schedulerLeechMiddleware, v as fuzzingCardInitInputSchema, w as costAdrConfigSchema, x as schedulerDesiredRetentionMiddleware, y as fuzzingConfigSchema, z as getFuzzRange } from "./middlewares-BTDACQpv.mjs";
import { FSRSValidationError } from "./error.mjs";
import { n as FSRS5_DECAY } from "./constants-BFd8TK4z.mjs";
import { d as FSRS6_DECAY, f as FSRS6_DEFAULT_WEIGHTS, l as migrateFSRS6Parameters, m as FSRS6_W17_W18_CEILING, o as clipFSRS6Parameters, p as FSRS6_MODEL_BOUNDS, t as FSRS6Model, u as FSRS6ParameterBounds } from "./fsrs-6-CsW_0HyY.mjs";
import { Rating, Rating as Rating$2, State, State as State$2, defineChrono, defineMiddleware, defineModel, defineScheduler, defineScheduler as defineScheduler$1, desiredRetentionSchema, elapsedDaysSchema, gradeSchema, ratingSchema, scheduledDaysSchema, schedulerStatsMiddleware as schedulerStatsMiddleware$1, stateSchema } from "@open-spaced-repetition/srs-kit";
import { dateChrono, dateChrono as dateChrono$1 } from "@open-spaced-repetition/srs-kit/chrono/date";
import { numericChrono } from "@open-spaced-repetition/srs-kit/chrono/numeric";
import { temporalInstantChrono } from "@open-spaced-repetition/srs-kit/chrono/temporal-instant";

// src/legacy/convert.ts
/** @deprecated Use the selected scheduler/model schemas and explicit input conversion at application boundaries. */
var TypeConvert = class TypeConvert {
	/** @deprecated Map legacy card fields to the selected scheduler's card input and deserialize dates explicitly. */
	static card(card) {
		return {
			...card,
			state: TypeConvert.state(card.state),
			due: TypeConvert.time(card.due),
			last_review: card.last_review ? TypeConvert.time(card.last_review) : void 0
		};
	}
	/** @deprecated Use ratingSchema for numeric values; map string labels explicitly before validation. */
	static rating(value) {
		if (typeof value === "string") {
			const firstLetter = value.charAt(0).toUpperCase();
			const restOfString = value.slice(1).toLowerCase();
			const ret = Rating$2[`${firstLetter}${restOfString}`];
			if (ret === void 0) throw new FSRSValidationError(`Invalid rating:[${value}]`);
			return ret;
		} else if (typeof value === "number") return value;
		throw new FSRSValidationError(`Invalid rating:[${value}]`);
	}
	/** @deprecated Use stateSchema for numeric values; map string labels explicitly before validation. */
	static state(value) {
		if (typeof value === "string") {
			const firstLetter = value.charAt(0).toUpperCase();
			const restOfString = value.slice(1).toLowerCase();
			const ret = State$2[`${firstLetter}${restOfString}`];
			if (ret === void 0) throw new FSRSValidationError(`Invalid state:[${value}]`);
			return ret;
		} else if (typeof value === "number") return value;
		throw new FSRSValidationError(`Invalid state:[${value}]`);
	}
	/** @deprecated Use new Date(value) for supported serialized inputs and reject invalid dates before passing them to dateChrono. */
	static time(value) {
		if (value instanceof Date) return value;
		const date = new Date(value);
		if (typeof value === "object" && value !== null && !Number.isNaN(Date.parse(value) || +date)) return date;
		else if (typeof value === "string") {
			const timestamp = Date.parse(value);
			if (!Number.isNaN(timestamp)) return new Date(timestamp);
			else throw new FSRSValidationError(`Invalid date:[${value}]`);
		} else if (typeof value === "number") return new Date(value);
		throw new FSRSValidationError(`Invalid date:[${value}]`);
	}
	/** @deprecated Map review logs to the selected scheduler's revlog input; preserve pre-review timestamps for rollback. */
	static review_log(log) {
		return {
			...log,
			due: TypeConvert.time(log.due),
			rating: TypeConvert.rating(log.rating),
			state: TypeConvert.state(log.state),
			review: TypeConvert.time(log.review)
		};
	}
};

// src/legacy/help.ts
/**
* 计算日期和时间的偏移，并返回一个新的日期对象。
* @param now 当前日期和时间
* @param t 时间偏移量，当 isDay 为 true 时表示天数，为 false 时表示分钟
* @param isDay （可选）是否按天数单位进行偏移，默认为 false，表示按分钟单位计算偏移
* @returns 偏移后的日期和时间对象
* @deprecated Use scheduler.chrono.add(date, days); convert minute offsets to days.
*/
function date_scheduler(now, t, isDay) {
	return new Date(isDay ? TypeConvert.time(now).getTime() + t * 24 * 60 * 60 * 1e3 : TypeConvert.time(now).getTime() + t * 60 * 1e3);
}
/** @deprecated Use scheduler.chrono.difference(from, to) in days; choose fractional-day and rounding behavior explicitly. */
function date_diff(now, pre, unit) {
	if (!now || !pre) throw new FSRSValidationError("Invalid date");
	const diff = TypeConvert.time(now).getTime() - TypeConvert.time(pre).getTime();
	let r = 0;
	switch (unit) {
		case "days":
			r = Math.floor(diff / 864e5);
			break;
		case "minutes": r = Math.floor(diff / 6e4);
	}
	return r;
}
/** @deprecated Format dates in the application with Intl.DateTimeFormat or an explicit formatter if the legacy output format is required. */
function formatDate(dateInput) {
	const date = TypeConvert.time(dateInput);
	const year = date.getFullYear();
	const month = date.getMonth() + 1;
	const day = date.getDate();
	const hours = date.getHours();
	const minutes = date.getMinutes();
	const seconds = date.getSeconds();
	return `${year}-${padZero(month)}-${padZero(day)} ${padZero(hours)}:${padZero(minutes)}:${padZero(seconds)}`;
}
function padZero(num) {
	return num < 10 ? `0${num}` : `${num}`;
}
const TIMEUNIT = [
	60,
	60,
	24,
	31,
	12
];
const TIMEUNITFORMAT = [
	"second",
	"min",
	"hour",
	"day",
	"month",
	"year"
];
/** @deprecated Format relative times in the application with Intl.RelativeTimeFormat; select units and rounding explicitly. */
function show_diff_message(due, last_review, unit, timeUnit = TIMEUNITFORMAT) {
	due = TypeConvert.time(due);
	last_review = TypeConvert.time(last_review);
	if (timeUnit.length !== TIMEUNITFORMAT.length) timeUnit = TIMEUNITFORMAT;
	let diff = due.getTime() - last_review.getTime();
	let i = 0;
	diff /= 1e3;
	for (i = 0; i < TIMEUNIT.length; i++) {
		if (diff < TIMEUNIT[i]) break;
		diff /= TIMEUNIT[i];
	}
	return `${Math.floor(diff)}${unit ? timeUnit[i] : ""}`;
}
/** @deprecated Use grades from @open-spaced-repetition/srs-kit/primitives. */
const Grades = Object.freeze([
	Rating$2.Again,
	Rating$2.Hard,
	Rating$2.Good,
	Rating$2.Easy
]);
/** @deprecated Use getFuzzRange from the fuzzing core. */
function get_fuzz_range(interval, elapsed_days, maximum_interval) {
	const { minInterval, maxInterval } = getFuzzRange(interval, elapsed_days, maximum_interval);
	return {
		min_ivl: minInterval,
		max_ivl: maxInterval
	};
}
/** @deprecated Use the configured scheduler.chrono.difference(from, to); preserve UTC calendar-day semantics explicitly if needed. */
function dateDiffInDays(last, cur) {
	const utc1 = Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate());
	const utc2 = Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate());
	return Math.floor((utc2 - utc1) / 864e5);
}

// src/legacy/abstract_scheduler.ts
/** @deprecated Use defineScheduler with an explicit model, chrono, and middleware. */
var AbstractScheduler = class {
	last;
	current;
	review_time;
	next = /* @__PURE__ */ new Map();
	model;
	parameters;
	strategies;
	elapsed_days = 0;
	_seed;
	/** @deprecated Use defineScheduler(...).create({ config }). */
	constructor(card, now, model, parameters, strategies) {
		this.model = model;
		this.parameters = parameters;
		this.last = TypeConvert.card(card);
		this.current = TypeConvert.card(card);
		this.review_time = TypeConvert.time(now);
		this.strategies = strategies;
		this.init();
	}
	checkGrade(grade) {
		if (!Number.isFinite(grade) || grade < 1 || grade > 4) throw new FSRSValidationError(`Invalid grade "${grade}",expected 1-4`);
	}
	init() {
		const { state, last_review } = this.current;
		let interval = 0;
		if (state !== State$2.New && last_review) interval = dateDiffInDays(last_review, this.review_time);
		this.current.last_review = this.review_time;
		this.elapsed_days = interval;
		this.current.reps += 1;
		this._seed = `${this.review_time.getTime()}_${this.current.reps}_${this.current.difficulty * this.current.stability}`;
	}
	/** @deprecated Use scheduler.preview({ card, now }) from the new scheduler API. */
	preview() {
		return {
			[Rating$2.Again]: this.review(Rating$2.Again),
			[Rating$2.Hard]: this.review(Rating$2.Hard),
			[Rating$2.Good]: this.review(Rating$2.Good),
			[Rating$2.Easy]: this.review(Rating$2.Easy),
			[Symbol.iterator]: this.previewIterator.bind(this)
		};
	}
	*previewIterator() {
		for (const grade of Grades) yield this.review(grade);
	}
	/** @deprecated Use scheduler.review({ card, now, grade }) from the new scheduler API. */
	review(grade) {
		const { state } = this.last;
		let item;
		this.checkGrade(grade);
		switch (state) {
			case State$2.New:
				item = this.newState(grade);
				break;
			case State$2.Learning:
			case State$2.Relearning:
				item = this.learningState(grade);
				break;
			case State$2.Review: item = this.reviewState(grade);
		}
		return item;
	}
	buildLog(rating) {
		const { last_review, due } = this.last;
		return {
			rating,
			state: this.current.state,
			due: last_review || due,
			stability: this.current.stability,
			difficulty: this.current.difficulty,
			scheduled_days: this.current.scheduled_days,
			learning_steps: this.current.learning_steps,
			review: this.review_time
		};
	}
};

// package.json
var version = "6.0.1";

// src/legacy/constant.ts
const default_request_retention = .9;
const default_maximum_interval = 36500;
const default_enable_fuzz = false;
const default_enable_short_term = true;
/** Package version only; read the selected model name from scheduler.definition.model.name. */
const FSRSVersion = `v${version}`;
const S_MIN = FSRS6_MODEL_BOUNDS.sMin;
const S_MAX = FSRS6_MODEL_BOUNDS.sMax;
const INIT_S_MAX = 100;
const default_w = FSRS6_DEFAULT_WEIGHTS;
const W17_W18_Ceiling = 2;
/** @deprecated Use clipFSRS6Parameters from ts-fsrs/models/fsrs-6 to clip weights; it returns weights, not a bounds array. */
const CLAMP_PARAMETERS = FSRS6ParameterBounds;

// src/legacy/default.ts
/**
* @returns The input if the parameters are valid, throws if they are invalid
* @example
* try {
*   generatorParameters({
*     w: checkParameters([0.40255])
*   });
* } catch (e: any) {
*   alert(e);
* }
* @deprecated Use the selected model's parameter helpers, such as migrateFSRS6Parameters and checkFSRS6Parameters from ts-fsrs/models/fsrs-6.
*/
const checkParameters = (parameters) => {
	if (parameters.find((param) => !Number.isFinite(param)) !== void 0) throw new FSRSValidationError(`Non-finite or NaN value in parameters ${parameters}`);
	else if (![
		17,
		19,
		21
	].includes(parameters.length)) throw new FSRSValidationError(`Invalid parameter length: ${parameters.length}. Must be 17, 19 or 21 for FSRSv4, 5 and 6 respectively.`);
	return parameters;
};
/** @deprecated Use DefaultScheduler(options) or defineScheduler(...).create({ config }). */
const generatorParameters = (props) => {
	const learning_steps = Array.isArray(props?.learning_steps) ? props.learning_steps : defaultLearningSteps;
	const relearning_steps = Array.isArray(props?.relearning_steps) ? props.relearning_steps : defaultRelearningSteps;
	const enable_short_term = props?.enable_short_term ?? true;
	const w = migrateFSRS6Parameters(props?.w ? Array.from(props.w) : void 0);
	return {
		request_retention: props?.request_retention || .9,
		maximum_interval: props?.maximum_interval || 36500,
		w,
		enable_fuzz: props?.enable_fuzz ?? false,
		enable_short_term,
		learning_steps,
		relearning_steps
	};
};
/**
* Create an empty card
* @param now Current time
* @example
* ```typescript
* const card: Card = createEmptyCard(new Date());
* ```
* @deprecated Use scheduler.newCard({ now }) from DefaultScheduler or defineScheduler.
*/
function createEmptyCard(now) {
	return {
		due: now ? TypeConvert.time(now) : /* @__PURE__ */ new Date(),
		stability: 0,
		difficulty: 0,
		scheduled_days: 0,
		reps: 0,
		lapses: 0,
		learning_steps: 0,
		state: State$2.New,
		last_review: void 0
	};
}

// src/legacy/strategies/types.ts
/** @deprecated Use defineScheduler and defineMiddleware to compose scheduling policies. */
let StrategyMode = /* @__PURE__ */ function(StrategyMode) {
	StrategyMode["SCHEDULER"] = "Scheduler";
	StrategyMode["LEARNING_STEPS"] = "LearningSteps";
	return StrategyMode;
}({});

// src/legacy/impl/basic_scheduler.ts
const SECONDS_PER_MINUTE = 60;
var BasicScheduler = class extends AbstractScheduler {
	learningSteps;
	learningStepsConfig;
	learningStepsResult;
	constructor(card, now, model, parameters, strategies) {
		super(card, now, model, parameters, strategies);
		this.learningStepsConfig = {
			learningSteps: parameters.learning_steps,
			relearningSteps: parameters.relearning_steps
		};
		let learningSteps = calculateLearningSteps;
		if (this.strategies) {
			const customStrategy = this.strategies.get("LearningSteps");
			if (customStrategy) learningSteps = customStrategy;
		}
		this.learningSteps = learningSteps;
	}
	getLearningInfo(card, grade) {
		card.learning_steps = card.learning_steps || 0;
		let steps = this.learningStepsResult;
		if (!steps) {
			steps = this.learningSteps(this.learningStepsConfig, card.state, card.learning_steps);
			this.learningStepsResult = steps;
		}
		return {
			scheduled_minutes: Math.round(Math.max(0, steps[grade]?.scheduledMinutes ?? 0) * SECONDS_PER_MINUTE) / SECONDS_PER_MINUTE,
			next_steps: Math.max(0, steps[grade]?.nextStep ?? 0)
		};
	}
	/**
	* @description This function applies the learning steps based on the current card's state and grade.
	*/
	applyLearningSteps(nextCard, grade, to_state) {
		const { scheduled_minutes, next_steps } = this.getLearningInfo(this.current, grade);
		if (scheduled_minutes > 0 && scheduled_minutes < 1440) {
			nextCard.learning_steps = next_steps;
			nextCard.scheduled_days = 0;
			nextCard.state = to_state;
			nextCard.due = date_scheduler(this.review_time, scheduled_minutes, false);
		} else {
			nextCard.state = State$2.Review;
			if (scheduled_minutes >= 1440) {
				nextCard.learning_steps = next_steps;
				nextCard.due = date_scheduler(this.review_time, scheduled_minutes, false);
				nextCard.scheduled_days = Math.floor(scheduled_minutes / 1440);
			} else {
				nextCard.learning_steps = 0;
				const interval = this.scheduler_next_interval(nextCard, this.elapsed_days);
				nextCard.scheduled_days = interval;
				nextCard.due = date_scheduler(this.review_time, interval, true);
			}
		}
	}
	newState(grade) {
		const exist = this.next.get(grade);
		if (exist) return exist;
		const next = this.next_ds(this.elapsed_days, grade);
		this.applyLearningSteps(next, grade, State$2.Learning);
		const item = {
			card: next,
			log: this.buildLog(grade)
		};
		this.next.set(grade, item);
		return item;
	}
	learningState(grade) {
		const exist = this.next.get(grade);
		if (exist) return exist;
		const next = this.next_ds(this.elapsed_days, grade);
		this.applyLearningSteps(next, grade, this.last.state);
		const item = {
			card: next,
			log: this.buildLog(grade)
		};
		this.next.set(grade, item);
		return item;
	}
	reviewState(grade) {
		const exist = this.next.get(grade);
		if (exist) return exist;
		const interval = this.elapsed_days;
		const retrievability = this.model.forgettingCurve(this.current, interval);
		const next_again = this.next_ds(interval, Rating$2.Again, retrievability);
		const next_hard = this.next_ds(interval, Rating$2.Hard, retrievability);
		const next_good = this.next_ds(interval, Rating$2.Good, retrievability);
		const next_easy = this.next_ds(interval, Rating$2.Easy, retrievability);
		this.next_interval(next_hard, next_good, next_easy, interval);
		this.next_state(next_hard, next_good, next_easy);
		this.applyLearningSteps(next_again, Rating$2.Again, State$2.Relearning);
		next_again.lapses += 1;
		const item_again = {
			card: next_again,
			log: this.buildLog(Rating$2.Again)
		};
		const item_hard = {
			card: next_hard,
			log: super.buildLog(Rating$2.Hard)
		};
		const item_good = {
			card: next_good,
			log: super.buildLog(Rating$2.Good)
		};
		const item_easy = {
			card: next_easy,
			log: super.buildLog(Rating$2.Easy)
		};
		this.next.set(Rating$2.Again, item_again);
		this.next.set(Rating$2.Hard, item_hard);
		this.next.set(Rating$2.Good, item_good);
		this.next.set(Rating$2.Easy, item_easy);
		return this.next.get(grade);
	}
	/**
	* Review next_ds
	*/
	next_ds(t, g, retrievability) {
		const next_state = this.model.step({
			memoryState: this.current,
			elapsedDays: t,
			rating: g,
			retrievability
		});
		const card = TypeConvert.card(this.current);
		card.difficulty = next_state.difficulty;
		card.stability = next_state.stability;
		return card;
	}
	/**
	* Review next_interval
	*/
	next_interval(next_hard, next_good, next_easy, interval) {
		const { maximum_interval } = this.parameters;
		const [hard_interval, good_interval, easy_interval] = calculateScheduleDays([
			this.scheduler_next_interval(next_hard, interval),
			this.scheduler_next_interval(next_good, interval),
			this.scheduler_next_interval(next_easy, interval)
		], maximum_interval);
		next_hard.scheduled_days = hard_interval;
		next_hard.due = date_scheduler(this.review_time, hard_interval, true);
		next_good.scheduled_days = good_interval;
		next_good.due = date_scheduler(this.review_time, good_interval, true);
		next_easy.scheduled_days = easy_interval;
		next_easy.due = date_scheduler(this.review_time, easy_interval, true);
	}
	scheduler_next_interval(card, elapsed_days) {
		const params = this.parameters;
		const base = this.model.nextInterval(card, params.request_retention);
		return withFuzzing(base, elapsed_days, {
			enableFuzz: params.enable_fuzz,
			maximumInterval: params.maximum_interval
		}, this._seed);
	}
	/**
	* Review next_state
	*/
	next_state(next_hard, next_good, next_easy) {
		next_hard.state = State$2.Review;
		next_hard.learning_steps = 0;
		next_good.state = State$2.Review;
		next_good.learning_steps = 0;
		next_easy.state = State$2.Review;
		next_easy.learning_steps = 0;
	}
};

// src/legacy/impl/long_term_scheduler.ts
var LongTermScheduler = class extends AbstractScheduler {
	newState(grade) {
		const exist = this.next.get(grade);
		if (exist) return exist;
		this.current.scheduled_days = 0;
		const first_interval = 0;
		const next_again = this.next_ds(first_interval, Rating$2.Again);
		const next_hard = this.next_ds(first_interval, Rating$2.Hard);
		const next_good = this.next_ds(first_interval, Rating$2.Good);
		const next_easy = this.next_ds(first_interval, Rating$2.Easy);
		this.next_interval(next_again, next_hard, next_good, next_easy, first_interval);
		this.next_state(next_again, next_hard, next_good, next_easy);
		this.update_next(next_again, next_hard, next_good, next_easy);
		return this.next.get(grade);
	}
	next_ds(t, g) {
		const next_state = this.model.step({
			memoryState: {
				difficulty: this.current.difficulty,
				stability: this.current.stability
			},
			elapsedDays: t,
			rating: g
		});
		const card = TypeConvert.card(this.current);
		card.difficulty = next_state.difficulty;
		card.stability = next_state.stability;
		return card;
	}
	/**
	* @see https://github.com/open-spaced-repetition/ts-fsrs/issues/98#issuecomment-2241923194
	*/
	learningState(grade) {
		return this.reviewState(grade);
	}
	reviewState(grade) {
		const exist = this.next.get(grade);
		if (exist) return exist;
		const interval = this.elapsed_days;
		const next_again = this.next_ds(interval, Rating$2.Again);
		const next_hard = this.next_ds(interval, Rating$2.Hard);
		const next_good = this.next_ds(interval, Rating$2.Good);
		const next_easy = this.next_ds(interval, Rating$2.Easy);
		this.next_interval(next_again, next_hard, next_good, next_easy, interval);
		this.next_state(next_again, next_hard, next_good, next_easy);
		next_again.lapses += 1;
		this.update_next(next_again, next_hard, next_good, next_easy);
		return this.next.get(grade);
	}
	/**
	* Review/New next_interval
	*/
	next_interval(next_again, next_hard, next_good, next_easy, interval) {
		const { maximum_interval } = this.parameters;
		const [again_interval, hard_interval, good_interval, easy_interval] = calculateScheduleDays([
			this.scheduler_next_interval(next_again, interval),
			this.scheduler_next_interval(next_hard, interval),
			this.scheduler_next_interval(next_good, interval),
			this.scheduler_next_interval(next_easy, interval)
		], maximum_interval);
		next_again.scheduled_days = again_interval;
		next_again.due = date_scheduler(this.review_time, again_interval, true);
		next_hard.scheduled_days = hard_interval;
		next_hard.due = date_scheduler(this.review_time, hard_interval, true);
		next_good.scheduled_days = good_interval;
		next_good.due = date_scheduler(this.review_time, good_interval, true);
		next_easy.scheduled_days = easy_interval;
		next_easy.due = date_scheduler(this.review_time, easy_interval, true);
	}
	scheduler_next_interval(card, elapsed_days) {
		const params = this.parameters;
		const base = this.model.nextInterval({
			stability: card.stability,
			difficulty: card.difficulty
		}, params.request_retention);
		return withFuzzing(base, elapsed_days, {
			enableFuzz: params.enable_fuzz,
			maximumInterval: params.maximum_interval
		}, this._seed);
	}
	/**
	* Review/New next_state
	*/
	next_state(next_again, next_hard, next_good, next_easy) {
		next_again.state = State$2.Review;
		next_again.learning_steps = 0;
		next_hard.state = State$2.Review;
		next_hard.learning_steps = 0;
		next_good.state = State$2.Review;
		next_good.learning_steps = 0;
		next_easy.state = State$2.Review;
		next_easy.learning_steps = 0;
	}
	update_next(next_again, next_hard, next_good, next_easy) {
		const item_again = {
			card: next_again,
			log: this.buildLog(Rating$2.Again)
		};
		const item_hard = {
			card: next_hard,
			log: super.buildLog(Rating$2.Hard)
		};
		const item_good = {
			card: next_good,
			log: super.buildLog(Rating$2.Good)
		};
		const item_easy = {
			card: next_easy,
			log: super.buildLog(Rating$2.Easy)
		};
		this.next.set(Rating$2.Again, item_again);
		this.next.set(Rating$2.Hard, item_hard);
		this.next.set(Rating$2.Good, item_good);
		this.next.set(Rating$2.Easy, item_easy);
	}
};

// src/legacy/reschedule.ts
/**
* The `Reschedule` class provides methods to handle the rescheduling of cards based on their review history.
* determine the next review dates and update the card's state accordingly.
*/
var Reschedule = class {
	fsrs;
	/**
	* Creates an instance of the `Reschedule` class.
	* @param fsrs - An instance of the FSRS class used for scheduling.
	*/
	constructor(fsrs) {
		this.fsrs = fsrs;
	}
	/**
	* Replays a review for a card and determines the next review date based on the given rating.
	* @param card - The card being reviewed.
	* @param reviewed - The date the card was reviewed.
	* @param rating - The grade given to the card during the review.
	* @returns A `RecordLogItem` containing the updated card and review log.
	*/
	replay(card, reviewed, rating) {
		return this.fsrs.next(card, reviewed, rating);
	}
	/**
	* Processes a manual review for a card, allowing for custom state, stability, difficulty, and due date.
	* @param card - The card being reviewed.
	* @param state - The state of the card after the review.
	* @param reviewed - The date the card was reviewed.
	* @param stability - (Optional) The stability of the card.
	* @param difficulty - (Optional) The difficulty of the card.
	* @param due - (Optional) The due date for the next review.
	* @returns A `RecordLogItem` containing the updated card and review log.
	* @throws Will throw an error if the state or due date is not provided when required.
	*/
	handleManualRating(card, state, reviewed, stability, difficulty, due) {
		if (typeof state === "undefined") throw new FSRSValidationError("reschedule: state is required for manual rating");
		let log;
		let next_card;
		if (state === State$2.New) {
			log = {
				rating: Rating$2.Manual,
				state,
				due: due ?? reviewed,
				stability: card.stability,
				difficulty: card.difficulty,
				scheduled_days: card.scheduled_days,
				learning_steps: card.learning_steps,
				review: reviewed
			};
			next_card = createEmptyCard(reviewed);
			next_card.last_review = reviewed;
		} else {
			if (typeof due === "undefined") throw new FSRSValidationError("reschedule: due is required for manual rating");
			const scheduled_days = date_diff(due, reviewed, "days");
			log = {
				rating: Rating$2.Manual,
				state: card.state,
				due: card.last_review || card.due,
				stability: card.stability,
				difficulty: card.difficulty,
				scheduled_days: card.scheduled_days,
				learning_steps: card.learning_steps,
				review: reviewed
			};
			next_card = {
				...card,
				state,
				due,
				last_review: reviewed,
				stability: stability || card.stability,
				difficulty: difficulty || card.difficulty,
				scheduled_days,
				reps: card.reps + 1
			};
		}
		return {
			card: next_card,
			log
		};
	}
	/**
	* Reschedules a card based on its review history.
	*
	* @param current_card - The card to be rescheduled.
	* @param reviews - An array of review history objects.
	* @returns An array of record log items representing the rescheduling process.
	*/
	reschedule(current_card, reviews) {
		const collections = [];
		let cur_card = createEmptyCard(current_card.due);
		for (const review of reviews) {
			let item;
			review.review = TypeConvert.time(review.review);
			if (review.rating === Rating$2.Manual) item = this.handleManualRating(cur_card, review.state, review.review, review.stability, review.difficulty, review.due ? TypeConvert.time(review.due) : void 0);
			else item = this.replay(cur_card, review.review, review.rating);
			collections.push(item);
			cur_card = item.card;
		}
		return collections;
	}
	calculateManualRecord(current_card, now, record_log_item, update_memory) {
		if (!record_log_item) return null;
		const { card: reschedule_card } = record_log_item;
		const cur_card = TypeConvert.card(current_card);
		if (cur_card.due.getTime() === reschedule_card.due.getTime()) return null;
		cur_card.scheduled_days = date_diff(reschedule_card.due, cur_card.due, "days");
		return this.handleManualRating(cur_card, reschedule_card.state, TypeConvert.time(now), update_memory ? reschedule_card.stability : void 0, update_memory ? reschedule_card.difficulty : void 0, reschedule_card.due);
	}
};

// src/legacy/fsrs.ts
/**
* @deprecated Use DefaultScheduler or defineScheduler for scheduling. Select FSRS-6 explicitly when retaining the legacy model.
*/
var FSRS = class {
	strategyHandler = /* @__PURE__ */ new Map();
	Scheduler;
	#parameters;
	#model;
	/** @deprecated Use DefaultScheduler(options) or defineScheduler(...).create({ config }). */
	constructor(parameters = {}) {
		this.parameters = parameters;
	}
	/** @deprecated Use the model property of a scheduler created with DefaultScheduler or defineScheduler. */
	get model() {
		return this.#model;
	}
	/** @deprecated Use scheduler.config on a scheduler created with DefaultScheduler or defineScheduler. */
	get parameters() {
		return this.#parameters;
	}
	/** @deprecated Create a new scheduler with the updated config; scheduler.config is readonly. */
	set parameters(parameters) {
		const normalized = this.prepare_parameters(parameters);
		this.#parameters = new Proxy(normalized, this.params_handler_proxy());
		this.rebuildModel();
		this.Scheduler = normalized.enable_short_term ? BasicScheduler : LongTermScheduler;
	}
	prepare_parameters = (parameters) => {
		const generated = generatorParameters(parameters);
		generated.w = clipFSRS6Parameters(Array.from(generated.w), generated.relearning_steps.length, generated.enable_short_term);
		return generated;
	};
	rebuildModel() {
		this.#model = FSRS6Model.create({
			config: {
				weights: this.#parameters.w,
				enableShortTerm: this.#parameters.enable_short_term,
				numRelearningSteps: this.#parameters.relearning_steps.length
			},
			bypass: true
		});
	}
	params_handler_proxy() {
		const _this = this;
		return { set: (target, prop, value) => {
			if (prop === "enable_short_term") _this.Scheduler = value === true ? BasicScheduler : LongTermScheduler;
			else if (prop === "w") value = clipFSRS6Parameters(migrateFSRS6Parameters(value), target.relearning_steps.length, target.enable_short_term);
			Reflect.set(target, prop, value);
			if (prop === "enable_short_term" || prop === "w") _this.rebuildModel();
			return true;
		} };
	}
	/** @deprecated Compose policies with defineScheduler(...).use(defineMiddleware(...)). */
	useStrategy(mode, handler) {
		this.strategyHandler.set(mode, handler);
		return this;
	}
	/** @deprecated Create a new scheduler definition with only the required middleware. */
	clearStrategy(mode) {
		if (mode) this.strategyHandler.delete(mode);
		else this.strategyHandler.clear();
		return this;
	}
	getScheduler(card, now) {
		return new ((this.strategyHandler.get("Scheduler")) || this.Scheduler)(card, now, this.#model, this.#parameters, this.strategyHandler);
	}
	/**
	* Display the collection of cards and logs for the four scenarios after scheduling the card at the current time.
	* @param card Card to be processed
	* @param now Current time or scheduled time
	* @example
	* ```typescript
	* const card: Card = createEmptyCard(new Date());
	* const f = fsrs();
	* const recordLog = f.repeat(card, new Date());
	* ```
	* @deprecated Use scheduler.preview({ card, now }) with the new card shape.
	*/
	repeat(card, now) {
		return this.getScheduler(card, now).preview();
	}
	/**
	* Display the collection of cards and logs for the card scheduled at the current time, after applying a specific grade rating.
	* @param card Card to be processed
	* @param now Current time or scheduled time
	* @param grade Rating of the review (Again, Hard, Good, Easy)
	* @example
	* ```typescript
	* const card: Card = createEmptyCard(new Date());
	* const f = fsrs();
	* const recordLogItem = f.next(card, new Date(), Rating.Again);
	* ```
	* @deprecated Use scheduler.review({ card, now, grade }) with the new card shape.
	*/
	next(card, now, grade) {
		const instance = this.getScheduler(card, now);
		const g = TypeConvert.rating(grade);
		if (g === Rating$2.Manual) throw new FSRSValidationError("Cannot review a manual rating");
		return instance.review(g);
	}
	/**
	* Get the retrievability of the card
	* @param card  Card to be processed
	* @param now  Current time or scheduled time
	* @returns  The retrievability of the card
	* @deprecated Use scheduler.model.forgettingCurve(memoryState, elapsedDays). Return 0 for New cards and clamp elapsedDays to at least zero; preserve floored elapsed 24-hour days for legacy parity rather than assuming calendar-day chronology is equivalent.
	*/
	retrievability(card, now) {
		const processedCard = TypeConvert.card(card);
		now = now ? TypeConvert.time(now) : /* @__PURE__ */ new Date();
		const t = processedCard.state !== State$2.New ? Math.max(date_diff(now, processedCard.last_review, "days"), 0) : 0;
		return processedCard.state !== State$2.New ? this.#model.forgettingCurve(processedCard, t) : 0;
	}
	/**
	*
	* @param card Card to be processed
	* @param log last review log
	* @example
	* ```typescript
	* const now = new Date();
	* const f = fsrs();
	* const emptyCard = createEmptyCard(now);
	* const repeat = f.repeat(emptyCard, now);
	* const { card, log } = repeat[Rating.Hard];
	* const rollbackCard = f.rollback(card, log);
	* ```
	* @deprecated Use scheduler.rollback({ card, revlog }) with matching new-format records.
	*/
	rollback(card, log) {
		const processedCard = TypeConvert.card(card);
		const processedLog = TypeConvert.review_log(log);
		if (processedLog.rating === Rating$2.Manual) throw new FSRSValidationError("Cannot rollback a manual rating");
		let last_due;
		let last_review;
		let last_lapses;
		switch (processedLog.state) {
			case State$2.New:
				last_due = processedLog.due;
				last_review = void 0;
				last_lapses = 0;
				break;
			case State$2.Learning:
			case State$2.Relearning:
			case State$2.Review:
				last_due = processedLog.review;
				last_review = processedLog.due;
				last_lapses = processedCard.lapses - (processedLog.rating === Rating$2.Again && processedLog.state === State$2.Review ? 1 : 0);
		}
		return {
			...processedCard,
			due: last_due,
			stability: processedLog.stability,
			difficulty: processedLog.difficulty,
			scheduled_days: processedLog.scheduled_days,
			reps: Math.max(0, processedCard.reps - 1),
			lapses: Math.max(0, last_lapses),
			learning_steps: processedLog.learning_steps,
			state: processedLog.state,
			last_review
		};
	}
	/**
	*
	* @param card Card to be processed
	* @param now Current time or scheduled time
	* @param reset_count Should the review count information(reps,lapses) be reset. (Optional)
	* @example
	* ```typescript
	* const now = new Date();
	* const f = fsrs();
	* const emptyCard = createEmptyCard(now);
	* const scheduling_cards = f.repeat(emptyCard, now);
	* const { card, log } = scheduling_cards[Rating.Hard];
	* const forgetCard = f.forget(card, new Date(), true);
	* ```
	* @deprecated Use scheduler.forget({ card, now }); configure clearStatsOnForget explicitly to preserve the desired counter behavior.
	*/
	forget(card, now, reset_count = false) {
		const processedCard = TypeConvert.card(card);
		now = TypeConvert.time(now);
		const scheduled_days = processedCard.state === State$2.New ? 0 : date_diff(now, processedCard.due, "days");
		const forget_log = {
			rating: Rating$2.Manual,
			state: processedCard.state,
			due: processedCard.due,
			stability: processedCard.stability,
			difficulty: processedCard.difficulty,
			scheduled_days,
			learning_steps: processedCard.learning_steps,
			review: now
		};
		return {
			card: {
				...processedCard,
				due: now,
				stability: 0,
				difficulty: 0,
				scheduled_days: 0,
				reps: reset_count ? 0 : processedCard.reps,
				lapses: reset_count ? 0 : processedCard.lapses,
				learning_steps: 0,
				state: State$2.New,
				last_review: processedCard.last_review
			},
			log: forget_log
		};
	}
	/**
	* Reschedules the current card and returns the rescheduled collections and reschedule item.
	*
	* @param {CardInput | Card} current_card - The current card to be rescheduled.
	* @param {Array<FSRSHistory>} reviews - The array of FSRSHistory objects representing the reviews.
	* @param {Partial<RescheduleOptions>} options - The optional reschedule options.
	* @returns {IReschedule} - The rescheduled collections and reschedule item.
	*
	* @example
	* ```typescript
	* const f = fsrs()
	* const grades: Grade[] = [Rating.Good, Rating.Good, Rating.Good, Rating.Good]
	* const reviews_at = [
	*   new Date(2024, 8, 13),
	*   new Date(2024, 8, 13),
	*   new Date(2024, 8, 17),
	*   new Date(2024, 8, 28),
	* ]
	*
	* const reviews: FSRSHistory[] = []
	* for (let i = 0; i < grades.length; i++) {
	*   reviews.push({
	*     rating: grades[i],
	*     review: reviews_at[i],
	*   })
	* }
	*
	* const results_short = scheduler.reschedule(
	*   createEmptyCard(),
	*   reviews,
	*   {
	*     skipManual: false,
	*   }
	* )
	* console.log(results_short)
	* ```
	* @deprecated Use Reschedule from ts-fsrs/reschedule; convert history to rating/reviewTime records.
	*/
	reschedule(current_card, reviews = [], options = {}) {
		const { reviewsOrderBy, skipManual = true, now = /* @__PURE__ */ new Date(), update_memory_state: updateMemoryState = false } = options;
		if (reviewsOrderBy && typeof reviewsOrderBy === "function") reviews.sort(reviewsOrderBy);
		if (skipManual) reviews = reviews.filter((review) => review.rating !== Rating$2.Manual);
		const rescheduleSvc = new Reschedule(this);
		const collections = rescheduleSvc.reschedule(options.first_card || createEmptyCard(), reviews);
		const len = collections.length;
		const cur_card = TypeConvert.card(current_card);
		return {
			collections,
			reschedule_item: rescheduleSvc.calculateManualRecord(cur_card, now, len ? collections[len - 1] : void 0, updateMemoryState) ?? null
		};
	}
};
/**
* Create a new instance of TS-FSRS
* @deprecated Use DefaultScheduler or defineScheduler for scheduling. Select FSRS-6 explicitly when retaining the legacy model.
* @param params FSRSParameters
* @example
* ```typescript
* const f = fsrs();
* ```
* @example
* ```typescript
* const params: FSRSParameters = generatorParameters({ maximum_interval: 1000 });
* const f = fsrs(params);
* ```
* @example
* ```typescript
* const f = fsrs({ maximum_interval: 1000 });
* ```
*/
const fsrs = (params) => {
	return new FSRS(params || {});
};

// src/scheduler/preset.ts
const defaultSchedulerMiddlewares = [
	schedulerDesiredRetentionMiddleware,
	schedulerFuzzingMiddleware,
	schedulerStatsMiddleware$1,
	schedulerScheduledDaysMiddleware,
	schedulerLearningStepsMiddleware,
	schedulerMaximumIntervalMiddleware,
	schedulerMonotonicIntervalMiddleware
];
function createRuntimeDefaultSchedulerDefinition(model) {
	return defineScheduler$1({
		model,
		chrono: dateChrono$1
	}).use(...defaultSchedulerMiddlewares);
}
const schedulerPresetLoaders = {
	"FSRS-3": async () => {
		const { FSRS3Model, migrateFSRS3Parameters } = await import("./models/fsrs-3.mjs");
		return {
			model: FSRS3Model,
			migrateParameters: migrateFSRS3Parameters
		};
	},
	"FSRS-4": async () => {
		const { FSRS4Model, migrateFSRS4Parameters } = await import("./models/fsrs-4.mjs");
		return {
			model: FSRS4Model,
			migrateParameters: migrateFSRS4Parameters
		};
	},
	"FSRS-4.5": async () => {
		const { FSRS4Dot5Model, migrateFSRS4Dot5Parameters } = await import("./models/fsrs-4dot5.mjs");
		return {
			model: FSRS4Dot5Model,
			migrateParameters: migrateFSRS4Dot5Parameters
		};
	},
	"FSRS-5": async () => {
		const { FSRS5Model, migrateFSRS5Parameters } = await import("./models/fsrs-5.mjs");
		return {
			model: FSRS5Model,
			migrateParameters: migrateFSRS5Parameters
		};
	},
	"FSRS-6": async () => {
		const { FSRS6Model, migrateFSRS6Parameters } = await import("./models/fsrs-6.mjs");
		return {
			model: FSRS6Model,
			migrateParameters: migrateFSRS6Parameters
		};
	},
	"FSRS-7": async () => {
		const { FSRS7Model, migrateFSRS7Parameters } = await import("./models/fsrs-7.mjs");
		return {
			model: FSRS7Model,
			migrateParameters: migrateFSRS7Parameters
		};
	}
};
const schedulerPresetCache = /* @__PURE__ */ new Map();
async function getSchedulerPreset(version) {
	const resolvedVersion = version ?? "FSRS-7";
	if (!Object.hasOwn(schedulerPresetLoaders, resolvedVersion)) throw new FSRSValidationError(`Unsupported FSRS version "${version}"`);
	let preset = schedulerPresetCache.get(resolvedVersion);
	if (!preset) {
		preset = schedulerPresetLoaders[resolvedVersion]().then(({ model, migrateParameters }) => ({
			definition: createRuntimeDefaultSchedulerDefinition(model),
			migrateParameters
		}));
		schedulerPresetCache.set(resolvedVersion, preset);
	}
	return preset;
}

// src/scheduler/default-scheduler.ts
async function DefaultScheduler(options = {}) {
	const version = options.version ?? "FSRS-7";
	const isFSRS7 = version === "FSRS-7";
	const preset = await getSchedulerPreset(version);
	const { weights, enableShortTerm = true, desiredRetention = .9, learningSteps = defaultLearningSteps, relearningSteps = defaultRelearningSteps, allowModelOverride = isFSRS7, enableFuzz = false, maximumInterval = DEFAULT_MAXIMUM_INTERVAL } = options;
	const migratedWeights = preset.migrateParameters(weights ? Array.from(weights) : void 0, relearningSteps.length, enableShortTerm);
	return preset.definition.create({ config: {
		fractionalDays: isFSRS7,
		weights: migratedWeights,
		enableShortTerm,
		numRelearningSteps: relearningSteps.length,
		desiredRetention,
		learningSteps: Array.from(learningSteps),
		relearningSteps: Array.from(relearningSteps),
		graduatingInterval: options.graduatingInterval,
		allowModelOverride,
		enableFuzz,
		maximumInterval,
		clearStatsOnForget: options.clearStatsOnForget
	} });
}

export { AbstractScheduler, CLAMP_PARAMETERS, COST_ADR_DEFAULT_GOAL_COST_WEIGHT, COST_ADR_DEFAULT_POLICY, ConvertStepUnitToMinutes, DEFAULT_LEECH_THRESHOLD, DEFAULT_MAXIMUM_INTERVAL, DefaultScheduler, FSRS, FSRS5_DECAY as FSRS5_DEFAULT_DECAY, FSRS6_DECAY as FSRS6_DEFAULT_DECAY, FSRSMemoryStateSchema, FSRSVersion, FUZZ_RANGES, Grades, INIT_S_MAX, Rating, S_MAX, S_MIN, State, StrategyMode, TypeConvert, W17_W18_Ceiling, calculateLearningSteps, calculateScheduleDay, calculateScheduleDays, checkParameters, clamp, costAdrConfigSchema, costAdrPolicySchema, createEmptyCard, createSchedulerFuzzingMiddleware, dateChrono, dateDiffInDays, date_diff, date_scheduler, defaultGraduatingInterval, defaultLearningSteps, defaultRelearningSteps, default_enable_fuzz, default_enable_short_term, default_maximum_interval, default_request_retention, default_w, defineChrono, defineMiddleware, defineModel, defineScheduler, desiredRetentionConfigSchema, desiredRetentionSchema, elapsedDaysSchema, fnv1aMulberry32Rng, formatDate, fsrs, fuzzingCardFieldsSchema, fuzzingCardInitInputSchema, fuzzingConfigSchema, fuzzingRevlogFieldsSchema, generatorParameters, getFuzzRange, get_fuzz_range, gradeSchema, learningStepFieldsSchema, learningStepsConfigSchema, leechCardFieldsSchema, leechConfigSchema, monotonicIntervalConfigSchema, numericChrono, ratingSchema, roundTo, scheduledDaysFieldsSchema, scheduledDaysSchema, schedulerCostAdrMiddleware, schedulerDesiredRetentionMiddleware, schedulerFuzzingMiddleware, schedulerLearningStepsMiddleware, schedulerLeechMiddleware, schedulerMaximumIntervalMiddleware, schedulerMonotonicIntervalMiddleware, schedulerScheduledDaysMiddleware, schedulerStatsMiddleware, show_diff_message, stateSchema, statsConfigSchema, statsFieldsSchema, temporalInstantChrono, withFuzzing };